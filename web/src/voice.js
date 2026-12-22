import { h, sheet, icon } from './dom.js';
import { lib } from './store.js';
import { call } from './native.js';
import { slider } from './settings.js';

const base = (tag) => tag.split('-')[0];

export async function voiceSheet(changed) {
  const S = lib.settings;
  const { voices, lang, usualOnline } = await call('tts.voices');
  const try_ = () => call('tts.preview', { voice: S.voice, rate: S.rate, pitch: S.pitch, text: 'This is how Ogma will sound when it reads to you.' });
  const list = h('ul', { class: 'voices', role: 'radiogroup', 'aria-label': 'Voice' });
  const langs = [...new Map(voices.map((v) => [v.lang, v.label]))].sort((a, b) => a[1].localeCompare(b[1]));
  const mine = voices.find((v) => v.id === S.voice);
  let show = mine?.lang || (langs.some(([t]) => t === lang) ? lang : langs.find(([t]) => base(t) === base(lang))?.[0]) || langs[0]?.[0];

  const pick = (id) => { S.voice = id; changed(); draw(); try_(); };
  const line = (id, name, note) => h('li', {}, h('button', { type: 'button', role: 'radio', class: 'row', 'aria-checked': S.voice === id, onclick: () => pick(id) }, icon(S.voice === id ? 'check' : 'listen'), h('span', { class: 'row-text' }, h('b', {}, name), h('small', {}, note))));
  const draw = () => {
    const here = voices.filter((v) => v.lang === show);
    list.replaceChildren(line('', 'Phone default', usualOnline ? 'Sends the text online to be read' : 'Whatever your phone is set to'),
      ...here.map((v, i) => line(v.id, `Voice ${i + 1}`, v.online ? 'Sends the text online to be read' : 'Works offline')));
  };
  const select = h('select', { class: 'field', 'aria-label': 'Language', onchange: () => { show = select.value; draw(); } }, langs.map(([tag, label]) => h('option', { value: tag, selected: tag === show }, label)));
  draw();
  sheet('Reading voice', [
    slider('Speed', 0.5, 2.5, 0.05, S.rate, (v) => `${+v.toFixed(2)}×`, (v) => { S.rate = +v.toFixed(2); changed(); }),
    slider('Pitch', 0.5, 1.6, 0.05, S.pitch, (v) => (v === 1 ? 'Normal' : v.toFixed(2)), (v) => { S.pitch = +v.toFixed(2); changed(); }),
    h('button', { class: 'btn', type: 'button', onclick: try_ }, 'Hear a sample'),
    voices.length ? h('section', { class: 'opt voice-lang' }, h('h3', {}, 'Language'), select) : h('p', { class: 'ask voice-lang' }, 'Your phone didn’t list any voices, so Ogma will use its default one.'),
    list,
    h('p', { class: 'ask' }, 'These voices come from your phone. To add more, go to Text-to-speech in your phone’s settings.'),
  ], { tall: true, onclose: () => call('tts.hush') });
}
