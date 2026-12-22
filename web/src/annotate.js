// Highlights live outside the file. Each one stores its quote with a little
// text either side, so it can be found again after the file changes.

const CONTEXT = 32;

function textNodes(root) {
  const out = [];
  const w = root.ownerDocument.createTreeWalker(root, 4 /* text */, {
    acceptNode: (n) => (n.parentElement?.closest('.no-mark, .katex, .diagram, script, style') ? 2 : 1),
  });
  let at = 0, n;
  while ((n = w.nextNode())) { out.push({ n, at }); at += n.data.length; }
  return out;
}

const joined = (nodes) => nodes.map((x) => x.n.data).join('');

function offsetOf(nodes, node, off) {
  if (node.nodeType === 3) {
    const hit = nodes.find((x) => x.n === node);
    if (hit) return hit.at + off;
  }
  // Selection ends on an element: use the first text at or after that point.
  const r = node.ownerDocument.createRange();
  r.setStart(node, off);
  for (const x of nodes) if (r.comparePoint(x.n, 0) >= 0) return x.at;
  const last = nodes[nodes.length - 1];
  return last ? last.at + last.n.data.length : 0;
}

export function describe(root, range) {
  const nodes = textNodes(root);
  const all = joined(nodes);
  let a = offsetOf(nodes, range.startContainer, range.startOffset);
  let b = offsetOf(nodes, range.endContainer, range.endOffset);
  while (a < b && /\s/.test(all[a])) a++;
  while (b > a && /\s/.test(all[b - 1])) b--;
  if (b <= a) return null;
  return { quote: all.slice(a, b), before: all.slice(Math.max(0, a - CONTEXT), a), after: all.slice(b, b + CONTEXT), at: a };
}

export function locate(all, note) {
  let best = -1, score = -1;
  for (let i = all.indexOf(note.quote); i >= 0; i = all.indexOf(note.quote, i + 1)) {
    let s = 0;
    const pre = all.slice(Math.max(0, i - CONTEXT), i), post = all.slice(i + note.quote.length, i + note.quote.length + CONTEXT);
    while (s < note.before.length && s < pre.length && pre[pre.length - 1 - s] === note.before[note.before.length - 1 - s]) s++;
    let k = 0;
    while (k < note.after.length && k < post.length && post[k] === note.after[k]) k++;
    const total = s + k + 1 / (1 + Math.abs(i - note.at));
    if (total > score) { score = total; best = i; }
  }
  return best;
}

export function paint(root, notes) {
  clear(root);
  const missing = [];
  for (const note of notes) {
    const nodes = textNodes(root);
    const at = locate(joined(nodes), note);
    if (at < 0) { missing.push(note.id); continue; }
    const end = at + note.quote.length;
    for (const { n, at: s } of nodes) {
      const from = Math.max(at, s) - s, to = Math.min(end, s + n.data.length) - s;
      if (to <= from) continue;
      if (!n.data.slice(from, to).trim() && /^(TABLE|TBODY|THEAD|TR|UL|OL)$/.test(n.parentElement.tagName)) continue;
      const mid = from ? n.splitText(from) : n;
      if (to - from < mid.data.length) mid.splitText(to - from);
      const m = root.ownerDocument.createElement('mark');
      m.className = `note c-${note.colour}${note.text ? ' has-text' : ''}`;
      m.dataset.note = note.id;
      mid.replaceWith(m);
      m.append(mid);
    }
  }
  return missing;
}

export function clear(root) {
  for (const m of root.querySelectorAll('mark.note')) {
    const p = m.parentNode;
    m.replaceWith(...m.childNodes);
    p.normalize();
  }
}

export function toMarkdown(title, notes) {
  const body = notes.map((n) => `${n.quote.split('\n').map((l) => `> ${l}`).join('\n')}${n.text ? `\n\n${n.text}` : ''}`).join('\n\n---\n\n');
  return `# Highlights from ${title}\n\n${body}\n`;
}
