import DOMPurify from 'dompurify';
import { render, slugify } from './markdown.js';
import { h, icon, button, toast } from './dom.js';
import { tableToCsv } from './tables.js';
import { localImage, webImage, call } from './native.js';
import { paint } from './annotate.js';

const PURE = {
  USE_PROFILES: { html: true },
  FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'video', 'audio', 'source', 'picture', 'dialog'],
  FORBID_ATTR: ['style', 'srcset', 'background', 'poster', 'autofocus', 'tabindex', 'contenteditable', 'popover'],
};
DOMPurify.addHook('afterSanitizeAttributes', (n) => {
  if (n.tagName === 'IMG') {
    const src = n.getAttribute('src');
    if (src) n.setAttribute('data-src', src);
    n.removeAttribute('src');
  }
  if (n.tagName === 'INPUT' && !n.classList.contains('tick')) n.setAttribute('disabled', '');
});

let libs = {};
const lazy = (name, load) => (libs[name] ??= load());
const loadHljs = () => lazy('hljs', () => import('./lib-highlight.js').then((m) => m.default));
const loadKatex = () => lazy('katex', () => import('katex').then((m) => m.default));
const loadMermaid = () => lazy('mermaid', () => import('mermaid').then((m) => m.default));

let run = 0;            // goes up on every render so old async work can stop
let diagramWatch;
let pendingDiagrams = [];

export async function show(root, doc, opts) {
  const me = ++run;
  diagramWatch?.disconnect();
  pendingDiagrams = [];
  const out = render(doc.text, { fix: opts.repair });
  const box = document.createElement('div');
  box.innerHTML = DOMPurify.sanitize(out.html, PURE);

  if (out.front?.length) {
    box.prepend(h('details', { class: 'front no-mark' }, h('summary', {}, 'File details'),
      h('dl', {}, out.front.map(([k, v]) => [h('dt', {}, k), h('dd', {}, v || '–')]))));
  }
  for (const el of box.querySelectorAll('.code')) codeTools(el);
  for (const el of box.querySelectorAll('.table')) tableTools(el);
  for (const a of box.querySelectorAll('.callout')) a.querySelector(':scope > .callout-title')?.prepend(icon(calloutIcon(a.dataset.callout)));
  const web = pictures(box, doc, opts);

  root.replaceChildren(...box.childNodes);
  root.classList.toggle('blank', !doc.text.trim());
  if (!doc.text.trim()) root.append(h('p', { class: 'empty' }, 'This file is empty.'));

  const maths = [...root.querySelectorAll('.math')];
  const codes = [...root.querySelectorAll('.code[data-lang]')].filter((c) => c.dataset.lang);
  const jobs = [];
  if (maths.length) jobs.push(loadKatex().then((katex) => { if (me === run) maths.forEach((el) => drawMath(katex, el)); }));
  if (codes.length) jobs.push(loadHljs().then((hl) => { if (me === run) codes.forEach((el) => colour(hl, el)); }));
  await Promise.all(jobs).catch(() => {});
  if (me !== run) return null;

  const diagrams = [...root.querySelectorAll('.diagram')];
  if (diagrams.length) {
    pendingDiagrams = diagrams;
    diagramWatch = new IntersectionObserver((hits) => {
      for (const x of hits) if (x.isIntersecting) { diagramWatch.unobserve(x.target); drawDiagram(x.target, me); }
    }, { rootMargin: '600px' });
    diagrams.forEach((d) => diagramWatch.observe(d));
  }
  const missing = paint(root, opts.notes || []);
  return { ...out, web, missing };
}

const calloutIcon = (t) => ({ warning: 'info', caution: 'info', danger: 'info', tip: 'star', todo: 'tick', quote: 'quote', example: 'list' }[t] || 'info');

function drawMath(katex, el) {
  const src = el.textContent;
  el.dataset.tex = src;
  try {
    katex.render(src, el, { displayMode: el.classList.contains('block'), throwOnError: false, trust: false, strict: 'ignore', maxSize: 50, maxExpand: 500 });
  } catch { el.textContent = src; el.classList.add('bad'); }
}

function colour(hl, el) {
  const code = el.querySelector('code');
  const lang = el.dataset.lang;
  if (!hl.getLanguage(lang) || code.textContent.length > 120000) return;
  code.innerHTML = hl.highlight(code.textContent, { language: lang, ignoreIllegals: true }).value;
}

let diagramTheme = '';
let diagramQueue = Promise.resolve();
let diagramId = 0;
function drawDiagram(el, me) {
  if (el.dataset.done) return el._job;
  el.dataset.done = '1';
  el._job = diagramQueue = diagramQueue.then(async () => {
    if (me !== run) return;
    const src = el.querySelector('.diagram-src')?.textContent ?? '';
    try {
      const mermaid = await loadMermaid();
      const css = getComputedStyle(document.documentElement);
      const v = (n) => css.getPropertyValue(n).trim();
      const dark = document.documentElement.dataset.mode === 'dark';
      const theme = v('--bg') + dark;
      if (theme !== diagramTheme) {
        diagramTheme = theme;
        mermaid.initialize({
          startOnLoad: false, securityLevel: 'strict', suppressErrorRendering: true, theme: 'base', fontFamily: 'system-ui, sans-serif',
          themeVariables: {
            darkMode: dark, background: v('--surface'), primaryColor: v('--raised'), primaryTextColor: v('--text'), primaryBorderColor: v('--purple'),
            secondaryColor: v('--surface'), tertiaryColor: v('--surface'), lineColor: v('--blue'), textColor: v('--text'), noteBkgColor: v('--raised'), noteTextColor: v('--text'), noteBorderColor: v('--pink'),
          },
        });
      }
      const { svg } = await mermaid.render(`dg-${++diagramId}`, src);
      if (me !== run) return;
      const pic = h('div', { class: 'diagram-pic' });
      pic.innerHTML = svg;
      el.replaceChildren(pic, h('div', { class: 'tools no-mark' }, button('View diagram full screen', 'image', () => el.dispatchEvent(new CustomEvent('zoom', { bubbles: true, detail: pic.firstElementChild })))));
      el.classList.add('drawn');
    } catch (e) {
      document.querySelectorAll(`[id^="ddg-"], [id^="dg-"]:not(svg)`).forEach((x) => { if (!x.closest('#doc')) x.remove(); });
      el.classList.add('bad');
      el.prepend(h('p', { class: 'diagram-error no-mark' }, 'This diagram has a mistake in it, so here is its source.'));
    }
  });
  return el._job;
}
// Printing and exporting need every diagram, not just the ones seen so far.
export const finishDiagrams = () => Promise.all(pendingDiagrams.map((d) => drawDiagram(d, run)));

async function copy(text, what) {
  await call('clip.set', { text });
  toast(`${what} copied`);
}
function codeTools(el) {
  const code = el.querySelector('code');
  el.prepend(h('div', { class: 'tools no-mark' }, h('span', { class: 'lang' }, el.dataset.lang || 'text'),
    button('Copy code', 'copy', () => copy(code.textContent.replace(/\n$/, ''), 'Code'))));
}
function tableTools(el) {
  const table = el.querySelector('table');
  if (!table) return;
  el.append(h('div', { class: 'tools no-mark' }, h('button', { class: 'chip', type: 'button', onclick: () => copy(tableToCsv(table), 'Table') }, icon('copy'), 'Copy as CSV')));
}

// Points pictures at the phone's storage, or at a placeholder until the
// person allows web pictures. Returns how many web pictures are waiting.
function pictures(box, doc, opts) {
  let waiting = 0;
  for (const img of box.querySelectorAll('img')) {
    const src = (img.dataset.src || '').trim();
    img.removeAttribute('data-src');
    img.loading = 'lazy';
    img.decoding = 'async';
    if (/^data:image\/(png|gif|jpe?g|webp|avif|bmp)[;,]/i.test(src)) { img.src = src; continue; }
    if (/^(https?:)?\/\//i.test(src)) {
      if (!opts.webImages) { waiting++; hold(img, 'Web picture not loaded'); continue; }
      img.src = webImage(src.replace(/^(http:)?\/\//i, 'https://'));
      img.onerror = () => hold(img, 'Picture could not be downloaded');
      continue;
    }
    if (!src || /^[a-z][a-z0-9+.-]*:/i.test(src)) { hold(img, 'Picture address not supported'); continue; }
    if (!doc.tree && !doc.zip) { hold(img, 'Add this file’s folder to Ogma to see its pictures'); continue; }
    img.src = localImage(doc.uri, src) + (img.dataset.wiki ? '&wiki=1' : '');
    img.onerror = () => hold(img, `Picture not found: ${src}`);
  }
  return waiting;
}
function hold(img, why) {
  img.replaceWith(h('span', { class: 'no-pic no-mark' }, icon('image'), h('span', {}, h('b', {}, img.alt || 'Picture'), h('small', {}, why))));
}

export function headingFor(root, id) {
  const all = [...root.querySelectorAll('[id], a[name]')];
  const want = id.toLowerCase();
  return all.find((e) => e.id === id || e.getAttribute('name') === id)
    || all.find((e) => e.id.toLowerCase() === want || e.id === slugify(id)) || null;
}
// The source line at the top of the screen, and the way back to it.
export function lineAtTop(root, top) {
  let best = null;
  for (const el of root.querySelectorAll('[data-line]')) {
    const r = el.getBoundingClientRect();
    if (!r.height) continue;
    if (r.top > top + 4) { if (!best) best = { line: +el.dataset.line, off: 0 }; break; }
    best = { line: +el.dataset.line, off: Math.min(1, Math.max(0, (top - r.top) / r.height)) };
  }
  return best;
}
export function blockAt(root, line) {
  let best = null;
  for (const el of root.querySelectorAll('[data-line]')) {
    if (+el.dataset.line > line) break;
    best = el;
  }
  return best;
}
