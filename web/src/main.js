import { call, on, sendFile } from './native.js';
import { h, icon, mark, button, toast, sheet, closeTopSheet, row, ask, prompt, ago } from './dom.js';
import { lib, load, save, saveNow, getData, putData, touch, forget, isFav, toggleFav } from './store.js';
import { show, finishDiagrams, headingFor, lineAtTop, blockAt } from './reader.js';
import { toggleTask, stats } from './markdown.js';
import { describe, paint, toMarkdown } from './annotate.js';
import { finder } from './find.js';
import { splitHash, findLink, findWiki } from './paths.js';
import { lookSheet, settingsSheet, applyLook } from './settings.js';
import { speaker } from './speak.js';
import { voiceSheet } from './voice.js';
import { makeBackup, readBackup, restoreBackup } from './backup.js';

const S = lib.settings;
const app = document.querySelector('#app');
const state = { screen: 'library', tab: 'recents', doc: null, mode: 'read', notes: [], toc: [], back: [], files: {}, busy: 0 };
let info = {};
let editor = null;

/* ---------- layout ---------- */

const root = h('article', { id: 'doc', class: 'page' });
const find = finder(root);
const talk = speaker(root, () => ({ rate: S.rate, pitch: S.pitch, voice: S.voice }), (r) => { S.rate = r; save(); }, () => voices());

const titleEl = h('div', { class: 'title' });
const saveBtn = h('button', { class: 'save', type: 'button', onclick: () => saveDoc() }, 'Save');
const tabStrip = h('div', { class: 'strip', role: 'tablist', 'aria-label': 'Open files' });
const readerBar = h('header', { class: 'bar top' }, button('Back', 'back', () => leave()), titleEl, saveBtn,
  button('Search in file', 'search', () => openFind()), button('More', 'more', () => moreSheet()), tabStrip);
const findInput = h('input', { type: 'search', placeholder: 'Find in this file', 'aria-label': 'Find in this file', enterkeyhint: 'search' });
const findCount = h('span', { class: 'count', 'aria-live': 'polite' });
const findBar = h('div', { class: 'bar top find' }, button('Close search', 'close', () => closeFind()), findInput, findCount,
  button('Previous match', 'up', () => count(find.step(-1))), button('Next match', 'down', () => count(find.step(1))));
const modes = ['read', 'raw', 'edit'].map((m) => h('button', { type: 'button', role: 'tab', dataset: { mode: m }, onclick: () => setMode(m) }, { read: 'Read', raw: 'Raw', edit: 'Edit' }[m]));
const dock = h('nav', { class: 'bar dock' },
  button('Contents', 'list', () => contentsSheet()), button('Look', 'type', () => lookSheet(onLook)),
  h('div', { class: 'modes', role: 'tablist', 'aria-label': 'View' }, modes),
  button('Highlights and notes', 'marker', () => notesSheet()), button('Read aloud', 'listen', () => talk.toggle(state.doc.name)));
const banner = h('div', { id: 'banner' });
const meta = h('p', { class: 'doc-meta' });
const stem = h('div', { id: 'stem', 'aria-hidden': 'true' });
const bubble = h('span', { class: 'bubble' });
const thumb = h('div', { id: 'thumb' }, bubble);
const rail = h('div', { id: 'rail', 'aria-hidden': 'true' }, thumb);
const editPane = h('div', { id: 'editor' });
const tools = h('div', { class: 'bar edit-tools' });
const selBar = h('div', { id: 'selbar', role: 'toolbar', 'aria-label': 'Highlight' });
const readerEl = h('main', { id: 'reader', hidden: true }, readerBar, findBar, banner, meta, root, stem, rail, editPane, tools, talk.bar, selBar, dock);
const libraryEl = h('main', { id: 'library' });
app.append(libraryEl, readerEl);

/* ---------- opening ---------- */

const friendly = (e) => ({
  denied: 'Ogma no longer has access to this file. Open it again from your files.',
  missing: 'That file has been moved or deleted.',
  big: 'That file is too big to open (over 20 MB).',
  binary: 'That doesn’t look like a text file.',
}[e?.code] || e?.message || 'Something went wrong.');
const fail = (e) => toast(friendly(e));
const guard = (fn) => async (...a) => { try { return await fn(...a); } catch (e) { fail(e); return null; } };

const isNew = (uri) => uri.startsWith('new|');
const isZip = (name) => /\.zip$/i.test(name || '');
export const dirty = (d = state.doc) => !!d && d.text !== d.saved;

const openUri = guard(async (uri, { line, hash, from, same } = {}) => {
  // Something already open in another tab is shown there, not opened twice.
  if (from && S.tabs && tabOf(uri) && tabOf(uri) !== tab) from = null;
  const stay = !!from || !!same;
  if (state.doc && S.tabs && !stay) {
    if (state.doc.uri === uri && state.screen === 'reader') { if (hash) jumpTo(hash, false); else if (line != null) { await reading(); scrollToLine(line, true); } return; }
    await park();
  } else if (state.doc && !(await settle())) return;
  const held = S.tabs && !stay ? tabOf(uri) : null;
  let doc;
  if (held?.doc) doc = held.doc;
  else if (isNew(uri)) {
    const d = await getData('draft', uri);
    if (!d) { forget(uri); drawLibrary(); return toast('That note is no longer here.'); }
    doc = { uri, name: d.name, text: d.text, saved: '', writable: true, isNew: true };
  } else {
    try {
      doc = await call('doc.read', { uri });
    } catch (e) {
      const snap = await getData('snap', uri);
      if (!snap) {
        if (e.code === 'missing' || e.code === 'denied') {
          const rec = lib.recents.find((r) => r.uri === uri);
          if (rec) toast(friendly(e), { label: 'Remove', run: () => { forget(uri); drawLibrary(); } });
          else fail(e);
          return;
        }
        throw e;
      }
      doc = { uri, name: snap.name, text: snap.text, writable: false, isCopy: true };
    }
    if (doc.isZip) return zipSheet(uri, doc.name);
    if (doc.uri !== uri) { await renamed(uri, doc.uri); uri = doc.uri; }
    doc.saved = doc.text;
    if (!doc.persisted && !doc.isCopy && doc.text.length < 2e6) putData('snap', uri, { name: doc.name, text: doc.text });
    const draft = await getData('draft', uri);
    if (draft && draft.text !== doc.text) {
      const pick = await ask('Unsaved changes found', `You changed “${doc.name}” ${ago(draft.at)} and didn’t save.`, [['Bring them back', 'yes', 'main'], ['Discard them', 'no']]);
      if (pick === 'yes') doc.text = draft.text;
      else if (pick === 'no') putData('draft', uri, null);
      else return;
    }
  }
  if (from) state.back.push(from); else if (!same) state.back = held?.back || [];
  claimTab(doc, stay);
  await enter(doc, { line, hash });
  if (held?.mode && held.mode !== 'read' && line == null && !hash) await setMode(held.mode, held.line);
});

/* ---------- tabs ---------- */

const tabs = [];   // { uri, name, doc, mode, line, back }. doc is only kept while it has unsaved changes.
let tab = null;    // the one on screen
const tabOf = (uri) => tabs.find((t) => t.uri === uri);
const keepTabs = () => { lib.tabs = tabs.map(({ uri, name }) => ({ uri, name })); save(); };

function claimTab(doc, stay) {
  if (!S.tabs) return;
  const open = tabOf(doc.uri);
  if (open) tab = open;
  else if (stay && tab && tabs.includes(tab)) Object.assign(tab, { uri: doc.uri, name: doc.name });
  else {
    tab = { uri: doc.uri, name: doc.name };
    tabs.push(tab);
    if (tabs.length > 20) { const old = tabs.find((t) => t !== tab && !t.doc); if (old) tabs.splice(tabs.indexOf(old), 1); }
  }
  Object.assign(tab, { name: doc.name, doc: null });
  keepTabs();
}
function dropTab(uri) {
  const t = tabOf(uri);
  if (!t) return;
  tabs.splice(tabs.indexOf(t), 1);
  if (tab === t) tab = null;
  keepTabs();
  drawTabs();
}
// Puts the current file to one side, just as it is.
async function park() {
  const d = state.doc;
  if (!d) return;
  rememberPlace();
  talk.stop();
  if (d.isNew && !d.text.trim()) { await putData('draft', d.uri, null); forget(d.uri); dropTab(d.uri); return; }
  await keepDraft();
  if (!tab) return;
  Object.assign(tab, { name: d.name, doc: dirty(d) && !d.isNew ? d : null, mode: state.mode, line: editor?.topLine(), back: state.back });
}
function drawTabs() {
  const many = S.tabs && tabs.length > 1;
  readerEl.classList.toggle('tabbed', many);
  if (!many) return tabStrip.replaceChildren();
  tabStrip.replaceChildren(...tabs.map((t) => h('div', { class: `tab${t === tab ? ' on' : ''}` },
    h('button', { type: 'button', role: 'tab', 'aria-selected': t === tab, onclick: () => t !== tab && openUri(t.uri) }, (t.doc || (t === tab && dirty() && !state.doc.isNew)) && h('i', { class: 'dot', title: 'Unsaved changes' }), t.name.replace(/\.(md|markdown)$/i, '')),
    t === tab && button(`Close ${t.name}`, 'close', () => closeTab(t), 'quiet'))));
  tabStrip.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
}
const closeTab = guard(async (t) => {
  if (t !== tab && t.doc) await openUri(t.uri);
  if (t === tab && state.doc) {
    if (!(await settle())) return;
    const i = tabs.indexOf(t);
    state.doc = null;
    state.back = [];
    dropTab(t.uri);
    const next = tabs[Math.min(i, tabs.length - 1)];
    if (next) return openUri(next.uri);
    return toLibrary();
  }
  dropTab(t.uri);
});
async function closeAll() {
  for (const t of [...tabs]) if (!t.doc) tabs.splice(tabs.indexOf(t), 1);
  tab = null;
  keepTabs();
  drawLibrary();
  if (tabs.length) toast(`${tabs.length} tab${tabs.length > 1 ? 's have' : ' has'} unsaved changes, so ${tabs.length > 1 ? 'they were' : 'it was'} left open.`);
}

// A file opened on its own can later turn out to be in an added folder, which
// gives it a new address. Its place, notes and drafts move with it.
async function renamed(from, to) {
  const old = lib.recents.find((r) => r.uri === from);
  if (old && !lib.recents.some((r) => r.uri === to)) old.uri = to;
  else lib.recents = lib.recents.filter((r) => r.uri !== from);
  for (const f of lib.favs) if (f.uri === from) f.uri = to;
  const open = tabOf(from);
  if (open) { if (tabOf(to)) dropTab(from); else { open.uri = to; keepTabs(); } }
  lib.allowed = lib.allowed.map((u) => (u === from ? to : u));
  for (const kind of ['notes', 'draft']) {
    const data = await getData(kind, from);
    if (data && !(await getData(kind, to))) await putData(kind, to, data);
    if (data) await putData(kind, from, null);
  }
  save();
}

async function enter(doc, { line, hash } = {}) {
  closeEditor();
  talk.stop();
  if (doc.uri.startsWith('zip|')) doc.zip = doc.uri.split('|')[1];
  doc.where ||= whereOf(doc);
  state.doc = doc;
  state.once = false;
  state.changed = null;
  state.notes = (await getData('notes', doc.uri)) || [];
  const rec = lib.recents.find((r) => r.uri === doc.uri);
  const place = rec?.place;
  touch(doc, { words: stats(doc.text).words });
  state.screen = 'reader';
  libraryEl.hidden = true;
  readerEl.hidden = false;
  closeFind();
  bars(true);
  setModeUi('read');
  drawTabs();
  await redraw();
  if (hash) jumpTo(hash, false);
  else if (line != null) scrollToLine(line, true);
  else if (place) scrollToLine(place.line, false, place.off);
  else window.scrollTo(0, 0);
  progress();
  if (doc.isNew && !doc.text) setMode('edit');
}

const whereOf = (d) => {
  if (d.uri.startsWith('zip|')) return 'inside a ZIP';
  if (d.isNew) return 'Not saved to a file yet';
  const f = lib.folders.find((x) => x.tree === d.tree);
  return f ? [f.name, d.rel?.includes('/') ? d.rel.slice(0, d.rel.lastIndexOf('/')) : ''].filter(Boolean).join('/') : '';
};

const webAllowed = () => S.webImages === 'always' || state.once || lib.allowed.includes(state.doc?.uri);

async function redraw(keep) {
  const doc = state.doc;
  const spot = keep ? lineAtTop(root, topEdge()) : null;
  await call('net.allow', { on: webAllowed() });
  const out = await show(root, doc, { repair: S.repair, notes: state.notes, webImages: webAllowed() });
  if (!out || state.doc !== doc) return;
  state.toc = out.toc;
  state.fixes = out.fixes;
  state.missing = out.missing;
  titleEl.replaceChildren(h('b', {}, doc.name), h('small', {}, doc.isCopy ? 'Saved copy, read only' : doc.where || ''));
  const s = stats(doc.text);
  state.stats = s;
  meta.textContent = s.words ? `${s.words.toLocaleString()} words · ${s.minutes} min read` : '';
  drawBanner(out.web);
  syncDirty();
  talk.rebind();
  drawStem();
  if (spot) scrollToLine(spot.line, false, spot.off);
}

function drawBanner(web) {
  const items = [];
  if (web) items.push(h('div', { class: 'notice' }, icon('image'), h('p', {}, `${web} web picture${web > 1 ? 's' : ''} not loaded. Loading shows your IP address to the site hosting ${web > 1 ? 'them' : 'it'}.`),
    h('div', {}, [['Load once', () => { state.once = true; }], ['Always for this file', () => { lib.allowed = [state.doc.uri, ...lib.allowed].slice(0, 300); save(); }], ['Always', () => { S.webImages = 'always'; save(); }]]
      .map(([label, fn]) => h('button', { class: 'chip', type: 'button', onclick: () => { fn(); redraw(true); } }, label)))));
  if (state.fixes?.length) items.push(h('button', { class: 'notice slim', type: 'button', onclick: fixesSheet }, icon('info'), h('p', {}, `Ogma tidied ${state.fixes.length} formatting mistake${state.fixes.length > 1 ? 's' : ''} for display. The file is unchanged.`)));
  if (state.changed) items.push(h('div', { class: 'notice hot' }, icon('info'), h('p', {}, 'Another app changed this file, and you have unsaved changes.'),
    h('div', {}, h('button', { class: 'chip', type: 'button', onclick: async () => { const n = state.changed; if (await ask('Load the new version?', 'Your unsaved changes will be lost.', [['Load it', true, 'danger'], ['Keep mine', null]])) { state.changed = null; adopt(n); } } }, 'Load theirs'),
      h('button', { class: 'chip', type: 'button', onclick: () => compareSheet(state.changed.text, state.doc.text, 'Their version', 'Your version') }, 'Compare'),
      h('button', { class: 'chip', type: 'button', onclick: () => { Object.assign(state.doc, { hash: state.changed.hash }); state.changed = null; drawBanner(web); if (canAuto() && dirty()) saveDoc({ quiet: true }); } }, 'Keep mine'))));
  banner.replaceChildren(...items);
}

const FIX = { heading: 'Heading was missing a space after #', 'table-gap': 'Table needed a blank line above it', 'table-header': 'Table was missing the line under its headings', 'table-columns': 'Table heading line had the wrong number of columns', 'code-fence': 'Code block was never closed' };
function fixesSheet() {
  sheet('Tidied for display', (close) => [h('p', { class: 'ask' }, 'Your file hasn’t been changed. Tap one to see it in the raw text.'),
    state.fixes.map((f) => row(FIX[f.what], 'edit', () => { close(); setMode('raw', f.line); }, `Line ${f.line + 1}`)),
    h('button', { class: 'btn', type: 'button', onclick: () => { close(); S.repair = false; save(); redraw(true); toast('Turned off. You can turn it back on in Settings.'); } }, 'Turn this off')]);
}

/* ---------- position, bars and the ogham stem ---------- */

const topEdge = () => readerBar.getBoundingClientRect().height + 8;
const maxScroll = () => Math.max(0, document.documentElement.scrollHeight - innerHeight);

function scrollToLine(line, flash, off = 0) {
  const el = blockAt(root, line);
  if (!el) return window.scrollTo(0, 0);
  el.closest('details:not([open])')?.setAttribute('open', '');
  const r = el.getBoundingClientRect();
  window.scrollTo({ top: scrollY + r.top + r.height * off - topEdge(), behavior: 'instant' });
  if (flash) blink(el);
}
function blink(el) { el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash'); setTimeout(() => el.classList.remove('flash'), 1600); }
function jumpTo(id, smooth = true) {
  const el = headingFor(root, id);
  if (!el) { toast('That section isn’t in this file.'); return false; }
  el.closest('details:not([open])')?.setAttribute('open', '');
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({ top: scrollY + el.getBoundingClientRect().top - topEdge() - 8, behavior: smooth && !calm ? 'smooth' : 'instant' });
  blink(el);
  return true;
}

function drawStem() {
  const total = document.documentElement.scrollHeight;
  state.marks = [];
  const strokes = state.toc.length > 1 && state.toc.length < 160 ? state.toc.map((t) => {
    const el = root.querySelector(`#${CSS.escape(t.id)}`);
    if (el) state.marks.push({ y: scrollY + el.getBoundingClientRect().top, text: t.text });
    return el ? h('i', { class: `l${Math.min(t.level, 4)}`, style: { top: `${((scrollY + el.getBoundingClientRect().top) / total) * 100}%` } }) : null;
  }) : [];
  stem.replaceChildren(h('div', { class: 'dim' }, strokes), h('div', { class: 'lit' }, strokes.map((s) => s?.cloneNode())));
  progress();
}
let lastY = 0, posTimer;
function progress() {
  const max = maxScroll();
  const p = max ? Math.min(1, scrollY / max) : 1;
  stem.style.setProperty('--p', p);
  rail.style.setProperty('--p', p);
  if (state.screen !== 'reader' || state.mode !== 'read' || !state.stats) return;
  const left = Math.ceil(state.stats.words * (1 - p) / 230);
  const small = titleEl.querySelector('small');
  if (small && state.stats.words > 230) small.textContent = p > 0.02 ? `${Math.round(p * 100)}%${p < 0.98 ? ` · ${left} min left` : ' · finished'}` : (state.doc.isCopy ? 'Saved copy, read only' : state.doc.where || `${state.stats.minutes} min read`);
}
const bars = (yes) => readerEl.classList.toggle('no-bars', !yes);
addEventListener('scroll', () => {
  if (state.screen !== 'reader' || state.mode !== 'read') return;
  const y = scrollY, d = y - lastY;
  if (Math.abs(d) > 6) {
    if (dragging) { /* leave the bars alone while dragging */ }
    else if (S.hideBars && !readerEl.classList.contains('finding') && !talk.active()) bars(d < 0 || y < 80 || y > maxScroll() - 40);
    else bars(true);
    lastY = y;
  }
  progress();
  showThumb();
  clearTimeout(posTimer);
  posTimer = setTimeout(rememberPlace, 350);
}, { passive: true });
function rememberPlace() {
  if (!state.doc || state.mode !== 'read' || state.screen !== 'reader') return;
  const rec = lib.recents.find((r) => r.uri === state.doc.uri);
  if (!rec) return;
  rec.place = scrollY > 40 ? lineAtTop(root, topEdge()) : null;
  rec.p = maxScroll() ? Math.min(1, scrollY / maxScroll()) : 1;
  save();
}
// A handle for dragging through long files. It shows while scrolling.
let dragging = null, thumbTimer, grabTimer;
const grabBox = () => { const r = thumb.getBoundingClientRect(); call('ui.grab', { box: [r.left, r.top, innerWidth, r.bottom] }); };
function showThumb() {
  if (maxScroll() < innerHeight * 2) return;
  readerEl.classList.add('sliding');
  if (!dragging) { clearTimeout(grabTimer); grabTimer = setTimeout(grabBox, 120); }
  clearTimeout(thumbTimer);
  thumbTimer = setTimeout(hideThumb, 1600);
}
function hideThumb() { if (dragging) return; clearTimeout(grabTimer); readerEl.classList.remove('sliding'); call('ui.grab', {}); }
thumb.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  thumb.setPointerCapture(e.pointerId);
  dragging = { off: e.clientY - thumb.getBoundingClientRect().top };
  readerEl.classList.add('dragging');
  drag(e);
});
function drag(e) {
  const r = rail.getBoundingClientRect();
  const p = Math.min(1, Math.max(0, (e.clientY - dragging.off - r.top) / (r.height - thumb.offsetHeight)));
  window.scrollTo({ top: p * maxScroll(), behavior: 'instant' });
  const y = scrollY + topEdge() + 12;
  let now = null;
  for (const m of state.marks || []) { if (m.y > y) break; now = m; }
  bubble.textContent = [now?.text, `${Math.round(p * 100)}%`].filter(Boolean).join(' · ');
}
thumb.addEventListener('pointermove', (e) => dragging && drag(e));
for (const ev of ['pointerup', 'pointercancel']) thumb.addEventListener(ev, () => { dragging = null; readerEl.classList.remove('dragging'); showThumb(); });
let sizeTimer;
new ResizeObserver(() => { clearTimeout(sizeTimer); sizeTimer = setTimeout(() => state.screen === 'reader' && state.mode === 'read' && drawStem(), 200); }).observe(root);

/* ---------- Read, Raw, Edit ---------- */

function setModeUi(m) {
  state.mode = m;
  readerEl.dataset.mode = m;
  modes.forEach((b) => b.setAttribute('aria-selected', b.dataset.mode === m));
}
let modeRun = 0;
async function setMode(m, line) {
  if (m === state.mode && line == null) return;
  const me = ++modeRun;
  const at = line ?? (state.mode === 'read' ? lineAtTop(root, topEdge())?.line ?? 0 : editor?.topLine() ?? 0);
  closeFind();
  talk.stop();
  if (m === 'read') {
    closeEditor();
    setModeUi('read');
    await redraw();
    scrollToLine(at);
    bars(true);
    return;
  }
  rememberPlace();
  const { createEditor } = await import('./editor.js');
  if (me !== modeRun || state.screen !== 'reader') return;
  const ro = m === 'raw';
  if (editor) editor.setReadOnly(ro);
  else editor = createEditor(editPane, { text: state.doc.text, readOnly: ro, onchange: onEdit });
  setModeUi(m);
  bars(true);
  drawTools();
  requestAnimationFrame(() => { editor?.goLine(at); if (!ro) editor?.focus(); });
}
function closeEditor() { editor?.destroy(); editor = null; }

let draftTimer;
function onEdit(changed) {
  if (!changed || !editor) return updateTools();
  state.doc.text = editor.text();
  syncDirty();
  updateTools();
  clearTimeout(draftTimer);
  draftTimer = setTimeout(keepDraft, 700);
  clearTimeout(autoTimer);
  if (canAuto()) autoTimer = setTimeout(() => { if (canAuto() && dirty()) saveDoc({ quiet: true, auto: true }); }, 1500);
}
let autoTimer;
const canAuto = () => S.autosave && !!state.doc && state.doc.writable && !state.doc.isNew && !state.changed;
async function keepDraft() {
  clearTimeout(draftTimer);
  const d = state.doc;
  if (!d) return;
  if (d.isNew) {
    const first = /^\s*(?:#+\s*)?(\S.*)$/m.exec(d.text)?.[1];
    if (!d.named && first) d.name = `${first.replace(/[\\/:*?"<>|#`*_[\]]/g, '').trim().slice(0, 40) || 'Untitled'}.md`;
    await putData('draft', d.uri, { name: d.name, text: d.text, at: Date.now() });
    const rec = lib.recents.find((r) => r.uri === d.uri);
    if (rec) { rec.name = d.name; save(); }
  } else await putData('draft', d.uri, dirty(d) ? { name: d.name, text: d.text, at: Date.now() } : null);
}
let wasDirty = false;
function syncDirty() {
  const now = dirty() || !!state.doc?.isNew;
  readerEl.classList.toggle('dirty', now);
  readerEl.classList.toggle('auto', canAuto());
  if (now !== wasDirty) { wasDirty = now; drawTabs(); }
}

const TOOLS = [['Undo', 'undo', 'undo'], ['Redo', 'redo', 'redo'], ['Heading', 'H', 'heading'], ['Bold', 'B', 'bold'], ['Italic', 'I', 'italic'], ['Strikethrough', 'S', 'strike'],
  ['Bullet list', 'list', 'bullet'], ['Numbered list', '1.', 'number'], ['Checkbox', 'tick', 'task'], ['Quote', 'quote', 'quote'], ['Link', 'link', 'link'], ['Code', 'code', 'code'], ['Code block', '{ }', 'fence'], ['Table', 'table', 'table'], ['Picture', 'image', 'picture']];
function drawTools() {
  if (tools.childNodes.length) return updateTools();
  for (const [label, ico, fn] of TOOLS) {
    // Keep the keyboard open when a tool is tapped.
    const b = h('button', { type: 'button', class: `icon-btn t-${fn}`, 'aria-label': label, title: label, onpointerdown: (e) => e.preventDefault(), onclick: () => (fn === 'picture' ? addPicture() : editor?.[fn]()) }, /^[a-z]{2,}/.test(ico) ? icon(ico) : h('span', {}, ico));
    tools.append(b);
  }
  updateTools();
}
function updateTools() {
  if (!editor || !tools.childNodes.length) return;
  tools.querySelector('.t-undo').disabled = !editor.canUndo();
  tools.querySelector('.t-redo').disabled = !editor.canRedo();
}

/* ---------- saving ---------- */

let saving = null;
const saveDoc = (opts) => (saving ??= doSave(opts).finally(() => { saving = null; }));
async function doSave({ quiet, force, auto } = {}) {
  const d = state.doc;
  if (!d) return false;
  const text = d.text;
  if (d.isNew || !d.writable) return saveCopy();
  try {
    const r = await call('doc.write', { uri: d.uri, text, charset: d.charset, hash: d.hash, force: !!force });
    if (r.conflict && auto) {
      // Never interrupt typing with a question. The next look at the page explains it.
      state.changed = await call('doc.read', { uri: d.uri });
      drawBanner(0);
      toast('Another app changed this file, so saving is paused. Tap Read to choose which to keep.');
      return false;
    }
    if (r.conflict) {
      const pick = await ask('This file changed on your phone', 'Another app saved a different version since you opened it. Saving now would replace that version.',
        [['Save mine anyway', 'mine', 'danger'], ['Compare them first', 'compare', 'main'], ['Save mine as a copy', 'copy']]);
      if (pick === 'mine') return doSave({ quiet, force: true });
      if (pick === 'copy') return saveCopy();
      if (pick === 'compare') { const now = await call('doc.read', { uri: d.uri }); compareSheet(now.text, text, 'On your phone', 'Your version'); }
      return false;
    }
    Object.assign(d, { hash: r.hash, mtime: r.mtime, size: r.size, charset: r.charset || d.charset, saved: text });
    state.changed = null;
    if (d.text === text) await putData('draft', d.uri, null);
    if (!d.persisted) putData('snap', d.uri, { name: d.name, text });
    syncDirty();
    if (!quiet) toast('Saved');
    return true;
  } catch (e) {
    if (e.code === 'denied') { d.writable = false; toast('Android won’t let Ogma change this file, so save a copy instead.', { label: 'Save copy', run: saveCopy }); } else fail(e);
    keepDraft();
    return false;
  }
}
async function saveCopy() {
  const d = state.doc;
  try {
    let where = 'pick';
    if (d.isNew && lib.folders.length) where = await ask('Save where?', d.name, [...lib.folders.slice(0, 6).map((f) => [f.name, f]), ['Somewhere else', 'pick']]);
    if (!where) return false;
    const made = where === 'pick' ? await call('doc.create', { name: d.name || 'Untitled.md', text: d.text })
      : await call('tree.create', { tree: where.tree, dir: '', name: d.name || 'Untitled.md', text: d.text });
    if (where !== 'pick') delete state.files[where.tree];
    if (!made) return false;
    const old = d.uri;
    if (state.notes.length) { await putData('notes', made.uri, state.notes); }
    if (d.isNew) { await putData('draft', old, null); forget(old); }
    else await putData('draft', old, null);
    Object.assign(d, made, { saved: d.text, isNew: false, isCopy: false, zip: null, where: '' });
    d.where = whereOf(d);
    if (tab && S.tabs) { if (tabOf(d.uri) && tabOf(d.uri) !== tab) dropTab(d.uri); Object.assign(tab, { uri: d.uri, name: d.name }); keepTabs(); drawTabs(); }
    touch(d, { words: stats(d.text).words });
    syncDirty();
    titleEl.querySelector('b').textContent = d.name;
    toast(`Saved as ${d.name}`);
    return true;
  } catch (e) { fail(e); return false; }
}
// Before leaving a file. True means it's fine to go.
async function settle() {
  const d = state.doc;
  if (!d) return true;
  clearTimeout(draftTimer);
  if (d.isNew) {
    if (!d.text.trim()) { await putData('draft', d.uri, null); forget(d.uri); return true; }
    await keepDraft();
    return true;
  }
  if (!dirty(d)) return true;
  await keepDraft();
  const pick = await ask('Save your changes?', `You changed “${d.name}”.`, [['Save', 'save', 'main'], ['Keep for later without saving', 'keep'], ['Discard changes', 'drop', 'danger']]);
  if (pick === 'save') return saveDoc();
  if (pick === 'drop') { d.text = d.saved; await putData('draft', d.uri, null); return true; }
  return pick === 'keep';
}
let leaving = false;
async function leave() {
  if (leaving) return;
  leaving = true;
  try {
    if (state.mode !== 'read' && !state.doc.isNew) { await setMode('read'); return; }
    if (state.mode === 'edit' && state.doc.text.trim()) { await setMode('read'); return; }
    rememberPlace();
    if (state.back.length) { const to = state.back.pop(); const rest = state.back; if (await settle()) { state.doc = null; await openUri(to.uri, { line: to.line, same: true }); state.back = rest; } else state.back.push(to); return; }
    if (S.tabs) await park(); else if (!(await settle())) return;
    toLibrary();
  } finally { leaving = false; }
}
function toLibrary() {
  closeEditor();
  talk.stop();
  state.doc = null;
  state.changed = null;
  state.screen = 'library';
  readerEl.hidden = true;
  libraryEl.hidden = false;
  root.replaceChildren();
  window.scrollTo(0, 0);
  call('ui.grab', {});
  drawLibrary();
}

/* ---------- live reload ---------- */

async function adopt(n) {
  const d = state.doc;
  Object.assign(d, { text: n.text, saved: n.text, hash: n.hash, mtime: n.mtime, size: n.size, charset: n.charset });
  putData('draft', d.uri, null);
  if (state.mode !== 'read') { const at = editor?.topLine() || 0; closeEditor(); const m = state.mode; state.mode = ''; await setMode(m, at); syncDirty(); } else await redraw(true);
  toast('Updated: this file was changed by another app');
}
async function poll() {
  const d = state.doc;
  if (!d || d.isNew || d.isCopy || d.zip || document.hidden || saving || state.changed) return;
  try {
    const s = await call('doc.stat', { uri: d.uri });
    if (!s || (s.mtime === d.mtime && s.size === d.size)) return;
    const n = await call('doc.read', { uri: d.uri });
    if (state.doc !== d || saving) return;
    d.mtime = n.mtime; d.size = n.size;
    if (n.hash === d.hash) return;
    if (dirty(d)) { state.changed = n; drawBanner(0); if (state.mode !== 'read') toast('Another app changed this file', { label: 'Compare', run: () => compareSheet(n.text, d.text, 'Their version', 'Your version') }); } else await adopt(n);
  } catch { /* the file may be mid-save elsewhere; the next check will tell */ }
}
setInterval(poll, 2500);

/* ---------- taps inside the page ---------- */

root.addEventListener('click', async (e) => {
  const box = e.target.closest('input.tick');
  if (box) {
    const next = toggleTask(state.doc.text, +box.dataset.task, box.checked);
    if (next == null) { box.checked = !box.checked; return; }
    const clean = !dirty();
    state.doc.text = next;
    syncDirty();
    if (clean && state.doc.writable && !state.doc.isNew) saveDoc({ quiet: true }); else keepDraft();
    return;
  }
  const a = e.target.closest('a');
  if (a) { e.preventDefault(); follow(a); return; }
  const note = e.target.closest('mark.note');
  if (note && getSelection().isCollapsed) { noteSheet(state.notes.find((n) => n.id === note.dataset.note)); return; }
  if (e.target.tagName === 'IMG') zoom(e.target);
});
root.addEventListener('zoom', (e) => zoom(e.detail));

const filesNear = guard(async () => {
  const d = state.doc;
  if (d.zip) return (await call('zip.list', { uri: d.zip })).map((f) => ({ ...f, rel: f.entry, uri: `zip|${d.zip}|${f.entry}` }));
  if (!d.tree) return [];
  return state.files[d.tree] ||= await call('tree.list', { tree: d.tree });
});
const follow = guard(async (a) => {
  const wiki = a.dataset.wiki;
  const href = a.getAttribute('href') || '';
  if (!wiki && href.startsWith('#')) return jumpTo(splitHash(href)[1]);
  if (!wiki && /^[a-z][a-z0-9+.-]*:|^\/\//i.test(href)) return call('link.open', { url: href.replace(/^\/\//, 'https://') });
  const [path, hash] = splitHash(wiki || href);
  if (!path) return jumpTo(hash);
  if (!state.doc.tree && !state.doc.zip) return toast('To follow links between files, add this file’s folder first.', { label: 'Add folder', run: addFolder });
  const here = state.doc.zip ? state.doc.uri.split('|').slice(2).join('|') : state.doc.rel;
  const files = await filesNear() || [];
  const hit = wiki ? findWiki(files, here, path) : findLink(files, here, path);
  if (!hit) return toast(`Couldn’t find “${path}” in this folder.`);
  return openUri(hit.uri, { hash, from: { uri: state.doc.uri, line: lineAtTop(root, topEdge())?.line } });
});

function zoom(el) {
  const pic = el.cloneNode(true);
  pic.removeAttribute('width'); pic.removeAttribute('height'); pic.removeAttribute('loading');
  if (pic.tagName !== 'IMG') { const vb = el.viewBox?.baseVal; pic.style.cssText = `width:${Math.max(320, vb?.width || 600)}px;height:auto;max-width:none`; }
  const stage = h('div', { class: 'stage' }, pic);
  const close = () => { view.remove(); state.zoom = null; };
  const view = h('div', { class: 'zoom', role: 'dialog', 'aria-label': 'Picture' }, stage, button('Close picture', 'close', close));
  document.querySelector('#layers').append(view);
  state.zoom = close;
  const fit = () => { const r = pic.getBoundingClientRect(); const k = Math.min(1.5, (innerWidth - 24) / r.width, (innerHeight - 120) / r.height); return { k, x: (innerWidth - r.width * k) / 2, y: (innerHeight - r.height * k) / 2 }; };
  let t = fit();
  const min = t.k * 0.8;
  const draw = () => { stage.style.transform = `translate(${t.x}px,${t.y}px) scale(${t.k})`; };
  draw();
  const pts = new Map();
  let lastTap = 0;
  view.addEventListener('pointerdown', (e) => {
    if (e.target.closest('button')) return;
    pts.set(e.pointerId, e);
    if (pts.size === 1) {
      if (e.timeStamp - lastTap < 280) { stage.style.transform = ''; const f = fit(); if (t.k > f.k * 1.3) t = f; else { const s = 2.5; t = { k: t.k * s, x: e.clientX - (e.clientX - t.x) * s, y: e.clientY - (e.clientY - t.y) * s }; } draw(); }
      lastTap = e.timeStamp;
    }
  });
  view.addEventListener('pointermove', (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    if (pts.size === 1) { t.x += e.clientX - p.clientX; t.y += e.clientY - p.clientY; }
    else {
      const o = [...pts.values()].find((q) => q.pointerId !== e.pointerId);
      const was = Math.hypot(p.clientX - o.clientX, p.clientY - o.clientY) || 1, now = Math.hypot(e.clientX - o.clientX, e.clientY - o.clientY);
      const k = Math.min(20, Math.max(min, t.k * now / was)), s = k / t.k;
      const cx = (e.clientX + o.clientX) / 2, cy = (e.clientY + o.clientY) / 2;
      t = { k, x: cx - (cx - t.x) * s, y: cy - (cy - t.y) * s };
    }
    pts.set(e.pointerId, e);
    draw();
  });
  for (const ev of ['pointerup', 'pointercancel']) view.addEventListener(ev, (e) => pts.delete(e.pointerId));
}

// Pinching the page changes the text size.
let pinch = null;
root.addEventListener('touchstart', (e) => {
  if (e.touches.length !== 2) return;
  pinch = { d: gap(e), size: S.size, at: lineAtTop(root, innerHeight / 3) };
}, { passive: true });
root.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length !== 2) return;
  e.preventDefault();
  const size = Math.round(Math.min(32, Math.max(12, pinch.size * gap(e) / pinch.d)));
  if (size === S.size) return;
  S.size = size;
  applyLook(info.dark);
  const el = pinch.at && blockAt(root, pinch.at.line);
  if (el) { const r = el.getBoundingClientRect(); window.scrollTo(0, scrollY + r.top + r.height * pinch.at.off - innerHeight / 3); }
}, { passive: false });
root.addEventListener('touchend', () => { if (pinch) { pinch = null; save(); toast(`Text size ${S.size}`); } });
const gap = (e) => Math.hypot(e.touches[0].clientX - e.touches[1].clientX, e.touches[0].clientY - e.touches[1].clientY);

/* ---------- find ---------- */

const count = (r) => { findCount.textContent = findInput.value ? (r.n ? `${r.at}/${r.n}` : 'None') : ''; };
function openFind(text) {
  if (state.mode !== 'read') { editor?.find(); return; }
  talk.stop();
  bars(true);
  readerEl.classList.add('finding');
  if (typeof text === 'string') { findInput.value = text; count(find.run(text)); } else { findInput.focus(); findInput.select(); if (findInput.value) count(find.run(findInput.value)); }
}
function closeFind() { readerEl.classList.remove('finding'); find.clear(); findInput.blur(); editor?.closeFind(); }
let findTimer;
findInput.addEventListener('input', () => { clearTimeout(findTimer); findTimer = setTimeout(() => count(find.run(findInput.value)), 180); });
findInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') count(find.step(e.shiftKey ? -1 : 1)); });

/* ---------- highlights and notes ---------- */

const COLOURS = [['pink', 'Pink'], ['purple', 'Purple'], ['blue', 'Blue'], ['gold', 'Gold']];
let picked = null;
document.addEventListener('selectionchange', () => {
  const s = getSelection();
  const ok = state.screen === 'reader' && state.mode === 'read' && !readerEl.classList.contains('finding') && s.rangeCount && !s.isCollapsed && root.contains(s.anchorNode) && root.contains(s.focusNode);
  picked = ok ? s.getRangeAt(0).cloneRange() : null;
  selBar.classList.toggle('on', ok);
});
const swatch = ([c, name], fn, on) => h('button', { class: `swatch c-${c}${on ? ' on' : ''}`, type: 'button', 'aria-label': name, 'aria-pressed': String(!!on), onpointerdown: (e) => e.preventDefault(), onclick: () => fn(c) });
selBar.append(...COLOURS.map((c) => swatch(c, (x) => addNote(x))), h('button', { class: 'chip', type: 'button', onpointerdown: (e) => e.preventDefault(), onclick: async () => {
  const n = await addNote('pink');
  if (n) noteSheet(n);
} }, icon('edit'), 'Add note'));
const saveNotes = () => putData('notes', state.doc.uri, state.notes.length ? state.notes : null);
async function addNote(colour) {
  const d = picked && describe(root, picked);
  if (!d) return null;
  const n = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), ...d, colour, text: '', at: d.at, when: Date.now() };
  state.notes.push(n);
  getSelection().removeAllRanges();
  state.missing = paint(root, state.notes);
  await saveNotes();
  return n;
}
function noteSheet(n) {
  if (!n) return;
  const field = h('textarea', { class: 'field', rows: '4', placeholder: 'Write a note (optional)', 'aria-label': 'Note' });
  field.value = n.text;
  const done = () => { if (state.notes.includes(n)) n.text = field.value.trim(); state.missing = paint(root, state.notes); saveNotes(); };
  sheet('Highlight', (close) => [
    h('blockquote', { class: 'quoted' }, n.quote.length > 280 ? `${n.quote.slice(0, 280)}…` : n.quote),
    h('div', { class: 'swatches' }, COLOURS.map((c) => swatch(c, (x) => { n.colour = x; close(); }, c[0] === n.colour))),
    field,
    h('div', { class: 'choices' }, h('button', { class: 'btn main', type: 'button', onclick: close }, 'Done'),
      h('button', { class: 'btn danger', type: 'button', onclick: () => { state.notes = state.notes.filter((x) => x !== n); close(); } }, 'Delete highlight')),
  ], { onclose: done });
}
function notesSheet() {
  const byPlace = [...state.notes].sort((a, b) => a.at - b.at);
  sheet('Highlights and notes', (close) => (byPlace.length ? [
    h('ul', { class: 'notes' }, byPlace.map((n) => h('li', {}, h('button', { type: 'button', class: `note-row c-${n.colour}`, onclick: () => {
      close();
      if (state.missing?.includes(n.id)) return noteSheet(n);
      const go = () => { const el = root.querySelector(`mark[data-note="${n.id}"]`); if (!el) return; el.closest('details:not([open])')?.setAttribute('open', ''); window.scrollTo({ top: scrollY + el.getBoundingClientRect().top - innerHeight * 0.3 }); blink(el); };
      if (state.mode === 'read') go(); else setMode('read').then(go);
    } }, h('span', {}, n.quote.slice(0, 160)), n.text && h('p', {}, n.text), state.missing?.includes(n.id) && h('small', {}, 'This text is no longer in the file'))))),
    h('div', { class: 'choices' }, h('button', { class: 'btn', type: 'button', onclick: () => { close(); deliver('share', `${stemName()} highlights.md`, new Blob([toMarkdown(state.doc.name, byPlace)], { type: 'text/markdown' })); } }, 'Share as Markdown')),
  ] : h('p', { class: 'ask' }, 'Nothing here yet. Press and hold some text, then pick a colour. Highlights are kept in Ogma, so your file is never changed.')));
}

/* ---------- sheets ---------- */

function contentsSheet() {
  if (!state.toc.length) return toast('This file has no headings.');
  const top = lineAtTop(root, topEdge() + 20)?.line ?? 0;
  const atLine = state.mode === 'read' ? top : editor?.topLine() ?? 0;
  let now = -1;
  state.toc.forEach((t, i) => { if (t.line <= atLine) now = i; });
  const least = Math.min(...state.toc.map((t) => t.level));
  sheet('Contents', (close) => h('ol', { class: 'toc' }, state.toc.map((t, i) => h('li', {}, h('button', { type: 'button', 'aria-current': i === now ? 'true' : null, class: `t${t.level - least}`, onclick: () => { close(); if (state.mode === 'read') jumpTo(t.id); else editor.goLine(t.line); } }, t.text || 'Untitled')))), { tall: state.toc.length > 8 });
  requestAnimationFrame(() => document.querySelector('.toc [aria-current]')?.scrollIntoView({ block: 'center' }));
}

const stemName = () => state.doc.name.replace(/\.[^.]+$/, '') || 'document';
const deliver = guard(async (how, name, blob) => {
  const r = await sendFile(name, blob.type, blob, how);
  if (how === 'save' && r) toast(`Saved ${name}`);
});
async function busy(label, fn) {
  const el = h('div', { class: 'busy', role: 'status' }, mark(), h('p', {}, label));
  document.querySelector('#layers').append(el);
  await new Promise((r) => setTimeout(r, 60));
  try { return await fn(); } catch (e) { fail(e); return null; } finally { el.remove(); }
}
const reading = async () => { if (state.mode !== 'read') await setMode('read'); };

function moreSheet() {
  const d = state.doc;
  const fav = isFav(d.uri);
  sheet(d.name, (close) => {
    const r = (label, ico, fn, note) => row(label, ico, () => { close(); fn(); }, note);
    return [
      !d.isNew && r(fav ? 'Remove from favourites' : 'Add to favourites', 'star', () => toast(toggleFav(d) ? 'Added to favourites' : 'Removed from favourites')),
      r('Share or export', 'share', shareSheet),
      d.tree && r('Rename', 'edit', () => renameFile(d)),
      d.tree && r('Delete file', 'trash', () => deleteFile(d)),
      r('Compare with another file', 'compare', compareWith),
      r(d.isNew || !d.writable ? 'Save to a file' : 'Save a copy', 'save', saveCopy),
      d.isNew && r('Rename', 'edit', async () => { const n = await prompt('Rename', d.name); if (n?.trim()) { d.name = /\.\w+$/.test(n.trim()) ? n.trim() : `${n.trim()}.md`; d.named = true; titleEl.querySelector('b').textContent = d.name; keepDraft(); } }),
      r('About this file', 'info', aboutFile),
      r('Settings', 'settings', () => settingsSheet({ info, onChange: onSetting, onLook, onVoice: () => voices(), onBackup: backUp, onRestore: restore })),
    ].filter(Boolean);
  });
}
function shareSheet() {
  const d = state.doc;
  sheet('Share or export', (close) => {
    const r = (label, ico, fn, note) => row(label, ico, () => { close(); fn(); }, note);
    return [
      r('Share the Markdown file', 'share', () => deliver('share', d.name, new Blob([d.text], { type: 'text/markdown' }))),
      r('PDF or print', 'print', async () => { await reading(); await busy('Preparing pages', async () => { await finishDiagrams(); root.querySelectorAll('details:not([open])').forEach((x) => { x.open = true; }); root.querySelectorAll('img').forEach((i) => { i.loading = 'eager'; }); await call('print', { title: stemName() }); }); }, 'Choose “Save as PDF” on the next screen'),
      r('Web page', 'code', () => exportAs('html'), 'One HTML file with everything inside'),
      r('Long picture', 'image', () => exportAs('png'), 'PNG of the whole page'),
      r('Copy all the text', 'copy', async () => { await call('clip.set', { text: d.text }); toast('Copied'); }),
    ];
  });
}
async function exportAs(kind) {
  const how = await ask(kind === 'html' ? 'Web page' : 'Long picture', 'Where should it go?', [['Save to phone', 'save', 'main'], ['Share', 'share']]);
  if (!how) return;
  await reading();
  const files = await busy(kind === 'html' ? 'Building the web page' : 'Drawing the picture', async () => {
    const x = await import('./exporter.js');
    return kind === 'html' ? [await x.toHtml(root, stemName())] : x.toImages(root);
  });
  if (!files) return;
  for (let i = 0; i < files.length; i++) await deliver(how, `${stemName()}${files.length > 1 ? ` ${i + 1} of ${files.length}` : ''}.${kind}`, files[i]);
}
const compareWith = guard(async () => {
  const uri = await call('doc.pick', {});
  if (!uri) return;
  const other = await call('doc.read', { uri });
  if (other.isZip) return toast('Pick a Markdown or text file to compare.');
  compareSheet(other.text, state.doc.text, other.name, state.doc.name);
});
async function compareSheet(before, after, a, b) {
  const { compareView } = await import('./compare.js');
  const r = compareView(before, after);
  sheet('Compare', [h('p', { class: 'diff-key' }, h('span', { class: 'del' }, `− ${a}`), h('span', { class: 'add' }, `+ ${b}`)),
    h('p', { class: 'ask' }, r.added || r.removed ? `${r.added} line${r.added === 1 ? '' : 's'} added, ${r.removed} removed` : 'These two are the same.'), r.el], { tall: true });
}
function aboutFile() {
  const d = state.doc, s = stats(d.text);
  sheet('About this file', h('dl', { class: 'facts' }, [['Name', d.name], ['Folder', d.where], ['Words', s.words.toLocaleString()], ['Characters', s.chars.toLocaleString()], ['Lines', s.lines.toLocaleString()], ['Reading time', `${s.minutes} min`], ['Headings', state.toc.length], ['Size', kb(d.size)], ['Changed', d.mtime ? new Date(d.mtime).toLocaleString() : null], ['Text encoding', d.charset], ['Can be edited in place', d.isNew ? null : d.writable ? 'Yes' : 'No, only as a copy']]
    .filter(([, v]) => v != null && v !== '').map(([k, v]) => [h('dt', {}, k), h('dd', {}, String(v))])));
}
async function zipSheet(uri, name) {
  const list = await call('zip.list', { uri });
  const texts = list.filter((f) => f.text);
  if (!texts.length) return toast('There are no Markdown or text files in that ZIP.');
  sheet(name, (close) => texts.map((f) => row(f.name, 'file', () => { close(); openUri(`zip|${uri}|${f.entry}`); }, f.entry.includes('/') ? f.entry.slice(0, f.entry.lastIndexOf('/')) : null)), { tall: texts.length > 7 });
}

/* ---------- library ---------- */

const open = guard(async () => { const uri = await call('doc.pick', { zip: true }); if (uri) await openUri(uri); });
async function newNote(text = '') {
  const uri = `new|${Date.now().toString(36)}`;
  const doc = { uri, name: 'Untitled.md', text, saved: '', writable: true, isNew: true, where: 'Not saved to a file yet' };
  if (state.doc) { if (S.tabs) await park(); else if (!(await settle())) return; }
  state.back = [];
  claimTab(doc);
  await enter(doc);
  if (text) { await keepDraft(); titleEl.querySelector('b').textContent = doc.name; if (tab) { tab.name = doc.name; keepTabs(); drawTabs(); } }
}
const paste = guard(async () => { const t = await call('clip.get'); if (!t?.trim()) return toast('Your clipboard is empty.'); await newNote(t); });
const addFolder = guard(async () => {
  const f = await call('tree.pick');
  if (!f) return;
  if (!lib.folders.some((x) => x.tree === f.tree)) lib.folders.push(f);
  delete state.files[f.tree];
  save();
  state.tab = 'folders';
  if (state.screen === 'library') drawLibrary();
  else { const n = await call('doc.read', { uri: state.doc.uri }).catch(() => null); if (n?.tree) { state.doc.tree = n.tree; state.doc.rel = n.rel; redraw(true); } else toast(`Added ${f.name}`); }
});

function fileRow(f, { sub, onremove, onmore } = {}) {
  const p = f.p || 0;
  return h('li', {}, h('button', { class: 'file', type: 'button', onclick: () => openUri(f.uri) },
    h('span', { class: 'ring', style: { '--p': p } }), h('span', { class: 'row-text' }, h('b', {}, f.name), h('small', {}, sub))),
    onremove && button(`Remove ${f.name} from this list`, 'close', onremove, 'quiet'), onmore && button(`Options for ${f.name}`, 'more', onmore, 'quiet'));
}
const empty = (title, text, ...actions) => h('div', { class: 'nothing' }, h('h2', {}, title), h('p', {}, text), actions);
const crumbs = {};

function drawLibrary() {
  const last = lib.recents[0];
  const body = h('div', { class: 'lib-body' });
  const tab_ = (id, label) => h('button', { type: 'button', role: 'tab', 'aria-selected': state.tab === id, onclick: () => { state.tab = id; drawLibrary(); } }, label);
  libraryEl.replaceChildren(
    h('header', { class: 'lib-head' }, mark(), h('h1', {}, 'Ogma'), button('Search your folders', 'search', searchAll), button('Settings', 'settings', () => settingsSheet({ info, onChange: onSetting, onLook, onVoice: () => voices(), onBackup: backUp, onRestore: restore }))),
    last ? h('button', { class: 'resume', type: 'button', onclick: () => openUri(last.uri), style: { '--p': last.p || 0 } }, h('small', {}, last.p > 0.97 ? 'Read again' : last.p > 0.02 ? 'Carry on reading' : 'Last opened'), h('b', {}, last.name.replace(/\.(md|markdown)$/i, '')),
      h('span', {}, [last.p > 0.02 && `${Math.round(last.p * 100)}%`, last.words && `${last.words.toLocaleString()} words`, ago(last.at)].filter(Boolean).join(' · ')), h('i', { class: 'track' })) : null || '',
    S.tabs && tabs.length > 1 ? h('section', { class: 'open-now' }, h('div', { class: 'open-head' }, h('h2', {}, `${tabs.length} open tabs`), h('button', { type: 'button', class: 'text-btn', onclick: closeAll }, 'Close all')),
      h('div', { class: 'chips' }, tabs.map((t) => h('button', { type: 'button', class: 'chip', onclick: () => openUri(t.uri) }, t.doc && h('i', { class: 'dot' }), h('span', {}, t.name.replace(/\.(md|markdown)$/i, '')))))) : '',
    h('div', { class: 'tabs', role: 'tablist' }, tab_('recents', 'Recent'), tab_('favs', 'Favourites'), tab_('folders', 'Folders')),
    body,
    h('nav', { class: 'bar dock lib' }, h('button', { type: 'button', onclick: paste }, icon('paste'), 'Paste'), h('button', { type: 'button', class: 'main', onclick: open }, icon('open'), 'Open file'), h('button', { type: 'button', onclick: () => newNote() }, icon('plus'), 'New note')));

  if (state.tab === 'recents') {
    if (!lib.recents.length) body.append(empty('Read something', 'Open a Markdown file, or copy a reply from an AI chat and tap Paste to read it properly.'));
    else body.append(h('ul', { class: 'files' }, lib.recents.map((r) => fileRow(r, { sub: [r.where, ago(r.at)].filter(Boolean).join(' · '), onremove: async () => {
      if (isNew(r.uri) && !(await ask('Delete this note?', `“${r.name}” was never saved to a file, so this deletes it for good.`, [['Delete it', true, 'danger'], ['Keep it', null]]))) return;
      forget(r.uri); drawLibrary();
    } }))));
  } else if (state.tab === 'favs') {
    if (!lib.favs.length) body.append(empty('No favourites yet', 'Open a file, tap the three dots, then “Add to favourites”. They also show on the Home screen widget.'));
    else body.append(h('ul', { class: 'files' }, lib.favs.map((f) => fileRow({ ...f, p: lib.recents.find((r) => r.uri === f.uri)?.p }, { sub: f.where || '', onremove: () => { toggleFav(f); drawLibrary(); } }))));
  } else drawFolders(body);
}

async function drawFolders(body) {
  if (!lib.folders.length) { body.append(empty('Add a folder', 'Ogma will list the Markdown files in it, search across them, and show their pictures and links. It can only see folders you add.', h('button', { class: 'btn main', type: 'button', onclick: addFolder }, 'Add folder'))); return; }
  for (const f of lib.folders) {
    const box = h('div', { class: 'folder' });
    body.append(box);
    const paintFolder = () => {
      const files = state.files[f.tree];
      const at = crumbs[f.tree] || '';
      const head = h('div', { class: 'folder-head' }, icon('folder'), h('b', {}, f.name), button(`New note in ${f.name}`, 'plus', () => newInFolder(f, at), 'quiet'), button('Sort files', 'sort', sortSheet, 'quiet'), button(`Refresh ${f.name}`, 'redo', () => { delete state.files[f.tree]; paintFolder(); fill(); }, 'quiet'),
        button(`Remove ${f.name}`, 'close', async () => { if (await ask('Remove this folder?', 'It only disappears from Ogma. Your files stay where they are.', [['Remove it', true, 'main'], ['Cancel', null]])) { lib.folders = lib.folders.filter((x) => x !== f); save(); call('tree.release', { tree: f.tree }).catch(() => {}); drawLibrary(); } }, 'quiet'));
      if (!files) { box.replaceChildren(head, h('p', { class: 'ask' }, 'Looking for files…')); return; }
      const inside = files.filter((x) => x.rel.startsWith(at));
      const dirs = new Map(), here = [];
      for (const x of inside) { const rest = x.rel.slice(at.length); const i = rest.indexOf('/'); if (i < 0) here.push(x); else dirs.set(rest.slice(0, i), (dirs.get(rest.slice(0, i)) || 0) + 1); }
      const go = (to) => { crumbs[f.tree] = to; paintFolder(); };
      const cmp = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }).compare;
      box.replaceChildren(head, h('ul', { class: 'files' },
        at && h('li', {}, h('button', { class: 'file', type: 'button', onclick: () => go(at.slice(0, at.slice(0, -1).lastIndexOf('/') + 1)) }, icon('back'), h('span', { class: 'row-text' }, h('b', {}, at.slice(0, -1)), h('small', {}, 'Go up')))),
        [...dirs].sort((a, b) => cmp(a[0], b[0])).map(([d, n]) => h('li', {}, h('button', { class: 'file', type: 'button', onclick: () => go(`${at}${d}/`) }, icon('folder'), h('span', { class: 'row-text' }, h('b', {}, d), h('small', {}, `${n} file${n > 1 ? 's' : ''}`))))),
        here.sort((a, b) => (S.sort === 'date' && b.mtime - a.mtime) || (S.sort === 'size' && b.size - a.size) || cmp(a.name, b.name)).map((x) => fileRow({ ...x, p: lib.recents.find((r) => r.uri === x.uri)?.p }, { sub: [x.mtime && ago(x.mtime), S.sort === 'size' && kb(x.size)].filter(Boolean).join(' · '), onmore: () => fileSheet(x) }))));
      if (!files.length) box.append(h('p', { class: 'ask' }, 'No Markdown or text files in here.'));
    };
    const fill = async () => { try { state.files[f.tree] = await call('tree.list', { tree: f.tree }); paintFolder(); } catch (e) { box.replaceChildren(h('p', { class: 'ask' }, `Ogma needs your permission to see “${f.name}” again.`), h('button', { class: 'btn main', type: 'button', onclick: () => regain(f) }, 'Allow access'), ' ', h('button', { class: 'btn', type: 'button', onclick: () => { lib.folders = lib.folders.filter((x) => x !== f); save(); drawLibrary(); } }, 'Remove folder')); } };
    paintFolder();
    if (!state.files[f.tree]) fill();
  }
  body.append(h('button', { class: 'btn', type: 'button', onclick: addFolder }, 'Add another folder'));
}

const kb = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : n ? `${Math.max(1, Math.round(n / 1024))} KB` : null);
function sortSheet() {
  sheet('Sort files', (close) => [['name', 'Name'], ['date', 'Newest first'], ['size', 'Largest first']].map(([v, label]) => row(label, S.sort === v ? 'check' : 'sort', () => { S.sort = v; save(); close(); drawLibrary(); })));
}
const cleanName = (n) => { const t = n.replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^\.+/, ''); return t && (/\.(md|markdown|mdown|mkdn?|mdx|rmd|qmd|txt)$/i.test(t) ? t : `${t}.md`); };
const regain = guard(async (f) => {
  const got = await call('tree.pick', { near: f.tree });
  if (!got) return;
  lib.folders = lib.folders.filter((x) => x.tree !== got.tree && x !== f);
  lib.folders.push(got);
  save();
  drawLibrary();
});
const newInFolder = guard(async (f, dir) => {
  const name = cleanName(await prompt('New note', '', { label: 'Create', placeholder: 'Name' }) || '');
  if (!name) return;
  if ((state.files[f.tree] || []).some((x) => x.rel.toLowerCase() === (dir + name).toLowerCase())) return toast('There’s already a file with that name here.');
  const made = await call('tree.create', { tree: f.tree, dir, name, text: `# ${name.replace(/\.[^.]+$/, '')}\n\n` });
  delete state.files[f.tree];
  await openUri(made.uri);
  if (state.doc?.uri === made.uri) await setMode('edit', 2);
});
function fileSheet(x) {
  sheet(x.name, (close) => [['Open', 'file', () => openUri(x.uri)], [isFav(x.uri) ? 'Remove from favourites' : 'Add to favourites', 'star', () => toast(toggleFav(x) ? 'Added to favourites' : 'Removed from favourites')], ['Rename', 'edit', () => renameFile(x)], ['Delete file', 'trash', () => deleteFile(x)]].map(([label, ico, fn]) => row(label, ico, () => { close(); fn(); })));
}
const renameFile = guard(async (x) => {
  const name = cleanName(await prompt('Rename', x.name, { label: 'Rename' }) || '');
  if (!name || name === x.name) return;
  const tree = x.tree || Object.keys(state.files).find((t) => state.files[t].some((f) => f.uri === x.uri));
  const rel = x.rel.slice(0, x.rel.lastIndexOf('/') + 1) + name;
  if ((state.files[tree] || []).some((f) => f.uri !== x.uri && f.rel.toLowerCase() === rel.toLowerCase())) return toast('There’s already a file with that name here.');
  const made = await call('tree.rename', { uri: x.uri, name });
  await renamed(x.uri, made.uri);
  for (const f of [...lib.recents, ...lib.favs, ...tabs]) if (f.uri === made.uri) f.name = made.name;
  const held = tabOf(made.uri)?.doc;
  for (const d of [state.doc, held]) if (d && (d.uri === x.uri || d.uri === made.uri)) Object.assign(d, { uri: made.uri, name: made.name, rel: made.rel, mtime: made.mtime });
  if (tree) delete state.files[tree];
  keepTabs();
  saveNow().then(() => call('widget.refresh'));
  toast(`Renamed to ${made.name}`);
  if (state.screen === 'library') drawLibrary(); else { titleEl.querySelector('b').textContent = state.doc.name; drawTabs(); }
});
const deleteFile = guard(async (x) => {
  if (!(await ask('Delete this file?', `“${x.name}” will be deleted from your phone, along with its highlights in Ogma. This can’t be undone.`, [['Delete it', true, 'danger'], ['Keep it', null]]))) return;
  const tree = x.tree || Object.keys(state.files).find((t) => state.files[t].some((f) => f.uri === x.uri));
  await call('tree.delete', { uri: x.uri });
  const showing = state.doc?.uri === x.uri;
  if (showing) { clearTimeout(draftTimer); clearTimeout(autoTimer); state.doc = null; state.back = []; }
  if (isFav(x.uri)) toggleFav(x);
  forget(x.uri);
  putData('notes', x.uri, null);
  dropTab(x.uri);
  if (tree) delete state.files[tree];
  if (showing) toLibrary(); else drawLibrary();
  toast(`Deleted ${x.name}`);
});
const addPicture = guard(async () => {
  const d = state.doc;
  if (!d.tree) return toast(d.isNew ? 'Save this note into one of your folders first, so the picture has somewhere to go.' : 'Add this file’s folder to Ogma first, so the picture has somewhere to go.', d.isNew ? { label: 'Save', run: () => saveDoc() } : { label: 'Add folder', run: addFolder });
  const path = await call('tree.picture', { tree: d.tree, dir: d.rel.slice(0, d.rel.lastIndexOf('/') + 1) });
  if (!path || state.doc !== d || !editor) return;
  editor.insert(`![](${path.split('/').map((x) => encodeURIComponent(x).replace(/[()]/g, (c) => (c === '(' ? '%28' : '%29'))).join('/')})`, 2);
});

/* ---------- voice and backups ---------- */

const voices = guard(() => voiceSheet(() => { save(); talk.tune(); }));
const backUp = guard(async () => {
  if (state.doc) await keepDraft();
  await deliver('save', `Ogma backup ${new Date().toISOString().slice(0, 10)}.json`, await makeBackup());
});
const restore = guard(async () => {
  const uri = await call('doc.pick', {});
  if (!uri) return;
  const file = await call('doc.read', { uri });
  const b = readBackup(file.text || '');
  const notes = Object.keys(b.data).filter((k) => k.startsWith('notes-')).length;
  if (!(await ask('Restore this backup?', `Made ${b.made ? new Date(b.made).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' }) : 'on an unknown date'}. It has ${b.favs.length} favourite${b.favs.length === 1 ? '' : 's'}, ${b.folders.length} folder${b.folders.length === 1 ? '' : 's'}, and highlights for ${notes} file${notes === 1 ? '' : 's'}. It’s added to what’s here, and its settings replace yours.`, [['Restore', true, 'main'], ['Cancel', null]]))) return;
  await restoreBackup(b);
  applyLook(info.dark);
  call('ui.awake', { on: S.awake });
  call('widget.refresh');
  if (state.doc) { state.notes = (await getData('notes', state.doc.uri)) || []; if (state.mode === 'read') await redraw(true); } else drawLibrary();
  toast('Backup restored. Open Folders to allow access to them again.');
});

let searchId = 0;
function searchAll() {
  if (!lib.folders.length) { state.tab = 'folders'; drawLibrary(); return toast('Add a folder first, then you can search it.'); }
  const field = h('input', { class: 'field', type: 'search', placeholder: 'Search every file in your folders', 'aria-label': 'Search your folders', enterkeyhint: 'search' });
  const note = h('p', { class: 'ask', 'aria-live': 'polite' });
  const list = h('ul', { class: 'hits' });
  let timer, files = 0;
  const close = sheet('Search folders', [field, note, list], { tall: true, onclose: () => { call('tree.cancel'); searchId++; } });
  const begin = () => {
    const query = field.value.trim();
    const id = ++searchId;
    list.replaceChildren(); files = 0;
    if (query.length < 2) { note.textContent = ''; call('tree.cancel'); return; }
    note.textContent = 'Searching…';
    const parts = (t) => { const i = t.toLowerCase().indexOf(query.toLowerCase()); return i < 0 ? t : [t.slice(0, i), h('b', {}, t.slice(i, i + query.length)), t.slice(i + query.length)]; };
    on('hit', (x) => { if (x.id !== id) return; files++; list.append(h('li', {}, h('button', { class: 'hit-file', type: 'button', onclick: () => { close(); openUri(x.uri); } }, parts(x.rel)), x.lines.map((l) => h('button', { type: 'button', class: 'hit', onclick: async () => { close(); await openUri(x.uri, { line: l.line }); } }, parts(l.text))))); });
    on('hits-done', (x) => { if (x.id === id) note.textContent = files ? `Found in ${files} file${files > 1 ? 's' : ''}${x.more ? '. Showing the first 200.' : ''}` : 'Nothing found.'; });
    call('tree.search', { id, trees: lib.folders.map((f) => f.tree), query }).catch(fail);
  };
  field.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(begin, 300); });
  setTimeout(() => field.focus(), 80);
}

/* ---------- settings, phone events, start ---------- */

function onLook() { applyLook(info.dark); if (state.screen === 'reader' && state.mode === 'read') { clearTimeout(sizeTimer); sizeTimer = setTimeout(() => redraw(true), 150); } save(); }
function onSetting(k) {
  save();
  if (k === 'awake') call('ui.awake', { on: S.awake });
  if (k === 'history') { drawLibrary(); return; }
  if (k === 'reopen') return;
  if (k === 'autosave') { syncDirty(); if (state.mode === 'edit') onEdit(true); return; }
  if (k === 'tabs') {
    if (S.tabs) { if (state.doc) claimTab(state.doc); } else { tabs.length = 0; tab = null; keepTabs(); } // unsaved text is still safe as drafts
    drawTabs();
    if (state.screen === 'library') drawLibrary();
    return;
  }
  if (state.screen === 'reader' && state.mode === 'read') { if (k === 'hideBars') bars(true); else redraw(true); }
}
on('back', () => {
  if (state.zoom) { state.zoom(); return true; }
  if (closeTopSheet()) return true;
  if (state.screen === 'reader') {
    if (readerEl.classList.contains('finding')) { closeFind(); return true; }
    if (talk.active()) { talk.stop(); return true; }
    leave();
    return true;
  }
  if (state.tab !== 'recents') { state.tab = 'recents'; drawLibrary(); return true; }
  return false;
});
on('insets', (v) => { for (const k of ['top', 'bottom', 'left', 'right']) document.documentElement.style.setProperty(`--in-${k}`, `${v[k]}px`); document.documentElement.classList.toggle('typing', !!v.typing); });
on('dark', (v) => { info.dark = v.on; applyLook(v.on); if (state.screen === 'reader' && state.mode === 'read') redraw(true); });
on('launch', (v) => launch(v));
on('speak', (v) => talk.event(v));
on('pause', () => { rememberPlace(); if (state.doc && (dirty() || state.doc.isNew)) keepDraft(); saveNow(); });
on('resume', () => poll());

const launch = guard(async (v) => {
  if (!v) return;
  while (closeTopSheet());
  state.zoom?.();
  if (v.uri) await openUri(v.uri);
  else if (v.text) await newNote(v.text);
  else if (v.action === 'paste') await paste();
  else if (v.action === 'open') await open();
});

(async () => {
  info = await call('app.info');
  await load();
  applyLook(info.dark);
  if (info.insets) window.Ogma.event('insets', info.insets);
  if (S.awake) call('ui.awake', { on: true });
  document.body.classList.add('ready');
  if (S.tabs) tabs.push(...(lib.tabs || []).filter((t) => t?.uri && t?.name).map(({ uri, name }) => ({ uri, name })));
  drawLibrary();
  call('app.ready');
  if (info.launch) await launch(info.launch);
  else if (S.reopen && lib.recents[0]) await openUri(lib.recents[0].uri);
})().catch((e) => { document.body.classList.add('ready'); app.replaceChildren(h('p', { class: 'ask' }, `Ogma couldn’t start: ${e.message}`)); });
