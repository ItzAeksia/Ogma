import { call } from './native.js';
import { lib, defaults, saveNow } from './store.js';

const KEY = /^(notes|draft)-[a-z0-9]+$/;
const text = (v) => typeof v === 'string';

export async function makeBackup() {
  await saveNow();
  const { recents, favs, folders, allowed, settings } = lib;
  const body = { app: 'ogma', version: 1, made: new Date().toISOString(), library: { recents, favs, folders, allowed, settings }, data: await call('store.personal') };
  return new Blob([JSON.stringify(body, null, 1)], { type: 'application/json' });
}

export function readBackup(source) {
  let b;
  try { b = JSON.parse(source); } catch { b = null; }
  if (b?.app !== 'ogma' || typeof b.library !== 'object' || !b.library) throw new Error('That isn’t an Ogma backup.');
  if (b.version > 1) throw new Error('That backup was made by a newer version of Ogma. Update the app first.');
  const files = (list) => (Array.isArray(list) ? list : []).filter((f) => f && text(f.uri) && text(f.name));
  const data = {};
  for (const [k, v] of Object.entries(b.data || {})) {
    if (!KEY.test(k) || !text(v)) continue;
    try { data[k] = JSON.parse(v); } catch { /* skip a damaged entry */ }
  }
  const settings = {};
  for (const [k, v] of Object.entries(b.library.settings || {})) if (k in defaults && typeof v === typeof defaults[k]) settings[k] = v;
  return {
    made: b.made, settings, data, recents: files(b.library.recents), favs: files(b.library.favs),
    folders: (Array.isArray(b.library.folders) ? b.library.folders : []).filter((f) => f && text(f.tree) && text(f.name)),
    allowed: (Array.isArray(b.library.allowed) ? b.library.allowed : []).filter(text),
  };
}

// Adds a backup to what's already here. Nothing current is removed.
export async function restoreBackup(b) {
  const join = (now, old, key) => [...now, ...old.filter((x) => !now.some((y) => y[key] === x[key]))];
  lib.recents = join(lib.recents, b.recents, 'uri').sort((x, y) => (y.at || 0) - (x.at || 0));
  lib.favs = join(lib.favs, b.favs, 'uri');
  lib.folders = join(lib.folders, b.folders, 'tree');
  lib.allowed = [...new Set([...lib.allowed, ...b.allowed])];
  Object.assign(lib.settings, b.settings);
  for (const [key, value] of Object.entries(b.data)) {
    const raw = await call('store.get', { key });
    let next = value;
    if (raw && key.startsWith('draft-')) continue; // newer unsaved text on the phone wins
    if (raw && Array.isArray(value)) { let now = []; try { now = JSON.parse(raw); } catch { /* replace a damaged one */ } next = join(now, value, 'id'); }
    await call('store.put', { key, value: JSON.stringify(next) });
  }
  await saveNow();
}
