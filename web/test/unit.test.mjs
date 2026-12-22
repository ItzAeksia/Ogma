import test from 'node:test';
import assert from 'node:assert/strict';
import { parseHTML } from 'linkedom';
import { render, toggleTask, slugify, stats } from '../src/markdown.js';
import { repair, splitRow } from '../src/repair.js';
import { frontMatter } from '../src/md-plugins.js';
import { tableToCsv } from '../src/tables.js';
import { locate, paint, clear } from '../src/annotate.js';

const dom = (html) => parseHTML(`<html><body>${html}</body></html>`).document;

test('repair closes an open code block', () => {
  const r = repair('a\n```js\nlet x');
  assert.ok(r.text.endsWith('\n```'));
  assert.equal(r.fixes[0].what, 'code-fence');
});
test('repair leaves correct files alone', () => {
  const s = '# Hi\n\n| a | b |\n|---|:-:|\n| 1 | 2 |\n\n```\n| x | y |\n#nope\n```\n\n#tag\n\n#!shebang';
  const r = repair(s);
  assert.equal(r.text, s);
  assert.equal(r.fixes.length, 0);
});
test('repair adds a missing table header line and keeps line numbers', () => {
  const src = 'intro\n| a | b |\n| 1 | 2 |\n\n- [ ] after';
  const { html } = render(src);
  assert.match(html, /<table/);
  assert.match(html, /data-task="4"/);
  assert.doesNotMatch(render(src, { fix: false }).html, /<table/);
});
test('repair evens up a short header line', () => {
  assert.match(render('| a | b | c |\n|---|---|\n| 1 | 2 | 3 |').html, /<table/);
});
test('repair fixes headings without a space', () => {
  assert.equal(render('##Setup guide').toc[0].text, 'Setup guide');
});
test('rows split on real bars only', () => {
  assert.deepEqual(splitRow('| a \\| b | `x|y` | c |'), ['a \\| b', '`x|y`', 'c']);
});
test('task lines survive front matter', () => {
  const src = '---\ntitle: T\n---\n\n- [ ] one\n- [x] two\n';
  const { html, front } = render(src);
  assert.deepEqual(front, [['title', 'T']]);
  const boxes = [...dom(html).querySelectorAll('input.tick')];
  assert.deepEqual(boxes.map((b) => b.dataset.task), ['4', '5']);
  assert.equal(toggleTask(src, 4, true), src.replace('- [ ] one', '- [x] one'));
  assert.equal(toggleTask(src, 5, false), src.replace('- [x] two', '- [ ] two'));
});
test('ticking keeps Windows line endings', () => {
  assert.equal(toggleTask('a\r\n\r\n1. [ ] x\r\n', 2, true), 'a\r\n\r\n1. [x] x\r\n');
  assert.equal(toggleTask('> - [ ] q', 0, true), '> - [x] q');
  assert.equal(toggleTask('no box', 0, true), null);
});
test('a rule is not front matter', () => {
  assert.equal(frontMatter('---\n\nhello\n\n---\n').data, null);
});
test('front matter lists', () => {
  assert.deepEqual(frontMatter('---\ntags:\n  - a\n  - b\ndate: 2026-01-01\n---\nx').data, [['tags', 'a, b'], ['date', '2026-01-01']]);
});
test('maths but not money', () => {
  assert.match(render('Euler $e^{i\\pi}$ ok').html, /class="math"/);
  assert.match(render('\\(a+b\\) and \\[c\\]').html, /class="math block"/);
  assert.match(render('$$\nx^2\n$$').html, /<div class="math block"/);
  assert.doesNotMatch(render('It costs $5 and $10 today').html, /class="math/);
  assert.doesNotMatch(render('`$x$`').html, /class="math/);
});
test('callouts', () => {
  const { html } = render('> [!WARNING] Mind **out**\n> body\n\n> [!tip]- Folded\n> secret\n\n> plain');
  assert.match(html, /<div class="callout" data-callout="warning" data-line="0">/);
  assert.match(html, /<details class="callout" data-callout="tip" data-line="3">/);
  assert.match(html, /<blockquote/);
  assert.match(render('> [!NOTE]\n> text').html, /Note<\/p>\s*<p[^>]*>text/);
});
test('wiki links', () => {
  const { html } = render('See [[Plan#Goals|the goals]] and [[Home]] and ![[cat.png|200]]');
  assert.match(html, /data-wiki="Plan#Goals">the goals</);
  assert.match(html, /data-wiki="Home">Home</);
  assert.match(html, /data-src="cat.png" data-wiki="1"[^>]*width="200"/);
});
test('headings match GitHub links and stay unique', () => {
  const { toc } = render('# Hello, World!\n## Hello, World!\n## Ünïcode Ω\n');
  assert.deepEqual(toc.map((t) => t.id), ['hello-world', 'hello-world-1', 'ünïcode-ω']);
  assert.equal(slugify('A & B'), 'a--b');
});
test('pictures never load by themselves', () => {
  const { html } = render('![a](https://x.test/a.png)');
  assert.doesNotMatch(html, / src=/);
  assert.match(html, /data-src="https:\/\/x.test\/a.png"/);
});
test('unsafe links are not links', () => {
  assert.doesNotMatch(render('[x](javascript:alert(1))').html, /<a/);
});
test('table alignment survives without styles', () => {
  const { html } = render('| a | b |\n|---|--:|\n| 1 | 2 |');
  assert.match(html, /<td align="right">2/);
  assert.doesNotMatch(html, /style=/);
});
test('csv', () => {
  const t = dom('<table><tr><td>a,b</td><td>say "hi"</td></tr><tr><td>=1+1</td><td>-5</td></tr></table>').querySelector('table');
  if (!t.rows) Object.defineProperty(t, 'rows', { get() { return this.querySelectorAll('tr'); } });
  for (const r of t.rows) if (!r.cells) Object.defineProperty(r, 'cells', { get() { return this.querySelectorAll('td,th'); } });
  assert.equal(tableToCsv(t), '"a,b","say ""hi"""\r\n\'=1+1,-5');
});
test('highlights pick the right copy by context', () => {
  const all = 'the cat sat. a dog ran. the cat slept.';
  assert.equal(locate(all, { quote: 'cat', before: 'ran. the ', after: ' slept', at: 0 }), 28);
  assert.equal(locate(all, { quote: 'fish', before: '', after: '', at: 0 }), -1);
});
test('word count', () => {
  assert.equal(stats('# One two\n\nthree').words, 3);
});
