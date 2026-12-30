/**
 * Narration: plays a chapter's clips in order, each checked against the signed manifest before it is played.
 * The chapter's frames run no scripts, so the passage being read is marked by moving its frame to that passage's id; the
 * frame's own `:target` style does the rest.
 */
import { h } from './dom.js';
import { S } from './strings.js';

const SPEEDS = [0.75, 1, 1.25, 1.5, 1.75, 2];

/** A moment of silence as a WAV file. */
function silence() {
  const b = new DataView(new ArrayBuffer(844));
  const text = (at, s) => [...s].forEach((c, i) => b.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); b.setUint32(4, 836, true); text(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 1, true);
  b.setUint32(24, 8000, true); b.setUint32(28, 16000, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true); text(36, 'data'); b.setUint32(40, 800, true);
  return new Blob([b.buffer], { type: 'audio/wav' });
}

/**
 * The player's controls. Taking them off the page stops the sound.
 * @param {{ id: string, path: string, frame: HTMLIFrameElement }[]} clips in reading order
 * @param {(path: string) => Promise<{ bytes: Uint8Array, type: string }>} load gives a clip only once its hash is checked
 * @param {(frame: HTMLIFrameElement, el: Element | null) => void} [reveal] brings a passage into view, when its frame can't scroll
 */
export function narrationPlayer(clips, load, reveal) {
  const audio = /** @type {HTMLAudioElement} */ (h('audio'));
  let index = 0, loaded = -1, playing = false, turn = 0, allowed = false;

  // Only the current clip and the one after it are kept in memory.
  const urls = new Map();
  const urlFor = (i) => {
    if (!urls.has(i)) {
      const p = load(clips[i].path).then(({ bytes, type }) => URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type })));
      urls.set(i, p);
      p.catch(() => urls.delete(i));
    }
    return urls.get(i);
  };
  const release = (keep) => {
    for (const [i, p] of urls) if (!keep.includes(i)) { urls.delete(i); p.then(URL.revokeObjectURL, () => {}); }
  };

  const status = h('span', { class: 'muted' });
  const toggle = h('button', { class: 'primary', onclick: () => (playing ? pause() : play()) });
  const speed = /** @type {HTMLSelectElement} */ (h('select', { id: 'speed', autocomplete: 'off', onchange: () => setSpeed() },
    SPEEDS.map((s) => h('option', { value: String(s), selected: s === 1 }, `${s}×`))));
  const setSpeed = () => { audio.defaultPlaybackRate = audio.playbackRate = Number(speed.value); };
  const render = (note) => {
    toggle.textContent = playing ? S.pause : S.listen;
    status.textContent = note ?? S.passage(index + 1, clips.length);
  };
  let marked = null;
  const mark = () => {
    const { frame, id } = clips[index];
    if (marked && marked !== frame) marked.contentWindow?.location.replace('about:srcdoc#');
    marked = frame;
    frame.contentWindow?.location.replace(`about:srcdoc#${id}`);
    reveal?.(frame, frame.contentDocument?.getElementById(id) ?? null);
  };

  function pause(note) {
    turn++;
    playing = false;
    audio.pause();
    render(note);
  }

  async function play() {
    const mine = ++turn;
    playing = true;
    render();
    mark();
    // Some browsers (Safari) allow sound only if it starts during the click itself, before a clip can be fetched.
    if (!allowed) {
      allowed = true;
      const quiet = URL.createObjectURL(silence());
      audio.src = quiet;
      audio.play().catch(() => {}).finally(() => URL.revokeObjectURL(quiet));
    }
    try {
      if (loaded !== index) {
        const url = await urlFor(index);
        if (mine !== turn || !audio.isConnected) return;
        audio.src = url;
        loaded = index;
        setSpeed();
      }
      release([index, index + 1]);
      await audio.play();
      if (index + 1 < clips.length) urlFor(index + 1).catch(() => {});
    } catch {
      if (mine === turn && audio.isConnected) { loaded = -1; pause(S.audioFailed); }
    }
  }

  const skip = (by) => {
    index = Math.min(Math.max(index + by, 0), clips.length - 1);
    loaded = -1;
    audio.pause(); // the last passage must not talk on while this one is fetched
    if (playing) play();
    else { render(); mark(); }
  };
  audio.addEventListener('ended', () => {
    if (!playing || loaded !== index) return;
    if (index + 1 < clips.length) skip(1);
    else { index = 0; loaded = -1; pause(); }
  });

  render();
  return h('div', { class: 'narration', role: 'group', 'aria-label': S.narration, 'aria-live': 'off' }, audio,
    h('button', { 'aria-label': S.previousPassage, title: S.previousPassage, onclick: () => skip(-1) }, '«'), toggle,
    h('button', { 'aria-label': S.nextPassage, title: S.nextPassage, onclick: () => skip(1) }, '»'),
    h('label', { for: 'speed', class: 'visually-hidden' }, S.speed), speed, status);
}
