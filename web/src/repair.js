// Fixes common mistakes for display only. The file itself is never changed.
// Line numbers must stay the same so checkboxes and editing keep pointing at
// the right source line, so fixes only ever change text within a line, or add
// text after the last line. Changes that would need a new line are reported
// through `breaks`: source lines that need a blank line before them.

const FENCE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const ROW = /^\s*\|.*\|\s*$/;
const DELIM = /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

export function splitRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '', code = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '\\' && s[i + 1] === '|') { cur += '\\|'; i++; continue; }
    if (c === '`') code = !code;
    if (c === '|' && !code) { cells.push(cur.trim()); cur = ''; continue; }
    cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

export function repair(text) {
  const lines = text.split('\n');
  const fixes = [];
  const breaks = new Map(); // line index -> text to insert before that line
  let fence = null;
  let i = 0;

  while (i < lines.length) {
    const m = FENCE.exec(lines[i]);
    if (fence) {
      if (m && m[2][0] === fence.ch && m[2].length >= fence.len && !m[3].trim()) fence = null;
      i++;
      continue;
    }
    if (m && !(m[2][0] === '`' && m[3].includes('`'))) {
      fence = { ch: m[2][0], len: m[2].length, line: i };
      i++;
      continue;
    }

    // "#Heading" with no space. Leaves "#tag" style single words alone.
    const h = /^(#{1,6})([^\s#!].*)$/.exec(lines[i]);
    if (h && (h[1].length > 1 || /\s/.test(h[2].trim()))) {
      lines[i] = `${h[1]} ${h[2]}`;
      fixes.push({ line: i, what: 'heading' });
    }

    if (ROW.test(lines[i])) {
      let end = i;
      while (end + 1 < lines.length && ROW.test(lines[end + 1])) end++;
      const hasDelim = end > i && DELIM.test(lines[i + 1]) && lines[i + 1].includes('-');
      if (end > i) {
        const rows = [];
        for (let r = i; r <= end; r++) rows.push(splitRow(lines[r]));
        const width = rows[0].length;
        if (width > 1 || hasDelim) {
          if (i > 0 && lines[i - 1].trim() && !/^\s*[>|]/.test(lines[i - 1])) {
            breaks.set(i, '');
            fixes.push({ line: i, what: 'table-gap' });
          }
          if (!hasDelim) {
            breaks.set(i + 1, '| ' + rows[0].map(() => '---').join(' | ') + ' |');
            fixes.push({ line: i, what: 'table-header' });
          } else if (rows[1].length !== width) {
            const d = rows[1].slice(0, width);
            while (d.length < width) d.push('---');
            lines[i + 1] = '| ' + d.join(' | ') + ' |';
            fixes.push({ line: i + 1, what: 'table-columns' });
          }
        }
      }
      i = end + 1;
      continue;
    }
    i++;
  }

  if (fence) {
    lines.push(fence.ch.repeat(fence.len));
    fixes.push({ line: fence.line, what: 'code-fence' });
  }

  // Apply insertions while keeping a map from output line to source line.
  const out = [], map = [];
  lines.forEach((l, n) => {
    if (breaks.has(n)) { out.push(breaks.get(n)); map.push(n); }
    out.push(l);
    map.push(n);
  });
  map.push(lines.length);
  return { text: out.join('\n'), map, fixes };
}
