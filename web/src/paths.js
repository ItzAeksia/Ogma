// Finds which file a link points to, given the files we know about.
const norm = (p) => {
  const out = [];
  for (const part of p.split('/')) {
    if (!part || part === '.') continue;
    if (part === '..') { if (!out.length) return null; out.pop(); } else out.push(part);
  }
  return out.join('/');
};
const dirOf = (p) => p.slice(0, p.lastIndexOf('/') + 1);
const decode = (s) => { try { return decodeURIComponent(s); } catch { return s; } };
const bare = (p) => p.replace(/\.(md|markdown|mdown|mkdn?|mdx|txt)$/i, '').toLowerCase();

export function splitHash(href) {
  const i = href.indexOf('#');
  return i < 0 ? [href, ''] : [href.slice(0, i), decode(href.slice(i + 1))];
}
export function relative(from, href) {
  const path = decode(href.split('?')[0]);
  return norm(path.startsWith('/') ? path : dirOf(from || '') + path);
}
export function findLink(files, from, href) {
  const want = relative(from, href);
  if (want == null) return null;
  return files.find((f) => f.rel === want) || files.find((f) => bare(f.rel) === bare(want)) || null;
}
export function findWiki(files, from, target) {
  const want = bare(target.replace(/^\/+/, ''));
  const near = dirOf(from || '');
  const hits = files.filter((f) => { const b = bare(f.rel); return b === want || b.endsWith('/' + want); });
  return hits.sort((a, b) => (dirOf(b.rel) === near) - (dirOf(a.rel) === near) || a.rel.length - b.rel.length)[0] || null;
}
