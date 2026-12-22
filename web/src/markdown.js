import MarkdownIt from 'markdown-it';
import footnote from 'markdown-it-footnote';
import { full as emoji } from 'markdown-it-emoji';
import mark from 'markdown-it-mark';
import { math, callouts, wikilinks, frontMatter } from './md-plugins.js';
import { repair } from './repair.js';

const md = new MarkdownIt({ html: true, linkify: true, typographer: false });
md.linkify.set({ fuzzyLink: false, fuzzyEmail: false });
md.use(footnote).use(emoji, { shortcuts: {} }).use(mark).use(math).use(callouts).use(wikilinks);
const esc = md.utils.escapeHtml;

// Unsafe schemes are blocked here and again by the sanitiser.
md.validateLink = (url) => !/^\s*(javascript|vbscript|file|data):/i.test(url) || /^data:image\/(png|gif|jpe?g|webp);/i.test(url);

export function slugify(s) {
  return s.trim().toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, '').replace(/ /g, '-');
}

// Every block remembers its source line, for checkboxes, editing and position.
md.core.ruler.push('ogma_blocks', (state) => {
  const { lineMap, skip } = state.env;
  const src = (n) => (lineMap ? lineMap[Math.min(n, lineMap.length - 1)] : n) + (skip || 0);
  const used = new Map();
  const toks = state.tokens;
  state.env.toc = [];
  toks.forEach((t, i) => {
    // Inline styles are stripped for safety, so carry table alignment another way.
    const side = (t.type === 'td_open' || t.type === 'th_open') && /text-align:(\w+)/.exec(t.attrGet('style') || '');
    if (side) t.attrs = [['align', side[1]]];
    if (t.map && (t.nesting === 1 || t.type === 'fence' || t.type === 'code_block' || t.type === 'math_block')) {
      t.map = [src(t.map[0]), src(t.map[1])];
      if (t.type !== 'callout_open') t.attrSet('data-line', String(t.map[0]));
    }
    if (t.type === 'heading_open') {
      const text = plain(toks[i + 1].children);
      const base = slugify(text) || 'section';
      const n = used.get(base) || 0;
      used.set(base, n + 1);
      const id = n ? `${base}-${n}` : base;
      t.attrSet('id', id);
      state.env.toc.push({ level: Number(t.tag[1]), text, id, line: t.map ? t.map[0] : 0 });
    }
    if (t.type === 'inline' && toks[i - 2]?.type === 'list_item_open') {
      const m = /^\[([ xX])\](?=\s|$)/.exec(t.content);
      const first = t.children?.[0];
      if (m && first?.type === 'text' && first.content.startsWith(m[0])) {
        const item = toks[i - 2];
        item.attrJoin('class', 'task');
        first.content = first.content.slice(m[0].length).replace(/^\s/, '');
        const box = new state.Token('html_inline', '', 0);
        const on = m[1] !== ' ';
        box.content = `<input type="checkbox" class="tick" data-task="${item.map[0]}"${on ? ' checked' : ''}>`;
        t.children.unshift(box);
      }
    }
  });
});

function plain(children = []) {
  return children.map((c) => {
    if (c.type === 'softbreak' || c.type === 'hardbreak') return ' ';
    if (c.type === 'wikilink') return c.meta.label;
    if (c.type === 'html_inline') return '';
    if (c.type === 'image') return c.content;
    return c.content || '';
  }).join('').trim();
}

md.renderer.rules.fence = (toks, i) => {
  const t = toks[i];
  const lang = (t.info.trim().split(/[\s{,]/)[0] || '').toLowerCase();
  const line = t.attrGet('data-line') ?? '';
  if (lang === 'mermaid') return `<div class="diagram" data-line="${line}"><pre class="diagram-src">${esc(t.content)}</pre></div>\n`;
  if (lang === 'math' || lang === 'latex-display') return `<div class="math block" data-line="${line}">${esc(t.content)}</div>\n`;
  return `<div class="code" data-line="${line}" data-lang="${esc(lang)}"><pre><code>${esc(t.content)}</code></pre></div>\n`;
};
md.renderer.rules.code_block = (toks, i) =>
  `<div class="code" data-line="${toks[i].attrGet('data-line') ?? ''}" data-lang=""><pre><code>${esc(toks[i].content)}</code></pre></div>\n`;
md.renderer.rules.math_inline = (toks, i) =>
  `<span class="math${toks[i].meta.display ? ' block' : ''}">${esc(toks[i].content)}</span>`;
md.renderer.rules.math_block = (toks, i) =>
  `<div class="math block" data-line="${toks[i].attrGet('data-line') ?? ''}">${esc(toks[i].content)}</div>\n`;
md.renderer.rules.table_open = (toks, i) => `<div class="table"><div class="scroll"><table${md.renderer.renderAttrs(toks[i])}>\n`;
md.renderer.rules.table_close = () => '</table></div></div>\n';
// Pictures are resolved later, so nothing is fetched just by rendering.
md.renderer.rules.image = (toks, i, opts, env, self) => {
  const t = toks[i];
  const title = t.attrGet('title');
  return `<img data-src="${esc(t.attrGet('src') || '')}" alt="${esc(self.renderInlineAsText(t.children, opts, env))}"${title ? ` title="${esc(title)}"` : ''}>`;
};

export function render(source, { fix = true } = {}) {
  const text = source.replace(/\r\n?/g, '\n');
  const fm = frontMatter(text);
  let body = fm.body, lineMap = null, fixes = [];
  if (fix) {
    const r = repair(body);
    body = r.text;
    lineMap = r.map;
    fixes = r.fixes.map((f) => ({ ...f, line: f.line + fm.lines }));
  }
  const env = { lineMap, skip: fm.lines };
  const html = md.render(body, env);
  return { html, toc: env.toc || [], front: fm.data, fixes };
}

// Ticks or unticks the checkbox on one source line, leaving all else alone.
export function toggleTask(source, line, on) {
  const parts = source.split(/(\r\n|\n|\r)/);
  const i = line * 2;
  if (parts[i] === undefined) return null;
  const next = parts[i].replace(/^((?:\s|>)*(?:[-*+]|\d+[.)])\s+(?:(?:[-*+]|\d+[.)])\s+)*\[)[ xX](\])/, (_, a, b) => a + (on ? 'x' : ' ') + b);
  if (next === parts[i]) return parts[i].match(/\[[ xX]\]/) ? source : null;
  parts[i] = next;
  return parts.join('');
}

export function stats(source) {
  const text = frontMatter(source.replace(/\r\n?/g, '\n')).body.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/[#>*_`~|[\]()-]/g, ' ');
  const cjk = (text.match(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g) || []).length;
  const words = (text.replace(/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/g, ' ').match(/[\p{L}\p{N}][\p{L}\p{N}'’.-]*/gu) || []).length + cjk;
  return { words, chars: source.length, lines: source.split(/\r\n|\n|\r/).length, minutes: Math.max(1, Math.round(words / 230)) };
}
