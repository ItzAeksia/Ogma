import { h, sheet, row, ask, toast, mark } from './dom.js';
import { lib, defaults, save, putData } from './store.js';
import { call } from './native.js';

const DARK = [['night', 'Night'], ['amoled', 'AMOLED'], ['phoenix', 'Phoenix'], ['poseidon', 'Poseidon'], ['hades', 'Hades'], ['artemis', 'Artemis'], ['odin', 'Odin'], ['dionysus', 'Dionysus']];
const LIGHT = [['light', 'Light'], ['sepia', 'Sepia'], ['persephone', 'Persephone'], ['iris', 'Iris'], ['apollo', 'Apollo'], ['athena', 'Athena'], ['aphrodite', 'Aphrodite'], ['boreas', 'Boreas']];
const isDark = (theme) => DARK.some(([id]) => id === theme);
let phoneIsDark = false;
const FONTS = [['sans', 'Phone font'], ['serif', 'Literata'], ['legible', 'Atkinson'], ['mono', 'Mono']];
const WIDTHS = [['narrow', 'Narrow'], ['normal', 'Medium'], ['wide', 'Full']];

export function applyLook(phoneDark) {
  phoneIsDark = !!phoneDark;
  const S = lib.settings, d = document.documentElement;
  const theme = S.theme === 'system' ? (phoneDark ? S.dark : S.day) : S.theme;
  const mode = isDark(theme) ? 'dark' : 'light';
  Object.assign(d.dataset, { theme, mode, font: S.font, width: S.width, wrap: S.wrap ? 'on' : 'off' });
  d.style.setProperty('--size', `${S.size}px`);
  d.style.setProperty('--leading', S.leading);
  call('ui.bars', { dark: mode === 'dark', colour: getComputedStyle(d).getPropertyValue('--bg').trim() });
}

function pick(name, options, value, onpick, cls = '') {
  const box = h('div', { class: `pick ${cls}`, role: 'radiogroup', 'aria-label': name });
  const draw = () => box.replaceChildren(...options.map(([v, label]) => h('button', { type: 'button', role: 'radio', 'aria-checked': v === value, dataset: { v }, onclick: () => { value = v; onpick(v); draw(); } }, label)));
  draw();
  return h('section', { class: 'opt' }, h('h3', {}, name), box);
}
export function slider(name, min, max, step, value, show, oninput) {
  const out = h('output', {}, show(value));
  const el = h('input', { type: 'range', min: String(min), max: String(max), step: String(step), 'aria-label': name });
  el.value = value;
  const fill = () => el.style.setProperty('--f', `${((el.value - min) / (max - min)) * 100}%`);
  fill();
  el.addEventListener('input', () => { out.textContent = show(+el.value); fill(); oninput(+el.value); });
  return h('section', { class: 'opt' }, h('h3', {}, name, out), el);
}
function toggle(name, note, on, onchange) {
  const b = h('button', { type: 'button', class: 'row toggle', role: 'switch', 'aria-checked': String(on), onclick: () => { on = !on; b.setAttribute('aria-checked', String(on)); onchange(on); } }, h('span', { class: 'row-text' }, h('b', {}, name), h('small', {}, note)), h('i'));
  return b;
}

export function lookSheet(changed) {
  const S = lib.settings;
  const set = (k) => (v) => { S[k] = v; changed(); };
  // Matching the phone, each group remembers its own choice. Otherwise one theme is used all the time.
  const box = h('div');
  const group = (dark) => {
    const auto = S.theme === 'system', key = dark ? 'dark' : 'day';
    const name = auto ? (dark ? 'When your phone is dark' : 'When your phone is light') : (dark ? 'Dark themes' : 'Light themes');
    const now = auto ? S[key] : S.theme;
    return h('section', { class: 'opt' }, h('h3', {}, name), h('div', { class: 'pick themes', role: 'radiogroup', 'aria-label': name }, (dark ? DARK : LIGHT).map(([id, label]) =>
      h('button', { type: 'button', role: 'radio', 'aria-checked': id === now, onclick: () => choose(id, key, label) }, h('span', { class: 'swab', 'aria-hidden': 'true', dataset: { theme: id } }, 'Aa'), label))));
  };
  const draw = () => box.replaceChildren(...(phoneIsDark ? [true, false] : [false, true]).map(group));
  const choose = (id, key, label) => {
    if (S.theme !== 'system') S.theme = id;
    else {
      S[key] = id;
      if ((key === 'dark') !== phoneIsDark) toast(`${label} will show when your phone is in ${key === 'dark' ? 'dark' : 'light'} mode.`, { label: 'Use it now', run: () => { S.theme = id; changed(); match.setAttribute('aria-checked', 'false'); draw(); } });
    }
    changed();
    draw();
  };
  const match = h('button', { type: 'button', class: 'row toggle', role: 'switch', 'aria-checked': S.theme === 'system', onclick: () => {
    S.theme = S.theme === 'system' ? (phoneIsDark ? S.dark : S.day) : 'system';
    match.setAttribute('aria-checked', String(S.theme === 'system'));
    changed();
    draw();
  } }, h('span', { class: 'row-text' }, h('b', {}, 'Match my phone'), h('small', {}, 'One theme for dark mode, another for light mode')), h('i'));
  draw();
  sheet('Look', [
    match,
    box,
    pick('Font', FONTS, S.font, set('font'), 'fonts'),
    slider('Text size', 12, 32, 1, S.size, (v) => String(v), set('size')),
    slider('Line spacing', 1.2, 2.2, 0.1, S.leading, (v) => v.toFixed(1), set('leading')),
    pick('Page width', WIDTHS, S.width, set('width')),
    toggle('Wrap long code lines', 'Otherwise code scrolls sideways', S.wrap, set('wrap')),
  ]);
}

export function settingsSheet({ info, onChange, onLook, onVoice, onBackup, onRestore }) {
  const S = lib.settings;
  const set = (k) => (v) => { S[k] = v; onChange(k); };
  sheet('Settings', (close) => [
    row('Look', 'type', () => { close(); lookSheet(onLook); }, 'Themes, fonts, text size and spacing'),
    row('Reading voice', 'listen', () => { close(); onVoice(); }, 'Voice, speed and pitch for reading aloud'),
    h('h3', { class: 'group' }, 'Files'),
    toggle('Keep files open in tabs', 'Switch between them at the top of the page', S.tabs, set('tabs')),
    toggle('Save as you type', 'Only for files that can be changed in place', S.autosave, set('autosave')),
    toggle('Reopen the last file', 'When Ogma starts', S.reopen, set('reopen')),
    h('h3', { class: 'group' }, 'Reading'),
    pick('Pictures from the web', [['ask', 'Ask each time'], ['always', 'Always load']], S.webImages, set('webImages')),
    h('p', { class: 'ask' }, 'Loading one shows your IP address to the site that hosts it. It’s the only thing Ogma ever uses the internet for.'),
    toggle('Tidy broken formatting', 'Fixes tables and unclosed code on screen, never in your file', S.repair, set('repair')),
    toggle('Hide the bars while reading', 'They come back when you scroll up', S.hideBars, set('hideBars')),
    toggle('Keep the screen on', 'While Ogma is open', S.awake, set('awake')),
    lib.allowed.length > 0 && row('Forget allowed files', 'image', () => { lib.allowed = []; onChange('webImages'); close(); toast('Ogma will ask again for every file'); }, `${lib.allowed.length} can always load web pictures`),
    h('h3', { class: 'group' }, 'Your data'),
    row('Back up', 'save', () => { close(); onBackup(); }, 'Highlights, notes, unsaved text, favourites and settings'),
    row('Restore a backup', 'open', () => { close(); onRestore(); }),
    row('Clear recent files', 'trash', async () => {
      close();
      if (!(await ask('Clear recent files?', 'Your files, favourites and highlights stay. Notes you haven’t saved to a file are kept too.', [['Clear', true, 'main'], ['Cancel', null]]))) return;
      for (const r of lib.recents) if (!r.uri.startsWith('new|')) putData('snap', r.uri, null);
      lib.recents = lib.recents.filter((r) => r.uri.startsWith('new|'));
      onChange('history');
    }),
    row('Reset look and settings', 'undo', () => { Object.assign(S, defaults); save(); applyLook(info.dark); onChange('repair'); close(); toast('Settings reset'); }),
    h('div', { class: 'about' }, mark(), h('p', {}, h('b', {}, `Ogma ${info.version || ''}`), 'By ItzAeksia. Free and open source (GPL-3.0). No ads, no accounts, no tracking.')),
    row('Source code', 'code', () => call('link.open', { url: 'https://github.com/ItzAeksia/Ogma' }), 'github.com/ItzAeksia/Ogma'),
    row('Licences', 'file', async () => { const t = await (await fetch('licences.txt')).text(); sheet('Licences', h('pre', { class: 'licences' }, t), { tall: true }); }, 'The open source work inside Ogma'),
  ].filter(Boolean), { tall: true });
}
