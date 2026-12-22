// Stands in for the Android side so the interface can be tested in Chrome.
(() => {
  const F = window.__files = {
    'tree/readme': { name: 'Welcome to Ogma.md', rel: 'Welcome to Ogma.md', tree: 'T1' },
    'tree/setup': { name: 'Setup guide.md', rel: 'docs/Setup guide.md', tree: 'T1', text: '# Setup guide\n\nBack to [[Welcome to Ogma]].\n\n## Install steps\n\n1. Download it\n2. Run it\n\n## Options\n\nThe **stem** shows headings.\n' },
    'tree/log': { name: 'changelog.md', rel: 'changelog.md', tree: 'T1', text: '# Changes\n\n- stem added\n' },
    'lone': { name: 'from-mail.md', text: '# From mail\n\n- [ ] read only box\n\n![x](pic.png)\n', readOnly: true, temp: true },
    'other': { name: 'Setup old.md', text: '# Setup guide\n\nBack to the start.\n\n## Install steps\n\n1. Download it\n2. Run it twice\n' },
  };
  const store = window.__store = JSON.parse(localStorage.getItem('fake') || '{}');
  const keep = () => localStorage.setItem('fake', JSON.stringify(store));
  const hash = (s) => { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return String(h); };
  const log = window.__log = [];
  const err = (code, message = code) => { throw { code, message }; };
  const blobs = {};
  window.__pick = null; window.__clip = '# Pasted reply\n\nSome **bold** text and $x^2$.\n'; window.__dark = true;
  const tell = () => setTimeout(() => Ogma.event('speak', { type: 'at', session: __say.session, block: __say.block, playing: __say.playing }), 5);
  const api = {
    'app.info': () => ({ version: '1.0.0', dark: window.__dark, insets: { top: 32, bottom: 20, left: 0, right: 0 }, launch: window.__launch || null }),
    'app.ready': () => {}, 'store.get': ({ key }) => store[key] ?? null, 'store.put': ({ key, value }) => { store[key] = value; keep(); }, 'store.del': ({ key }) => { delete store[key]; keep(); },
    'doc.pick': () => window.__pick,
    'doc.read': async ({ uri }) => {
      if (uri === 'zipfile') return { isZip: true, name: 'notes.zip', uri };
      if (uri.startsWith('zip|')) return { uri, name: uri.split('/').pop().split('|').pop(), text: '# Inside a zip\n\n[next](two.md)\n', writable: false, persisted: true, hash: '1', size: 10 };
      const f = F[uri]; if (!f) err('missing');
      if (f.gone) err('denied');
      f.text ??= await (await fetch('/sample.md')).text(); f.mtime ??= Date.now() - 5e6;
      return { uri, name: f.name, text: f.text, mtime: f.mtime, size: f.text.length, hash: hash(f.text), charset: 'UTF-8', writable: !f.readOnly, persisted: !f.temp, tree: f.tree, rel: f.rel };
    },
    'doc.stat': ({ uri }) => ({ mtime: F[uri].mtime, size: F[uri].text.length }),
    'doc.write': ({ uri, text, hash: was, force }) => { const f = F[uri]; if (!force && hash(f.text) !== was) return { conflict: true }; f.text = text; f.mtime = Date.now(); log.push(['write', uri]); return { hash: hash(text), mtime: f.mtime, size: text.length, charset: 'UTF-8' }; },
    'doc.create': ({ name, text }) => { const uri = 'made/' + name; F[uri] = { name, text, mtime: Date.now() }; log.push(['create', name]); return { uri, name, hash: hash(text), mtime: F[uri].mtime, size: text.length, charset: 'UTF-8', writable: true, persisted: true }; },
    'tree.pick': () => ({ tree: 'T1', name: 'Notes' }), 'tree.list': () => Object.entries(F).filter(([, f]) => f.tree === 'T1').map(([uri, f]) => ({ uri, name: f.name, rel: f.rel, mtime: f.mtime || Date.now() - 9e7, size: 10 })),
    'tree.search': ({ id, query }) => { setTimeout(() => { for (const [uri, f] of Object.entries(F)) { if (f.tree !== 'T1' || !f.text) continue; const lines = f.text.split('\n').map((text, line) => ({ text, line })).filter((l) => l.text.toLowerCase().includes(query.toLowerCase())).slice(0, 5); if (lines.length) Ogma.event('hit', { id, uri, rel: f.rel, lines }); } Ogma.event('hits-done', { id }); }, 30); }, 'tree.cancel': () => {}, 'tree.release': () => {},
    'zip.list': () => [{ entry: 'a/one.md', name: 'one.md', text: true }, { entry: 'a/two.md', name: 'two.md', text: true }, { entry: 'pic.png', name: 'pic.png', text: false }],
    'net.allow': ({ on }) => { log.push(['net', on]); }, 'link.open': ({ url }) => { log.push(['link', url]); }, 'clip.get': () => window.__clip, 'clip.set': ({ text }) => { window.__clip = text; },
    'ui.bars': () => {}, 'ui.awake': () => {}, 'widget.refresh': () => {}, print: () => { log.push(['print']); },
    'ui.grab': ({ box }) => { window.__grab = box; },
    'store.personal': () => Object.fromEntries(Object.entries(store).filter(([k]) => /^(notes|draft)-/.test(k))),
    'tree.create': ({ tree, dir, name, text }) => { const uri = 'tree/' + dir + name; F[uri] = { name, rel: dir + name, tree, text, mtime: Date.now() }; return api['doc.read']({ uri }); },
    'tree.rename': ({ uri, name }) => { const f = F[uri]; delete F[uri]; const to = uri + '~' + name; F[to] = { ...f, name, rel: f.rel.slice(0, f.rel.lastIndexOf('/') + 1) + name }; return api['doc.read']({ uri: to }); },
    'tree.delete': ({ uri }) => { delete F[uri]; log.push(['delete', uri]); },
    'tree.picture': ({ dir }) => { log.push(['picture', dir]); return 'images/my cat (1).jpg'; },
    'tts.start': (a) => { log.push(['speak', a]); window.__say = { ...a, playing: true, block: a.at }; tell(); }, 'tts.stop': () => {}, 'tts.tune': (a) => { log.push(['tune', a]); }, 'tts.hush': () => {},
    'tts.pause': () => { __say.playing = false; tell(); }, 'tts.resume': () => { __say.playing = true; tell(); }, 'tts.move': ({ by }) => { __say.block += by; tell(); },
    'tts.preview': (a) => { log.push(['preview', a]); },
    'tts.voices': () => ({ lang: 'en-GB', usualOnline: false, voices: [{ id: 'gb-a', lang: 'en-GB', label: 'English (United Kingdom)' }, { id: 'gb-b', lang: 'en-GB', label: 'English (United Kingdom)' }, { id: 'gb-net', lang: 'en-GB', label: 'English (United Kingdom)', online: true }, { id: 'fr-a', lang: 'fr-FR', label: 'French (France)' }] }),
    'blob.open': () => { const id = 'b' + Object.keys(blobs).length; blobs[id] = []; return id; }, 'blob.add': ({ id, data }) => { blobs[id].push(data); }, 'blob.save': ({ id, name }) => { (window.__saved ||= []).push({ name, data: blobs[id] }); return true; }, 'blob.share': ({ id, name }) => { (window.__saved ||= []).push({ name, data: blobs[id], shared: true }); return true; },
  };
  window.OgmaNative = { call(id, method, args) { Promise.resolve().then(() => { if (!api[method]) err('nomethod', 'No method ' + method); return api[method](JSON.parse(args)); }).then((v) => Ogma.reply(id, true, v ?? null), (e) => { if (!e.code) console.error(e); Ogma.reply(id, false, { code: e.code, message: e.message }); }); } };
})();
