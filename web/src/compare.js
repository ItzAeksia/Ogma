import { diffLines, diffWordsWithSpace } from 'diff';
import { h } from './dom.js';

const split = (s) => { const a = s.split('\n'); if (a[a.length - 1] === '') a.pop(); return a; };

export function compareView(before, after) {
  const clean = (s) => s.replace(/\r\n?/g, '\n').replace(/([^\n])$/, '$1\n');
  const parts = diffLines(clean(before), clean(after));
  let a = 1, b = 1, added = 0, removed = 0;
  const rows = [];
  const line = (kind, na, nb, content) => h('div', { class: `d ${kind}` }, h('i', {}, na || ''), h('i', {}, nb || ''), h('span', {}, content));

  for (let p = 0; p < parts.length; p++) {
    const part = parts[p], ls = split(part.value);
    if (!part.added && !part.removed) {
      const head = p === 0 ? 0 : 3, tail = p === parts.length - 1 ? 0 : 3;
      const all = ls.map((l) => line('same', a++, b++, l || ' '));
      if (all.length > head + tail + 4) {
        const hidden = all.slice(head, all.length - tail);
        const more = h('button', { class: 'd-more', type: 'button', onclick: () => more.replaceWith(...hidden) }, `Show ${hidden.length} unchanged lines`);
        rows.push(...all.slice(0, head), more, ...(tail ? all.slice(-tail) : []));
      } else rows.push(...all);
      continue;
    }
    const nextPart = parts[p + 1];
    if (part.removed && nextPart?.added) {
      const to = split(nextPart.value);
      removed += ls.length; added += to.length;
      const pairs = Math.min(ls.length, to.length);
      const dels = [], adds = [];
      ls.forEach((l, i) => dels.push(line('del', a++, 0, i < pairs && l.length + to[i].length < 4000 ? words(l, to[i], 'removed') : l || ' ')));
      to.forEach((l, i) => adds.push(line('add', 0, b++, i < pairs && l.length + ls[i].length < 4000 ? words(ls[i], l, 'added') : l || ' ')));
      rows.push(...dels, ...adds);
      p++;
      continue;
    }
    if (part.removed) { removed += ls.length; ls.forEach((l) => rows.push(line('del', a++, 0, l || ' '))); }
    else { added += ls.length; ls.forEach((l) => rows.push(line('add', 0, b++, l || ' '))); }
  }
  return { added, removed, el: h('div', { class: 'diff' }, rows) };
}
function words(x, y, side) {
  return diffWordsWithSpace(x, y).filter((w) => (side === 'added' ? !w.removed : !w.added))
    .map((w) => (w.added || w.removed ? h('b', {}, w.value) : w.value));
}
