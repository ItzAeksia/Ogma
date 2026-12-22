// Tiny DOM helper. Text always goes in as text, never as HTML.
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k.startsWith('aria-') && typeof v === 'boolean') { el.setAttribute(k, String(v)); continue; }
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'style') Object.entries(v).forEach(([a, b]) => el.style.setProperty(a, b));
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'dataset') Object.assign(el.dataset, v);
    else if (k in el && typeof v !== 'string') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(9).filter((x) => x != null && x !== false));
  return el;
}

const P = {
  back: 'M15 5l-7 7 7 7', close: 'M6 6l12 12M18 6L6 18', search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  sort: 'M7 5v14M3.5 15.5L7 19l3.5-3.5M13 7h8M13 12h6M13 17h4', more: 'M12 5.5v.01M12 12v.01M12 18.5v.01', open: 'M4 19V6a1 1 0 011-1h5l2 2.5h7a1 1 0 011 1V19z',
  paste: 'M9 5H6v15h12V5h-3M9 3.5h6v3H9zM9 12h6M9 16h4', plus: 'M12 5v14M5 12h14',
  star: 'M12 4l2.5 5.2 5.7.7-4.2 3.9 1.1 5.7L12 16.7l-5.1 2.8L8 13.8l-4.2-3.9 5.7-.7z',
  folder: 'M4 18V6h6l2 2h8v10z', file: 'M7 3.5h7l4 4V20.5H7zM14 3.5V8h4', list: 'M9 6h11M9 12h11M9 18h11M4.5 6v.01M4.5 12v.01M4.5 18v.01',
  type: 'M4 18L9 6l5 12M5.7 14h6.6M15.5 18l2.5-6 2.5 6M16.3 16h3.4', eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 9.5a2.5 2.5 0 100 5 2.5 2.5 0 000-5z',
  code: 'M9 7l-5 5 5 5M15 7l5 5-5 5', edit: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3', listen: 'M4 10v4h3l5 4V6L7 10zM15.5 9.5a4 4 0 010 5M18 7a8 8 0 010 10',
  marker: 'M5 20h14M8 16l-1-3 8-9 4 3.5-8 9zM8 16l3 .5', copy: 'M9 9h10v11H9zM5 15V4h10', check: 'M5 12.5l4.5 4.5L19 7',
  up: 'M6 15l6-6 6 6', down: 'M6 9l6 6 6-6', undo: 'M8 5L4 9l4 4M4 9h10a5 5 0 010 10h-3', redo: 'M16 5l4 4-4 4M20 9H10a5 5 0 000 10h3',
  share: 'M12 15V4M8 7.5L12 4l4 3.5M6 12v8h12v-8', play: 'M8 5.5v13l10-6.5z', pause: 'M9 6v12M15 6v12', next: 'M6 6l8 6-8 6zM18 6v12', prev: 'M18 6l-8 6 8 6zM6 6v12',
  trash: 'M5 7h14M10 7V4.5h4V7M7 7l1 13h8l1-13', settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 4.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4zM8 14.8a2.2 2.2 0 100 4.4 2.2 2.2 0 000-4.4z',
  save: 'M5 5h11l3 3v11H5zM8 5v5h7V5M8 19v-5h8v5', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-2.5 4 3.5M15.5 9v.01', compare: 'M12 3v18M4 7h5M4 12h5M4 17h5M15 7h5M15 12h5M15 17h5',
  print: 'M7 9V4h10v5M7 17H4V9h16v8h-3M7 14h10v6H7z', zip: 'M7 3.5h10v17H7zM12 4v2M12 8v2M12 12v4', link: 'M10 14l4-4M8 11l-2 2a3.5 3.5 0 005 5l2-2M16 13l2-2a3.5 3.5 0 00-5-5l-2 2',
  tick: 'M5 5h14v14H5zM8.5 12l2.5 2.5 4.5-5', quote: 'M6 7v10M10 8h9M10 12h9M10 16h6', table: 'M4 5h16v14H4zM4 10h16M4 14.5h16M10 5v14', info: 'M12 4a8 8 0 100 16 8 8 0 000-16zM12 11v5M12 8v.01',
};
const SVG = 'http://www.w3.org/2000/svg';
export function icon(name) {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 24 24');
  s.setAttribute('class', 'icon');
  s.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(SVG, 'path');
  p.setAttribute('d', P[name] || '');
  s.append(p);
  return s;
}

// The app mark: O, G, M, A in ogham, read from the bottom of the stem up.
export function mark() {
  const s = document.createElementNS(SVG, 'svg');
  s.setAttribute('viewBox', '0 0 48 96');
  s.setAttribute('class', 'ogham');
  s.setAttribute('aria-hidden', 'true');
  s.innerHTML = '<defs><linearGradient id="og" x1="0" y1="1" x2="0" y2="0"><stop offset="0" style="stop-color:var(--link)"/><stop offset=".5" style="stop-color:var(--main)"/><stop offset="1" style="stop-color:var(--pop)"/></linearGradient></defs>'
    + '<path stroke="url(#og)" d="M24 92V4M15 82h18M15 74h18M9 65L39 53M9 56L39 44M9 41L39 29M15 15h18"/>';
  return s;
}

export const button = (label, ico, onclick, cls = '') =>
  h('button', { class: `icon-btn ${cls}`, 'aria-label': label, title: label, type: 'button', onclick }, icon(ico));

let toastTimer;
export function toast(text, action) {
  const box = document.querySelector('#toast');
  box.replaceChildren(h('span', {}, text), action ? h('button', { type: 'button', onclick: () => { box.classList.remove('on'); action.run(); } }, action.label) : '');
  box.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove('on'), action ? 6000 : 2800);
}

const stack = [];
export function sheet(title, content, { onclose, tall } = {}) {
  const from = document.activeElement;
  let shut = false;
  const close = () => {
    if (shut) return;
    shut = true;
    stack.splice(stack.indexOf(close), 1);
    wrap.classList.remove('on');
    setTimeout(() => wrap.remove(), 220);
    onclose?.();
    from?.focus?.({ preventScroll: true });
  };
  const body = h('div', { class: 'sheet-body' });
  const panel = h('section', { class: `sheet${tall ? ' tall' : ''}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': title, tabindex: '-1' },
    h('header', {}, h('h2', {}, title), button('Close', 'close', close)), body);
  const wrap = h('div', { class: 'scrim', onclick: (e) => { if (e.target === wrap) close(); } }, panel);
  body.append(...[typeof content === 'function' ? content(close) : content].flat());
  document.querySelector('#layers').append(wrap);
  requestAnimationFrame(() => wrap.classList.add('on'));
  panel.focus({ preventScroll: true });
  stack.push(close);
  return close;
}
export const closeTopSheet = () => { const c = stack[stack.length - 1]; c?.(); return !!c; };

export const row = (label, ico, onclick, note) =>
  h('button', { class: 'row', type: 'button', onclick }, ico && icon(ico), h('span', { class: 'row-text' }, h('b', {}, label), note && h('small', {}, note)));

// Asks a question. Resolves to the chosen value, or null if dismissed.
export function ask(title, text, options) {
  return new Promise((done) => {
    let value = null;
    sheet(title, (close) => [
      h('p', { class: 'ask' }, text),
      h('div', { class: 'choices' }, options.map(([label, v, cls]) =>
        h('button', { type: 'button', class: `btn ${cls || ''}`, onclick: () => { value = v; close(); } }, label))),
    ], { onclose: () => done(value) });
  });
}

export function prompt(title, value, { label = 'Save', placeholder = '', multiline = false } = {}) {
  return new Promise((done) => {
    let out = null;
    const field = h(multiline ? 'textarea' : 'input', { class: 'field', placeholder, 'aria-label': title, rows: multiline ? '4' : null });
    field.value = value || '';
    sheet(title, (close) => {
      const ok = () => { out = field.value; close(); };
      if (!multiline) field.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); ok(); } });
      return [field, h('div', { class: 'choices' }, h('button', { type: 'button', class: 'btn main', onclick: ok }, label))];
    }, { onclose: () => done(out) });
    setTimeout(() => field.focus(), 60);
  });
}

export function ago(ms) {
  const s = (Date.now() - ms) / 1000;
  if (s < 90) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} hr ago`;
  if (s < 7 * 86400) return `${Math.round(s / 86400)} d ago`;
  return new Date(ms).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}
