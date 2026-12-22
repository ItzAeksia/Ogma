import { call } from './native.js';

export const defaults = {
  theme: 'system', font: 'sans', size: 17, leading: 1.6, width: 'normal', wrap: false,
  webImages: 'ask', repair: true, awake: false, hideBars: true, rate: 1,
  pitch: 1, voice: '', tabs: true, autosave: false, reopen: false, sort: 'name', day: 'light', dark: 'night',
};
export const lib = { v: 1, recents: [], favs: [], folders: [], allowed: [], tabs: [], settings: { ...defaults } };

let timer;
export const saveNow = () => { clearTimeout(timer); timer = 0; return call('store.put', { key: 'library', value: JSON.stringify(lib) }); };
export const save = () => { clearTimeout(timer); timer = setTimeout(saveNow, 400); };

export async function load() {
  try {
    const raw = await call('store.get', { key: 'library' });
    if (raw) {
      const { settings, ...rest } = JSON.parse(raw);
      Object.assign(lib, rest);
      Object.assign(lib.settings, settings); // same object, as other parts of the app hold on to it
    }
  } catch { /* a damaged file just means starting fresh */ }
}

// Short stable key for per-file data.
export function keyOf(uri) {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < uri.length; i++) {
    const c = uri.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}
export const getData = async (kind, uri) => { const r = await call('store.get', { key: `${kind}-${keyOf(uri)}` }); try { return r ? JSON.parse(r) : null; } catch { return null; } };
export const putData = (kind, uri, value) => (value == null
  ? call('store.del', { key: `${kind}-${keyOf(uri)}` })
  : call('store.put', { key: `${kind}-${keyOf(uri)}`, value: JSON.stringify(value) }));

export function touch(doc, extra = {}) {
  const i = lib.recents.findIndex((r) => r.uri === doc.uri);
  const old = i >= 0 ? lib.recents.splice(i, 1)[0] : {};
  lib.recents.unshift({ ...old, uri: doc.uri, name: doc.name, where: doc.where || '', at: Date.now(), ...extra });
  for (const gone of lib.recents.splice(60)) {
    putData('snap', gone.uri, null);
    if (!gone.uri.startsWith('new|')) continue;
    lib.recents.push(gone); // never drop a note that only exists here
  }
  save();
}
export function forget(uri) {
  lib.recents = lib.recents.filter((r) => r.uri !== uri);
  putData('snap', uri, null);
  putData('draft', uri, null);
  save();
}
export const isFav = (uri) => lib.favs.some((f) => f.uri === uri);
export function toggleFav(doc) {
  if (isFav(doc.uri)) lib.favs = lib.favs.filter((f) => f.uri !== doc.uri);
  else lib.favs.unshift({ uri: doc.uri, name: doc.name, where: doc.where || '' });
  saveNow().then(() => call('widget.refresh'));
  return isFav(doc.uri);
}
