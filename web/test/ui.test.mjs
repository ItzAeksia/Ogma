// Runs the real interface in Chrome against a stand-in phone.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright-core';

const WWW = process.env.WWW || new URL('../../app/src/main/assets/www', import.meta.url).pathname;
const SHOTS = process.env.SHOTS;
const types = { html: 'text/html', js: 'text/javascript', css: 'text/css', woff2: 'font/woff2', md: 'text/plain; charset=utf-8', txt: 'text/plain' };
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAEBgIApD5fRAAAAABJRU5ErkJggg==', 'base64');
let server, browser, base;
const hits = [];

before(async () => {
  server = http.createServer(async (req, res) => {
    const u = new URL(req.url, 'http://x');
    hits.push(u.pathname + u.search);
    if (u.pathname === '/local' || u.pathname === '/web') { res.setHeader('content-type', 'image/png'); return res.end(png); }
    const here = u.pathname === '/sample.md' || u.pathname === '/fake-phone.js';
    try {
      let body = await readFile(here ? new URL(`.${u.pathname}`, import.meta.url) : WWW + (u.pathname === '/' ? '/index.html' : u.pathname));
      const ext = (u.pathname === '/' ? 'html' : u.pathname.split('.').pop());
      if (ext === 'html') body = String(body).replace('<script type="module"', '<script src="fake-phone.js"></script><script type="module"');
      res.setHeader('content-type', types[ext] || 'application/octet-stream');
      res.end(body);
    } catch { res.statusCode = 404; res.end(); }
  }).listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://localhost:${server.address().port}/`;
  browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
});
after(async () => { await browser.close(); server.close(); });

async function start(setup, dark = true) {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 892 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_/.test(m.text())) page.errors.push(m.text()); });
  if (setup) await page.addInitScript(setup);
  await page.goto(base);
  await page.waitForSelector('body.ready');
  if (!dark) await page.evaluate(() => Ogma.event('dark', { on: false }));
  return page;
}
const shot = (page, name) => SHOTS && page.waitForTimeout(350).then(() => page.screenshot({ path: `${SHOTS}/${name}.png` }));
const openDoc = async (page, uri = 'tree/readme') => { await page.evaluate((u) => Ogma.event('launch', { uri: u }), uri); await page.waitForSelector('#reader:not([hidden]) #doc h1'); await page.waitForTimeout(250); };
const pickText = (page, text) => page.evaluate((t) => {
  const w = document.createTreeWalker(document.querySelector('#doc'), 4); let n;
  while ((n = w.nextNode())) { const i = n.data.indexOf(t); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + t.length); n.parentElement.scrollIntoView({ block: 'center' }); getSelection().removeAllRanges(); getSelection().addRange(r); return true; } }
  return false;
}, text);
const back = (page) => page.evaluate(() => Ogma.back());
const inStore = (page, prefix) => page.evaluate((p) => Object.entries(__store).filter(([k]) => k.startsWith(p)).map(([, v]) => JSON.parse(v)), prefix);

test('empty library, then recents', async () => {
  const p = await start();
  await shot(p, '01-empty');
  await openDoc(p);
  await back(p);
  await p.waitForSelector('.resume');
  assert.match(await p.textContent('.resume'), /Welcome to Ogma/);
  await openDoc(p, 'tree/setup'); await back(p);
  await openDoc(p, 'tree/log'); await back(p);
  await shot(p, '02-library');
  assert.equal(await p.locator('.files .file').count(), 3);
  assert.deepEqual(p.errors, []);
});

test('renders everything and blocks unsafe content', async () => {
  const p = await start();
  await openDoc(p);
  await shot(p, '03-reader');
  assert.equal(await p.locator('#doc .katex').count() >= 2, true);
  assert.equal(await p.locator('#doc .hljs-keyword').count() > 1, true);
  await p.locator('#doc .diagram').scrollIntoViewIfNeeded();
  await p.waitForSelector('#doc .diagram.drawn', { timeout: 15000 });
  await shot(p, '04-diagram');
  assert.equal(await p.locator('#doc h2', { hasText: 'Broken heading' }).count(), 1);
  assert.equal(await p.locator('#doc table').count(), 2);
  assert.equal(await p.evaluate(() => window.__hacked), undefined);
  assert.equal(await p.locator('#doc script, #doc [onerror], #doc a[href^="javascript"]').count(), 0);
  assert.equal(hits.some((h) => h.startsWith('/web')), false, 'no web picture before permission');
  assert.equal(hits.some((h) => h.startsWith('/local') && h.includes('images%2Fpic.png')), true);
  assert.deepEqual(p.errors, []);
});

test('web pictures load only after a yes', async () => {
  const p = await start();
  await openDoc(p);
  hits.length = 0;
  await p.getByRole('button', { name: 'Always for this file' }).click();
  await p.waitForFunction(() => [...document.querySelectorAll('#doc img')].some((i) => i.src.includes('/web?')));
  assert.equal(await p.evaluate(() => __log.filter((l) => l[0] === 'net').at(-1)[1]), true);
  await back(p);
  await openDoc(p, 'tree/setup');
  assert.equal(await p.evaluate(() => __log.filter((l) => l[0] === 'net').at(-1)[1]), false);
});

test('ticking a box saves the file', async () => {
  const p = await start();
  await openDoc(p);
  await p.locator('input.tick').nth(1).click();
  await p.waitForFunction(() => __files['tree/readme'].text.includes('- [x] Press and hold'));
  assert.equal(await p.evaluate(() => __files['tree/readme'].text.includes('  - [ ] Nested')), true);
});

test('links between files, and back again', async () => {
  const p = await start();
  await openDoc(p);
  await p.locator('#doc a', { hasText: 'setup guide' }).click();
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Setup guide.md');
  await p.locator('#doc a.wikilink').click();
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Welcome to Ogma.md');
  await back(p);
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Setup guide.md');
  await p.waitForTimeout(200);
  await back(p);
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Welcome to Ogma.md');
  await p.locator('#doc a', { hasText: 'the maths' }).click();
  await p.waitForTimeout(700);
  const top = await p.evaluate(() => document.querySelector('#maths').getBoundingClientRect().top);
  assert.ok(top > 40 && top < 160, `heading at ${top}`);
});

test('remembers the reading position', async () => {
  const p = await start();
  await openDoc(p);
  await p.evaluate(() => document.querySelector('#diagrams').scrollIntoView());
  await p.waitForTimeout(600);
  const y = await p.evaluate(() => scrollY);
  await back(p); await p.waitForSelector('.resume'); await shot(p, '05-resume');
  await p.click('.resume'); await p.waitForTimeout(500);
  const y2 = await p.evaluate(() => scrollY);
  assert.ok(Math.abs(y - y2) < 80, `${y} vs ${y2}`);
});

test('search in the file', async () => {
  const p = await start();
  await openDoc(p);
  await p.getByRole('button', { name: 'Search in file' }).click();
  await p.fill('.find input', 'quick brown');
  await p.waitForFunction(() => document.querySelector('.count').textContent === '1/2');
  await p.getByRole('button', { name: 'Next match' }).click();
  assert.equal(await p.textContent('.count'), '2/2');
  await shot(p, '06-find');
  await back(p);
  assert.equal(await p.locator('.finding').count(), 0);
});

test('highlights survive reopening and edits', async () => {
  const p = await start();
  await openDoc(p);
  assert.equal(await pickText(p, 'fox naps'), true);
  await p.waitForSelector('#selbar.on');
  await shot(p, '07-select');
  await p.locator('#selbar .c-blue').click();
  await p.waitForSelector('#doc mark.c-blue');
  await p.locator('#doc mark.c-blue').click();
  await p.fill('.sheet textarea', 'Lazy fox');
  await p.getByRole('button', { name: 'Done' }).click();
  await p.waitForTimeout(300);
  await back(p);
  await p.evaluate(() => { __files['tree/readme'].text = __files['tree/readme'].text.replace('## Things', 'New words up here.\n\n## Things'); });
  await openDoc(p);
  assert.equal(await p.textContent('#doc mark.note'), 'fox naps');
  await p.getByRole('button', { name: 'Highlights and notes' }).click();
  assert.match(await p.textContent('.notes'), /Lazy fox/);
  await shot(p, '08-notes');
  assert.equal(await p.evaluate(() => /mark|naps\*/.test(__files['tree/readme'].text.split('Last bit')[1])), false);
});

test('edit, save, and undo', async () => {
  const p = await start();
  await openDoc(p, 'tree/setup');
  await p.click('[data-mode="edit"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.press('Control+Home');
  await p.keyboard.type('Hello ');
  await shot(p, '09-edit');
  await p.waitForSelector('.dirty .save');
  await p.click('.save');
  await p.waitForFunction(() => __files['tree/setup'].text.startsWith('Hello # Setup'));
  await p.getByRole('button', { name: 'Undo' }).click();
  await p.waitForSelector('.dirty');
  await p.getByRole('button', { name: 'Bold' }).click();
  await p.click('[data-mode="raw"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="false"]');
  assert.deepEqual(p.errors, []);
});

test('never saves over someone else’s change without asking', async () => {
  const p = await start();
  await openDoc(p, 'tree/setup');
  await p.click('[data-mode="edit"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.type('Mine ');
  await p.evaluate(() => { const f = __files['tree/setup']; f.text += 'theirs\n'; });
  await p.click('.save');
  await p.getByRole('button', { name: 'Compare them first' }).click();
  await p.waitForSelector('.diff .d.add');
  await shot(p, '10-compare');
  assert.equal(await p.evaluate(() => __files['tree/setup'].text.includes('Mine')), false);
});

test('unsaved work survives the app being closed', async () => {
  const p = await start();
  await openDoc(p, 'tree/setup');
  await p.click('[data-mode="edit"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.type('Precious ');
  await p.waitForTimeout(1000);
  await p.reload(); await p.waitForSelector('body.ready');
  await p.evaluate(() => Ogma.event('launch', { uri: 'tree/setup' }));
  await p.getByRole('button', { name: 'Bring them back' }).click();
  await p.waitForFunction(() => document.querySelector('#doc').textContent.includes('Precious'));
});

test('live reload', async () => {
  const p = await start();
  await openDoc(p, 'tree/log');
  await p.evaluate(() => { const f = __files['tree/log']; f.text = '# Changes\n\nBrand new line\n'; f.mtime = Date.now(); });
  await p.waitForFunction(() => document.querySelector('#doc').textContent.includes('Brand new line'), null, { timeout: 6000 });
});

test('paste, then save to a file', async () => {
  const p = await start();
  await p.getByRole('button', { name: 'Paste' }).click();
  await p.waitForSelector('#doc h1');
  assert.equal(await p.textContent('.title b'), 'Pasted reply.md');
  await p.waitForSelector('#doc .katex');
  await p.click('.save');
  await p.waitForFunction(() => __log.some((l) => l[0] === 'create'));
  await back(p);
  await p.waitForSelector('#library:not([hidden])');
  assert.equal(await p.locator('.files .file').count(), 1);
});

test('new notes are kept without saving', async () => {
  const p = await start();
  await p.getByRole('button', { name: 'New note' }).click();
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.type('# My idea');
  await back(p); await p.waitForSelector('#doc h1'); await back(p);
  await p.waitForSelector('#library:not([hidden])');
  await p.waitForTimeout(500);
  await p.reload(); await p.waitForSelector('.resume');
  await p.click('.resume'); await p.waitForSelector('#doc h1');
  assert.equal(await p.textContent('#doc h1'), 'My idea');
});

test('read-only files offer a copy instead', async () => {
  const p = await start();
  await openDoc(p, 'lone');
  await p.locator('input.tick').click();
  await p.click('.save');
  await p.waitForFunction(() => __log.some((l) => l[0] === 'create'));
  assert.equal(await p.evaluate(() => __files['made/from-mail.md'].text.includes('[x]')), true);
});

test('files we lose access to open from the saved copy', async () => {
  const p = await start();
  await openDoc(p, 'lone'); await back(p); await p.waitForSelector('#library:not([hidden])');
  await p.evaluate(() => { __files.lone.gone = true; });
  await openDoc(p, 'lone');
  assert.match(await p.textContent('.title small'), /Saved copy/);
});

test('folders, folder search and ZIPs', async () => {
  const p = await start();
  await p.getByRole('tab', { name: 'Folders' }).click();
  await p.getByRole('button', { name: 'Add folder' }).click();
  await p.waitForSelector('.folder .file');
  await shot(p, '11-folders');
  await p.locator('.file', { hasText: 'docs' }).click();
  await p.waitForSelector('text=Go up');
  await p.getByRole('button', { name: 'Search your folders' }).click();
  await p.fill('.sheet input', 'stem');
  await p.waitForSelector('.hit');
  await shot(p, '12-search');
  await p.locator('.hit').first().click();
  await p.waitForSelector('#reader:not([hidden]) #doc h1');
  await back(p); await p.waitForSelector('#library:not([hidden])');
  await p.evaluate(() => { __pick = 'zipfile'; });
  await p.getByRole('button', { name: 'Open file' }).click();
  await p.waitForSelector('.sheet .row');
  assert.equal(await p.locator('.sheet .row').count(), 2);
  await p.locator('.sheet .row').first().click();
  await p.waitForSelector('#doc h1');
  await p.locator('#doc a').click();
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'two.md');
});

test('reads aloud', async () => {
  const p = await start();
  await openDoc(p);
  await p.getByRole('button', { name: 'Read aloud' }).click();
  await p.waitForSelector('#doc .speaking');
  await shot(p, '13-speak');
  const first = await p.textContent('#doc .speaking');
  await p.getByRole('button', { name: 'Next paragraph' }).click();
  await p.waitForFunction((x) => document.querySelector('#doc .speaking')?.textContent !== x, first);
  await p.getByRole('button', { name: 'Pause' }).click();
  await p.getByRole('button', { name: 'Play', exact: true }).waitFor();
  // Leaving the app doesn't stop it, and changing the look keeps its place.
  await p.evaluate(() => { Ogma.event('pause', {}); Ogma.event('dark', { on: false }); });
  await p.waitForTimeout(500);
  assert.equal(await p.locator('.talking').count(), 1);
  assert.equal(await p.locator('#doc .speaking').count(), 1);
  await back(p);
  assert.equal(await p.locator('.talking').count(), 0);
  assert.equal(await p.locator('#reader:not([hidden])').count(), 1);
});

test('exports a web page and a picture', async () => {
  const p = await start();
  await openDoc(p);
  for (const kind of ['Web page', 'Long picture']) {
    await p.getByRole('button', { name: 'More' }).click();
    await p.getByRole('button', { name: 'Share or export' }).click();
    await p.locator('.sheet .row', { hasText: kind }).click();
    await p.getByRole('button', { name: 'Save to phone' }).click();
    const n = kind === 'Web page' ? 1 : 2;
    await p.waitForFunction((k) => (window.__saved || []).length >= k, n, { timeout: 30000 });
    await p.waitForTimeout(300);
  }
  const [html, img] = await p.evaluate(() => __saved.map((s) => ({ name: s.name, data: s.data })));
  const text = Buffer.concat(html.data.map((d) => Buffer.from(d, 'base64'))).toString();
  assert.equal(html.name, 'Welcome to Ogma.html');
  assert.match(text, /<svg/); assert.match(text, /Hello, /); assert.doesNotMatch(text, /src="http/);
  const pic = Buffer.concat(img.data.map((d) => Buffer.from(d, 'base64')));
  assert.equal(pic.subarray(1, 4).toString(), 'PNG');
  assert.ok(pic.length > 50000);
  if (SHOTS) { const { writeFile } = await import('node:fs/promises'); await writeFile(`${SHOTS}/export.png`, pic); await writeFile(`${SHOTS}/export.html`, text); }
  assert.deepEqual(p.errors, []);
});

test('themes and sheets', async () => {
  const p = await start(null, false);
  await openDoc(p);
  await shot(p, '14-light');
  await p.getByRole('button', { name: 'Look' }).click();
  await shot(p, '15-look');
  await p.getByRole('radio', { name: 'Sepia' }).first().click(); await p.getByRole('radio', { name: 'Literata' }).click();
  await back(p); await p.waitForTimeout(400); await shot(p, '16-sepia');
  await p.getByRole('button', { name: 'Contents' }).click(); await shot(p, '17-contents');
  await p.locator('.toc button', { hasText: 'Diagrams' }).click(); await p.waitForTimeout(800);
  assert.equal(await p.locator('.scrim').count(), 0);
  await back(p); await p.waitForSelector('#library:not([hidden])');
  await p.getByRole('button', { name: 'Settings' }).click(); await shot(p, '18-settings');
  await p.locator('.row', { hasText: 'Licences' }).click(); await p.waitForFunction(() => document.querySelector('.licences')?.textContent.includes('markdown-it'));
  assert.deepEqual(p.errors, []);
});

test('every theme applies its own colours', async () => {
  const p = await start();
  const seen = new Set();
  const names = ['Night', 'AMOLED', 'Phoenix', 'Poseidon', 'Hades', 'Artemis', 'Odin', 'Dionysus', 'Light', 'Sepia', 'Persephone', 'Iris', 'Apollo', 'Athena', 'Aphrodite', 'Boreas'];
  await openDoc(p, 'tree/setup');
  await p.getByRole('button', { name: 'Look' }).click();
  await p.getByRole('switch', { name: /Match/ }).click();
  for (const name of names) {
    await p.getByRole('radio', { name, exact: true }).first().click();
    seen.add(await p.evaluate(() => { const c = getComputedStyle(document.documentElement); return ['--bg', '--main', '--link'].map((k) => c.getPropertyValue(k)).join(); }));
    assert.equal(await p.evaluate(() => document.documentElement.dataset.mode), names.indexOf(name) < 8 ? 'dark' : 'light');
    assert.equal(await p.locator('.themes [aria-checked="true"]').count(), 1);
  }
  await shot(p, '28-themes');
  assert.equal(seen.size, 16);
});

test('themes can be changed from Settings with no file open', async () => {
  const p = await start();
  await p.getByRole('button', { name: 'Settings' }).click();
  await p.waitForTimeout(400);
  await shot(p, '19-settings');
  await p.locator('.sheet .row', { hasText: 'Themes, fonts' }).click();
  await p.getByRole('radio', { name: 'Poseidon' }).first().click();
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'poseidon');
  await p.waitForTimeout(700);
  await p.reload(); await p.waitForSelector('body.ready');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'poseidon');
  assert.deepEqual(p.errors, []);
});

test('choosing a voice', async () => {
  const p = await start();
  await openDoc(p);
  await p.getByRole('button', { name: 'Read aloud' }).click();
  await shot(p, '20-speak');
  await p.getByRole('button', { name: 'Voice', exact: true }).click();
  await p.getByRole('radio', { name: 'Voice 2' }).click();
  await shot(p, '21-voices');
  assert.deepEqual(await p.evaluate(() => [__log.filter((l) => l[0] === 'preview').at(-1)[1].voice, __log.filter((l) => l[0] === 'tune').at(-1)[1].voice]), ['gb-b', 'gb-b']);
  assert.match(await p.getByRole('radio', { name: 'Voice 3' }).textContent(), /online/);
  await p.getByLabel('Language').selectOption('fr-FR');
  assert.equal(await p.locator('.voices li').count(), 2);
  assert.deepEqual(p.errors, []);
});

test('tabs keep each file as it was', async () => {
  const p = await start();
  const name = () => p.textContent('.title b');
  await openDoc(p, 'tree/setup'); await openDoc(p, 'tree/log');
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'changelog.md');
  assert.equal(await p.locator('.tab').count(), 2);
  await p.click('[data-mode="edit"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.type('Half done ');
  await p.evaluate(() => Ogma.event('launch', { uri: 'tree/readme' }));
  await p.waitForFunction(() => document.querySelectorAll('.tab').length === 3);
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Welcome to Ogma.md');
  await p.waitForTimeout(300);
  await shot(p, '22-tabs');
  assert.equal(await p.locator('.scrim').count(), 0, 'no questions when switching');
  await p.locator('.tab', { hasText: 'changelog' }).getByRole('tab').click();
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  assert.match(await p.textContent('.cm-content'), /Half done/);
  assert.equal(await p.evaluate(() => __files['tree/log'].text.includes('Half')), false);
  await p.getByRole('button', { name: 'Close changelog.md' }).click();
  await p.getByRole('button', { name: 'Save', exact: true }).last().click();
  await p.waitForFunction(() => document.querySelectorAll('.tab').length === 2);
  assert.equal(await p.evaluate(() => __files['tree/log'].text.includes('Half')), true);
  await p.waitForTimeout(300);
  assert.equal(await name(), 'Welcome to Ogma.md');
  // Following a link stays in the same tab, unless that file already has one.
  await p.locator('#doc a', { hasText: 'setup guide' }).click();
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'Setup guide.md');
  assert.equal(await p.locator('.tab').count(), 2);
  await back(p); await p.waitForSelector('#library:not([hidden])');
  await shot(p, '23-library-tabs');
  await p.waitForTimeout(500);
  await p.reload(); await p.waitForSelector('.open-now');
  assert.match(await p.textContent('.open-now'), /2 open tabs/);
  await p.getByRole('button', { name: 'Close all' }).click();
  assert.equal(await p.locator('.open-now').count(), 0);
  assert.deepEqual(p.errors, []);
});

test('settings are still set after a restart', async () => {
  const p = await start();
  await p.getByRole('button', { name: 'Settings' }).click();
  await p.getByRole('radio', { name: 'Always load' }).click();
  await p.getByRole('switch', { name: /Tidy/ }).click();
  await p.waitForTimeout(700);
  await p.reload(); await p.waitForSelector('body.ready');
  await openDoc(p);
  assert.equal(await p.evaluate(() => __log.filter((l) => l[0] === 'net').at(-1)[1]), true);
  assert.equal(await p.locator('#doc h2', { hasText: 'Broken heading' }).count(), 0);
});

test('tabs can be turned off', async () => {
  const p = await start();
  await p.getByRole('button', { name: 'Settings' }).click();
  await p.getByRole('switch', { name: /tabs/ }).click();
  await back(p); await p.waitForTimeout(300);
  await openDoc(p, 'tree/setup'); await p.evaluate(() => Ogma.event('launch', { uri: 'tree/log' }));
  await p.waitForFunction(() => document.querySelector('.title b').textContent === 'changelog.md');
  assert.equal(await p.locator('.tab').count(), 0);
});

test('new, rename, delete and sort in a folder', async () => {
  const p = await start();
  await p.getByRole('tab', { name: 'Folders' }).click();
  await p.getByRole('button', { name: 'Add folder' }).click();
  await p.waitForSelector('.folder .file');
  await shot(p, '24-folder');
  await p.getByRole('button', { name: 'New note in Notes' }).click();
  await p.fill('.sheet input', 'Shopping: list'); await p.keyboard.press('Enter');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  assert.equal(await p.textContent('.title b'), 'Shopping list.md');
  await p.getByRole('button', { name: 'Picture', exact: true }).click();
  await p.waitForFunction(() => document.querySelector('.cm-content').textContent.includes('images/my%20cat%20%281%29.jpg'));
  await p.click('.save'); await p.waitForTimeout(200);
  await back(p); await p.waitForSelector('#doc h1'); await p.waitForTimeout(200); await back(p); await p.waitForSelector('.folder .file');
  await p.getByRole('button', { name: 'Options for Shopping list.md' }).click();
  await p.locator('.sheet .row', { hasText: 'Add to favourites' }).click();
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Options for Shopping list.md' }).click();
  await p.locator('.sheet .row', { hasText: 'Rename' }).click();
  await p.fill('.sheet:last-child input.field', 'Food'); await p.keyboard.press('Enter');
  await p.waitForSelector('text=Food.md');
  await p.getByRole('tab', { name: 'Favourites' }).click();
  assert.match(await p.textContent('.files'), /Food\.md/);
  await p.getByRole('tab', { name: 'Folders' }).click();
  await p.getByRole('button', { name: 'Sort files' }).click();
  await p.locator('.sheet .row', { hasText: 'Newest' }).click();
  await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Options for Food.md' }).click();
  await p.locator('.sheet .row', { hasText: 'Delete' }).click();
  assert.equal(await p.evaluate(() => __log.some((l) => l[0] === 'delete')), false, 'asks first');
  await p.getByRole('button', { name: 'Delete it' }).click();
  await p.waitForFunction(() => __log.some((l) => l[0] === 'delete'));
  await p.waitForTimeout(300);
  assert.equal(await p.locator('.file', { hasText: 'Food' }).count(), 0);
  assert.deepEqual(p.errors, []);
});

test('saves while typing when asked to, and pauses on a clash', async () => {
  const p = await start(() => localStorage.setItem('fake', JSON.stringify({ library: JSON.stringify({ settings: { autosave: true } }) })));
  await openDoc(p, 'tree/setup');
  await p.click('[data-mode="edit"][role="tab"]');
  await p.waitForSelector('.cm-content[contenteditable="true"]');
  await p.keyboard.type('Auto ');
  await p.waitForFunction(() => __files['tree/setup'].text.includes('Auto'), null, { timeout: 5000 });
  await p.evaluate(() => { __files['tree/setup'].text += 'theirs\n'; });
  await p.keyboard.type('More ');
  await p.waitForSelector('#toast.on');
  await p.waitForTimeout(1800);
  assert.equal(await p.evaluate(() => __files['tree/setup'].text.includes('More')), false);
  await p.click('[data-mode="read"][role="tab"]');
  await p.getByRole('button', { name: 'Keep mine' }).click();
  await p.waitForFunction(() => __files['tree/setup'].text.includes('More'), null, { timeout: 6000 });
});

test('backup and restore', async () => {
  const p = await start();
  await openDoc(p);
  await pickText(p, 'fox naps'); await p.waitForSelector('#selbar.on'); await p.locator('#selbar .c-gold').click();
  await p.waitForSelector('mark.note');
  await p.getByRole('button', { name: 'More' }).click(); await p.locator('.sheet .row', { hasText: 'Add to favourites' }).click();
  await back(p); await p.waitForSelector('#library:not([hidden])'); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Settings' }).click(); await shot(p, '25-settings');
  await p.locator('.sheet .row', { hasText: 'Back up' }).click();
  await p.waitForFunction(() => window.__saved?.length);
  const text = await p.evaluate(() => new TextDecoder().decode(Uint8Array.from(atob(__saved[0].data.join('')), (c) => c.charCodeAt(0))));
  const q = await start();
  await q.evaluate((t) => { __files.bak = { name: 'b.json', text: t }; __files.bad = { name: 'x.json', text: '{"a":1}' }; __pick = 'bad'; }, text);
  const restore = async () => { await q.getByRole('button', { name: 'Settings' }).click(); await q.locator('.sheet .row', { hasText: 'Restore a backup' }).click(); };
  await restore(); await q.waitForSelector('#toast.on'); assert.match(await q.textContent('#toast'), /isn’t an Ogma backup/);
  await q.evaluate(() => { __pick = 'bak'; });
  await q.waitForTimeout(300); await restore();
  await q.getByRole('button', { name: 'Restore', exact: true }).click();
  await q.waitForSelector('.resume');
  await q.getByRole('tab', { name: 'Favourites' }).click();
  assert.match(await q.textContent('.files'), /Welcome to Ogma/);
  await q.locator('.files .file').click();
  await q.waitForSelector('mark.note.c-gold');
  assert.deepEqual(q.errors, []);
});

test('drag handle, and separate day and night themes', async () => {
  const p = await start();
  await openDoc(p);
  await p.mouse.move(200, 500); await p.mouse.wheel(0, 400); await p.waitForSelector('.sliding');
  await p.waitForTimeout(250);
  const b = await p.locator('#thumb').boundingBox();
  assert.ok(await p.evaluate(() => __grab?.length === 4));
  await p.mouse.move(b.x + 38, b.y + 28); await p.mouse.down(); await p.mouse.move(b.x + 38, 560, { steps: 6 });
  await shot(p, '26-drag');
  const at = await p.evaluate(() => scrollY / (document.documentElement.scrollHeight - innerHeight));
  assert.ok(at > 0.5 && at < 0.8, `${at}`);
  assert.match(await p.textContent('.bubble'), /%/);
  await p.mouse.up();
  await p.evaluate(() => { document.querySelector('#reader').classList.remove('no-bars'); }); await p.waitForTimeout(300);
  await p.getByRole('button', { name: 'Look' }).click();
  await shot(p, '27-look');
  await p.getByRole('radiogroup', { name: 'When your phone is dark' }).getByRole('radio', { name: 'Poseidon' }).click();
  await p.getByRole('radiogroup', { name: 'When your phone is light' }).getByRole('radio', { name: 'Persephone' }).click();
  const theme = () => p.evaluate(() => document.documentElement.dataset.theme);
  assert.equal(await theme(), 'poseidon');
  await p.evaluate(() => Ogma.event('dark', { on: false }));
  assert.equal(await theme(), 'persephone');
  await p.evaluate(() => Ogma.event('dark', { on: true }));
  // Picking a light theme on a dark phone explains itself and can be used straight away.
  await p.getByRole('radio', { name: 'Iris' }).click();
  assert.equal(await theme(), 'poseidon');
  await p.getByRole('button', { name: 'Use it now' }).click();
  assert.equal(await theme(), 'iris');
  assert.equal(await p.getByRole('switch', { name: /Match/ }).getAttribute('aria-checked'), 'false');
});

test('reopens the last file when asked to', async () => {
  const p = await start(() => { if (!localStorage.getItem('fake')) localStorage.setItem('fake', JSON.stringify({ library: JSON.stringify({ settings: { reopen: true } }) })); });
  await openDoc(p, 'tree/setup'); await p.waitForTimeout(600);
  await p.reload(); await p.waitForSelector('#reader:not([hidden]) #doc h1');
  assert.equal(await p.textContent('.title b'), 'Setup guide.md');
});

test('nothing spills off the side', async () => {
  const p = await start();
  await openDoc(p);
  const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  assert.ok(wide <= 0, `${wide}px too wide`);
});

test('large files stay usable', async () => {
  const p = await start(() => { addEventListener('DOMContentLoaded', () => { __files.big = { name: 'big.md', text: Array.from({ length: 3000 }, (_, i) => `## Part ${i}\n\nSome words in **part** ${i} with a [link](#part-1) and \`code\`.\n`).join('\n') }; }); });
  const t = Date.now();
  await p.evaluate(() => Ogma.event('launch', { uri: 'big' }));
  await p.waitForSelector('#doc h2');
  await p.waitForTimeout(50);
  assert.ok(Date.now() - t < 6000, `${Date.now() - t}ms`);
});
