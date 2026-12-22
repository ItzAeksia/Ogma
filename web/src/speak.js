import { h, button, toast } from './dom.js';
import { call } from './native.js';

// Reads the page aloud, using the phone's own voice. The phone side holds the
// text and the place in it, so it carries on when the screen is off. This side
// only follows along.
export function speaker(root, prefs, setRate, openVoices) {
  let blocks = [], at = -1, on = false, playing = false, session = 0;
  const RATES = [0.75, 1, 1.25, 1.5, 1.75, 2];
  const rateBtn = h('button', { type: 'button', class: 'chip', 'aria-label': 'Reading speed', onclick: () => { setRate(RATES[(RATES.indexOf(prefs().rate) + 1) % RATES.length]); tune(); } });
  const label = () => { rateBtn.textContent = `${prefs().rate}×`; };
  const playHost = h('span');
  const bar = h('div', { class: 'bar speaking-bar', role: 'toolbar', 'aria-label': 'Read aloud' }, button('Previous paragraph', 'prev', () => call('tts.move', { by: -1 })), playHost, button('Next paragraph', 'next', () => call('tts.move', { by: 1 })), rateBtn, button('Voice', 'settings', () => openVoices()), button('Stop reading aloud', 'close', () => stop()));
  const drawPlay = () => playHost.replaceChildren(playing ? button('Pause', 'pause', () => call('tts.pause')) : button('Play', 'play', () => call('tts.resume')));

  const textOf = (el) => {
    const c = el.cloneNode(true);
    c.querySelectorAll('.tools, .no-mark, ul, ol, .footnote-ref, .footnote-backref, input').forEach((x) => x.remove());
    c.querySelectorAll('.math').forEach((x) => { x.textContent = ' formula '; });
    return c.textContent.replace(/\s+/g, ' ').trim();
  };
  const collect = () => [...root.querySelectorAll('h1,h2,h3,h4,h5,h6,p,li,tr,dt,dd')]
    .filter((el) => !el.closest('.no-mark, .code, .diagram') && !(el.tagName === 'P' && el.closest('td')) && !(el.tagName === 'LI' && el.querySelector(':scope > p')))
    .map((el) => ({ el, text: el.tagName === 'TR' ? [...el.cells].map((c) => c.textContent.trim()).join(', ') : textOf(el) })).filter((b) => /[\p{L}\p{N}]/u.test(b.text));

  const unmark = () => root.querySelector('.speaking')?.classList.remove('speaking');
  const mark = (i) => {
    unmark();
    const b = blocks[i];
    if (!b) return;
    b.el.classList.add('speaking');
    const r = b.el.getBoundingClientRect();
    if (r.top < 90 || r.bottom > innerHeight - 170) window.scrollTo({ top: scrollY + r.top - innerHeight * 0.3, behavior: document.hidden ? 'instant' : 'smooth' });
  };
  // Phones limit how much text one request may hold, so long blocks are split.
  const pieces = (t) => { const out = []; let rest = t; while (rest.length > 3000) { let cut = Math.max(rest.lastIndexOf('. ', 3000), rest.lastIndexOf('? ', 3000), rest.lastIndexOf('! ', 3000)); if (cut < 500) cut = rest.lastIndexOf(' ', 3000); if (cut < 1) cut = 2999; out.push(rest.slice(0, cut + 1)); rest = rest.slice(cut + 1); } return [...out, rest]; };

  function ended() {
    on = false; playing = false; at = -1;
    document.documentElement.classList.remove('talking');
    unmark();
  }
  function stop() {
    if (!on) return;
    session++;
    ended();
    call('tts.stop');
  }
  const tune = () => { label(); if (on) call('tts.tune', prefs()); };
  label();
  return {
    bar, stop, tune, active: () => on,
    async toggle(title) {
      if (on) return stop();
      if (root.closest('main').dataset.mode !== 'read') return toast('Switch to Read first.');
      blocks = collect();
      if (!blocks.length) return toast('There’s nothing here to read aloud.');
      on = true; playing = true;
      const id = ++session;
      label(); drawPlay();
      document.documentElement.classList.add('talking');
      const from = Math.max(0, blocks.findIndex((b) => b.el.getBoundingClientRect().bottom > 90));
      const items = blocks.flatMap((b, block) => pieces(b.text).map((text) => ({ block, text })));
      try { await call('tts.start', { ...prefs(), session: id, title, at: from, items }); } catch (e) { if (id === session) { ended(); toast(e.message); } }
    },
    // The page was redrawn: find the same paragraphs again, or stop if they changed.
    rebind() {
      if (!on) return;
      const now = collect();
      if (now.length !== blocks.length || now.some((b, i) => b.text !== blocks[i].text)) return stop();
      blocks = now;
      if (at >= 0) blocks[at]?.el.classList.add('speaking');
    },
    event(v) {
      if (!on || v.session !== session) return;
      if (v.type === 'stopped') { ended(); if (v.error) toast(v.error); return; }
      if (v.playing !== playing) { playing = v.playing; drawPlay(); }
      if (v.block !== at) { at = v.block; mark(at); }
    },
  };
}
