import { h, button, toast } from './dom.js';
import { call } from './native.js';

// Reads the page aloud block by block, using the phone's own voice.
export function speaker(root, getRate, setRate) {
  let blocks = [], at = -1, on = false, paused = false, session = 0;
  const RATES = [0.75, 1, 1.25, 1.5, 2];
  const rateBtn = h('button', { type: 'button', class: 'chip', 'aria-label': 'Reading speed', onclick: () => { const i = RATES.indexOf(getRate()); setRate(RATES[(i + 1) % RATES.length]); label(); if (on && !paused) say(at); } });
  const label = () => { rateBtn.textContent = `${getRate()}×`; };
  const playHost = h('span');
  const bar = h('div', { class: 'bar speaking-bar', role: 'toolbar', 'aria-label': 'Read aloud' }, button('Previous paragraph', 'prev', () => move(-1)), playHost, button('Next paragraph', 'next', () => move(1)), rateBtn, button('Stop reading aloud', 'close', () => stop()));
  const drawPlay = () => playHost.replaceChildren(paused ? button('Play', 'play', () => { paused = false; say(at); }) : button('Pause', 'pause', () => { paused = true; session++; call('tts.stop'); drawPlay(); }));

  const textOf = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll('.tools, .no-mark, ul, ol, .footnote-ref, .footnote-backref, input').forEach((x) => x.remove());
    c.querySelectorAll('.math').forEach((x) => { x.textContent = ' formula '; });
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  const collect = () => [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr,dt,dd')]
    .filter((el) => !el.closest('.no-mark, .code, .diagram') && !(el.tagName === 'P' && el.closest('td')) && !(el.tagName === 'LI' && el.querySelector(':scope > p')))
    .map((el) => ({ el, text: el.tagName === 'TR' ? [...el.cells].map((c) => c.textContent.trim()).join(', ') : textOf(el) })).filter((b) => /[\p{L}\p{N}]/u.test(b.text));

  const mark = (i) => { root.querySelector('.speaking')?.classList.remove('speaking'); const b = blocks[i]; if (!b) return; b.el.classList.add('speaking'); const r = b.el.getBoundingClientRect(); if (r.top < 90 || r.bottom > innerHeight - 170) window.scrollTo({ top: scrollY + r.top - innerHeight * 0.3, behavior: 'smooth' }); };
  // Phones limit how much text one request may hold, so long blocks are split.
  const pieces = (t) => { const out = []; let rest = t; while (rest.length > 3000) { let cut = Math.max(rest.lastIndexOf('. ', 3000), rest.lastIndexOf('? ', 3000), rest.lastIndexOf('! ', 3000)); if (cut < 500) cut = rest.lastIndexOf(' ', 3000); if (cut < 1) cut = 2999; out.push(rest.slice(0, cut + 1)); rest = rest.slice(cut + 1); } return [...out, rest]; };
  async function say(i) {
    if (i < 0) i = 0;
    if (i >= blocks.length) return stop();
    at = i; paused = false; drawPlay(); mark(i);
    const id = ++session;
    const items = [];
    for (let k = i; k < Math.min(blocks.length, i + 40); k++) pieces(blocks[k].text).forEach((text, n, all) => items.push({ text, block: k, last: n === all.length - 1 }));
    try { await call('tts.speak', { session: id, rate: getRate(), items }); } catch (e) { if (id === session) { stop(); toast(e.message || 'Your phone has no voice set up for reading aloud.'); } }
  }
  const move = (d) => say(Math.min(blocks.length - 1, Math.max(0, at + d)));
  function stop() { if (!on) return; on = false; session++; call('tts.stop'); call('tts.awake', { on: false }); document.documentElement.classList.remove('talking'); root.querySelector('.speaking')?.classList.remove('speaking'); }
  label();
  return {
    bar, stop, active: () => on,
    toggle() {
      if (on) return stop();
      if (root.closest('main').dataset.mode !== 'read') return toast('Switch to Read first.');
      blocks = collect();
      if (!blocks.length) return toast('There’s nothing here to read aloud.');
      on = true;
      label();
      document.documentElement.classList.add('talking');
      call('tts.awake', { on: true });
      let i = blocks.findIndex((b) => b.el.getBoundingClientRect().bottom > 90);
      say(i < 0 ? 0 : i);
    },
    event(v) {
      if (!on || v.session !== session) return;
      if (v.type === 'start') { if (v.block !== at) { at = v.block; mark(at); } } else if (v.type === 'end') { if (at + 1 >= blocks.length) stop(); else say(at + 1); } else if (v.type === 'error') { stop(); toast('Your phone’s voice stopped working. Check Text-to-speech in your phone’s settings.'); }
    },
  };
}
