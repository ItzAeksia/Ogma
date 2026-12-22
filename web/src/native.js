// The only way the interface talks to the phone. Every call goes to one
// Kotlin object, and large answers come back through a local address.
const waiting = new Map();
const listeners = new Map();
let next = 1;

export function call(method, args = {}) {
  return new Promise((resolve, reject) => {
    const id = next++;
    waiting.set(id, { resolve, reject });
    window.OgmaNative.call(id, method, JSON.stringify(args));
  });
}
export const on = (event, fn) => listeners.set(event, fn);

window.Ogma = {
  async reply(id, ok, value) {
    const w = waiting.get(id);
    if (!w) return;
    waiting.delete(id);
    try {
      if (value && value.$big) value = await (await fetch(`/reply?id=${value.$big}`)).json();
      if (ok) w.resolve(value);
      else w.reject(Object.assign(new Error(value.message), { code: value.code }));
    } catch (e) { w.reject(e); }
  },
  event(name, value) { listeners.get(name)?.(value); },
  back() { return listeners.get('back')?.() ?? false; },
};

const q = (o) => new URLSearchParams(o).toString();
export const localImage = (doc, path) => `/local?${q({ doc, p: path })}`;
export const webImage = (url) => `/web?${q({ u: url })}`;

// Sends a file out in pieces so big exports don't use one huge message.
export async function sendFile(name, mime, blob, how) {
  const id = await call('blob.open');
  const STEP = 768 * 1024;
  for (let i = 0; i < blob.size; i += STEP) {
    const buf = new Uint8Array(await blob.slice(i, i + STEP).arrayBuffer());
    let s = '';
    for (let j = 0; j < buf.length; j += 8192) s += String.fromCharCode(...buf.subarray(j, j + 8192));
    await call('blob.add', { id, data: btoa(s) });
  }
  return call(how === 'share' ? 'blob.share' : 'blob.save', { id, name, mime });
}
