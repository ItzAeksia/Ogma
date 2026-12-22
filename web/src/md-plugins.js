// Small markdown-it plugins: maths, callouts, wiki links, front matter.

export function math(md) {
  const isSpace = (c) => c === ' ' || c === '\t' || c === '\n' || c === undefined;

  md.inline.ruler.before('escape', 'math_inline', (state, silent) => {
    const { src, pos } = state;
    let open, close, display = false;
    if (src.startsWith('\\(', pos)) { open = '\\('; close = '\\)'; }
    else if (src.startsWith('\\[', pos)) { open = '\\['; close = '\\]'; display = true; }
    else if (src.startsWith('$$', pos)) { open = '$$'; close = '$$'; display = true; }
    else if (src[pos] === '$') { open = '$'; close = '$'; }
    else return false;

    const start = pos + open.length;
    if (open === '$' && isSpace(src[start])) return false;
    let end = start;
    for (;;) {
      end = src.indexOf(close, end);
      if (end < 0) return false;
      let slashes = 0;
      while (src[end - 1 - slashes] === '\\') slashes++;
      if (slashes % 2 === 0) break;
      end += close.length;
    }
    if (end === start || end + close.length > state.posMax) return false;
    // "$5 and $10" is money, not maths.
    if (open === '$' && (isSpace(src[end - 1]) || /\d/.test(src[end + 1] || ''))) return false;
    if (!silent) {
      const t = state.push('math_inline', 'span', 0);
      t.content = src.slice(start, end);
      t.meta = { display };
    }
    state.pos = end + close.length;
    return true;
  });

  md.block.ruler.after('blockquote', 'math_block', (state, startLine, endLine, silent) => {
    const at = state.bMarks[startLine] + state.tShift[startLine];
    const first = state.src.slice(at, state.eMarks[startLine]);
    const open = first.startsWith('$$') ? '$$' : first.startsWith('\\[') ? '\\[' : null;
    if (!open) return false;
    const close = open === '$$' ? '$$' : '\\]';
    let line = startLine, body = first.slice(2), found = false;
    const parts = [];
    for (;;) {
      const cut = body.indexOf(close);
      if (cut >= 0) {
        if (body.slice(cut + 2).trim()) return false;
        parts.push(body.slice(0, cut));
        found = true;
        break;
      }
      parts.push(body);
      line++;
      if (line >= endLine) break;
      body = state.src.slice(state.bMarks[line] + state.tShift[line], state.eMarks[line]);
    }
    if (!found) return false;
    if (silent) return true;
    const t = state.push('math_block', 'div', 0);
    t.block = true;
    t.content = parts.join('\n').trim();
    t.map = [startLine, line + 1];
    state.line = line + 1;
    return true;
  }, { alt: ['paragraph', 'blockquote', 'list'] });
}

const CALLOUT = /^\[!([A-Za-z][\w-]*)\]([+-]?)[ \t]*(.*)$/;

export function callouts(md) {
  md.core.ruler.after('block', 'callouts', (state) => {
    const toks = state.tokens;
    for (let i = 0; i < toks.length; i++) {
      if (toks[i].type !== 'blockquote_open') continue;
      if (toks[i + 1]?.type !== 'paragraph_open' || toks[i + 2]?.type !== 'inline') continue;
      const inline = toks[i + 2];
      const nl = inline.content.indexOf('\n');
      const head = nl < 0 ? inline.content : inline.content.slice(0, nl);
      const m = CALLOUT.exec(head);
      if (!m) continue;
      const level = toks[i].level;
      let end = i + 1;
      while (end < toks.length && !(toks[end].type === 'blockquote_close' && toks[end].level === level)) end++;
      const type = m[1].toLowerCase();
      toks[i].type = 'callout_open';
      toks[i].meta = { type, fold: m[2], title: m[3] || type[0].toUpperCase() + type.slice(1) };
      if (toks[end]) { toks[end].type = 'callout_close'; toks[end].meta = toks[i].meta; }
      if (nl < 0) toks.splice(i + 1, 3);
      else inline.content = inline.content.slice(nl + 1);
    }
  });
  md.renderer.rules.callout_open = (t, i) => {
    const { type, fold, title } = t[i].meta;
    const line = t[i].map ? ` data-line="${t[i].map[0]}"` : '';
    const open = fold === '-' ? '' : ' open';
    const head = md.renderInline(title);
    return fold
      ? `<details class="callout" data-callout="${type}"${line}${open}><summary class="callout-title">${head}</summary>\n`
      : `<div class="callout" data-callout="${type}"${line}><p class="callout-title">${head}</p>\n`;
  };
  md.renderer.rules.callout_close = (t, i) => (t[i].meta.fold ? '</details>\n' : '</div>\n');
}

export function wikilinks(md) {
  md.inline.ruler.before('link', 'wikilink', (state, silent) => {
    const { src, pos } = state;
    const embed = src[pos] === '!';
    const at = embed ? pos + 1 : pos;
    if (!src.startsWith('[[', at)) return false;
    const end = src.indexOf(']]', at + 2);
    if (end < 0 || end + 2 > state.posMax) return false;
    const inner = src.slice(at + 2, end);
    if (!inner.trim() || /[\n[\]]/.test(inner)) return false;
    if (!silent) {
      const bar = inner.indexOf('|');
      const target = (bar < 0 ? inner : inner.slice(0, bar)).replace(/\\$/, '').trim();
      const label = bar < 0 ? target.replace(/^#/, '').replace('#', ' › ') : inner.slice(bar + 1).trim();
      const t = state.push('wikilink', '', 0);
      t.meta = { target, label, embed };
    }
    state.pos = end + 2;
    return true;
  });
  md.renderer.rules.wikilink = (t, i) => {
    const { target, label, embed } = t[i].meta;
    const e = md.utils.escapeHtml;
    if (embed && /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(target)) {
      const w = /^\d+$/.test(label) ? ` width="${label}"` : '';
      return `<img data-src="${e(target)}" data-wiki="1" alt="${e(w ? target : label)}"${w}>`;
    }
    return `<a class="wikilink" href="#" data-wiki="${e(target)}">${e(label)}</a>`;
  };
}

// Splits "---" front matter off the top. Returns simple key/value pairs.
export function frontMatter(text) {
  const m = /^\uFEFF?---[ \t]*\n([\s\S]*?)\n(?:---|\.\.\.)[ \t]*(?:\n|$)/.exec(text);
  if (!m || !/^[\w"'-][^:\n]*:/m.test(m[1])) return { data: null, lines: 0, body: text };
  const data = [];
  for (const line of m[1].split('\n')) {
    const kv = /^([\w"'][^:]*):(?:\s+(.*)|$)/.exec(line);
    if (kv) data.push([kv[1].replace(/^["']|["']$/g, ''), (kv[2] || '').replace(/^(["'])(.*)\1$/, '$2')]);
    else if (data.length && line.trim()) {
      const last = data[data.length - 1];
      last[1] += (last[1] ? ', ' : '') + line.trim().replace(/^- +/, '');
    }
  }
  const lines = m[0].split('\n').length - (m[0].endsWith('\n') ? 1 : 0);
  return { data, lines, body: text.slice(m[0].length) };
}
