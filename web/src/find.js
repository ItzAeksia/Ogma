// Search inside the open page. Matches are painted without touching the page.
const usesApi = typeof Highlight !== 'undefined' && CSS.highlights;

export function finder(root) {
  let ranges = [], at = -1;
  const clear = () => { ranges = []; at = -1; if (usesApi) { CSS.highlights.delete('find'); CSS.highlights.delete('find-now'); } };
  const focus = () => {
    if (at < 0) return;
    const r = ranges[at];
    r.startContainer.parentElement?.closest('details:not([open])')?.setAttribute('open', '');
    if (usesApi) { const now = new Highlight(r); now.priority = 2; CSS.highlights.set('find-now', now); }
    else { const s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    const b = r.getBoundingClientRect();
    window.scrollTo({ top: scrollY + b.top - innerHeight * 0.35, behavior: 'instant' });
  };
  return {
    clear,
    run(text) {
      clear();
      const want = text.toLowerCase();
      if (!want) return { n: 0, at: 0 };
      const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.parentElement.closest('.tools, .katex, style, .diagram-src') && !n.parentElement.closest('.bad') ? 2 : 1) });
      const nodes = []; let all = '', n, last;
      while ((n = w.nextNode())) {
        const block = n.parentElement.closest('p,li,h1,h2,h3,h4,h5,h6,td,th,pre,dt,dd,summary,div');
        if (last && block !== last) all += '\n'; // no matches across paragraphs
        last = block;
        nodes.push({ n, at: all.length });
        // Some letters change length when lowercased, so those stay as they are.
        const low = n.data.toLowerCase();
        all += low.length === n.data.length ? low : n.data;
      }
      let k = 0;
      for (let i = all.indexOf(want); i >= 0 && ranges.length < 5000; i = all.indexOf(want, i + want.length)) {
        while (k + 1 < nodes.length && nodes[k + 1].at <= i) k++;
        let e = k;
        while (e + 1 < nodes.length && nodes[e + 1].at < i + want.length) e++;
        const r = document.createRange();
        r.setStart(nodes[k].n, i - nodes[k].at);
        r.setEnd(nodes[e].n, i + want.length - nodes[e].at);
        ranges.push(r);
      }
      if (usesApi && ranges.length) CSS.highlights.set('find', new Highlight(...ranges));
      if (ranges.length) {
        at = ranges.findIndex((r) => r.getBoundingClientRect().top >= 60);
        if (at < 0) at = 0;
        focus();
      }
      return { n: ranges.length, at: at + 1 };
    },
    step(d) {
      if (!ranges.length) return { n: 0, at: 0 };
      at = (at + d + ranges.length) % ranges.length;
      focus();
      return { n: ranges.length, at: at + 1 };
    },
  };
}
