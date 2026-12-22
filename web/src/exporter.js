import { finishDiagrams } from './reader.js';

const b64 = (blob) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(blob); });
const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Rebuilds the page as one element with no buttons and every picture inside it.
async function snapshot(root) {
  await finishDiagrams();
  const copy = root.cloneNode(true);
  copy.querySelectorAll('.tools, .speaking-bar').forEach((x) => x.remove());
  copy.querySelectorAll('.speaking').forEach((x) => x.classList.remove('speaking'));
  copy.querySelectorAll('details').forEach((d) => d.setAttribute('open', ''));
  copy.querySelectorAll('input').forEach((i, n) => { if (root.querySelectorAll('input')[n]?.checked) i.setAttribute('checked', ''); else i.removeAttribute('checked'); });
  for (const img of copy.querySelectorAll('img')) {
    img.removeAttribute('loading');
    if (img.src.startsWith('data:')) continue;
    try {
      const res = await fetch(img.src);
      if (!res.ok) throw 0;
      img.src = await b64(await res.blob());
    } catch { img.remove(); }
  }
  return copy;
}

// Reads the stylesheets as written. The browser's own copy drops some rules.
async function styles() {
  let css = '';
  for (const l of document.querySelectorAll('link[data-page]')) css += await (await fetch(l.href)).text() + '\n';
  const urls = [...new Set([...css.matchAll(/url\("?([^")]+)"?\)/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:') && !u.startsWith('#')))];
  return { css, urls };
}
async function withFonts(root) {
  let { css, urls } = await styles();
  const used = new Set();
  for (const el of [root, ...root.querySelectorAll('*')]) getComputedStyle(el).fontFamily.split(',').forEach((f) => used.add(f.trim().replace(/["']/g, '')));
  // Keep only fonts this page really uses, so exports stay small.
  css = css.replace(/@font-face\s*\{[^}]*\}/g, (rule) => {
    const fam = /font-family:\s*["']?([^;"']+)/.exec(rule)?.[1];
    return used.has(fam) ? rule : '';
  });
  for (const u of urls) {
    if (!css.includes(u)) continue;
    try { css = css.replaceAll(u, await b64(await (await fetch(new URL(u, document.baseURI))).blob())); } catch { /* falls back to a system font */ }
  }
  return css;
}
const attrs = () => {
  const d = document.documentElement;
  return `data-theme="${d.dataset.theme}" data-mode="${d.dataset.mode}" data-font="${d.dataset.font}" style="${esc(d.getAttribute('style') || '')}"`;
};

export async function toHtml(root, title) {
  const css = await withFonts(root);
  const body = await snapshot(root);
  body.id = 'doc';
  return new Blob([`<!DOCTYPE html>\n<html lang="en" ${attrs()}>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${esc(title)}</title>\n<style>\n${css.replace(/<\/style/gi, '<\\/style')}\nbody{overflow:auto}\n#doc{margin:0 auto;padding-top:32px}\n</style>\n</head>\n<body class="exported">\n${body.outerHTML}\n</body>\n</html>\n`], { type: 'text/html' });
}

// Draws the page into one tall PNG, or several if it is very long.
export async function toImages(root) {
  const css = await withFonts(root);
  const body = await snapshot(root);
  body.id = 'doc';
  const width = Math.min(root.offsetWidth, 900);
  const scale = Math.min(2, Math.max(1, 1440 / width));
  const page = document.createElement('div');
  page.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
  const d = document.documentElement;
  page.className = 'exported';
  for (const k of ['theme', 'mode', 'font']) page.dataset[k] = d.dataset[k];
  page.setAttribute('style', `${d.getAttribute('style') || ''};width:${width}px;background:var(--bg)`);
  const st = document.createElement('style');
  st.textContent = css;
  page.append(st, body);

  // Measure off screen first.
  const holder = document.createElement('div');
  holder.style.cssText = 'position:absolute;left:-99999px;top:0;visibility:hidden';
  holder.append(page);
  document.body.append(holder);
  await document.fonts.ready;
  const height = Math.ceil(page.getBoundingClientRect().height);
  holder.remove();

  const xml = new XMLSerializer().serializeToString(page);
  const MAX = Math.floor(14000 / scale);
  const out = [];
  for (let y = 0; y < height; y += MAX) {
    const part = Math.min(MAX, height - y);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width * scale}" height="${part * scale}" viewBox="0 ${y} ${width} ${part}"><foreignObject x="0" y="0" width="${width}" height="${height + 40}">${xml}</foreignObject></svg>`;
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const c = document.createElement('canvas');
    c.width = Math.round(width * scale);
    c.height = Math.round(part * scale);
    c.getContext('2d').drawImage(img, 0, 0);
    out.push(await new Promise((ok, no) => c.toBlob((b) => (b ? ok(b) : no(new Error('The picture was too big to make'))), 'image/png')));
    c.width = 0;
  }
  return out;
}
