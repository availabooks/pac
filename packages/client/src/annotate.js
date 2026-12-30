/**
 * Highlights and notes. The client reaches into the chapter's frames to read what the student selected and to mark it;
 * the frames themselves still run no scripts. Notes stay in this browser (storage.js) and are never sent anywhere.
 */
import { CONTEXT, locate, tidy } from './anchor.js';
import { h } from './dom.js';
import { S } from './strings.js';

const BLOCK = 'address, article, aside, blockquote, body, dd, div, dl, dt, figcaption, figure, footer, h1, h2, h3, h4, h5, h6, header, li, ol, p, pre, section, table, td, th, tr, ul';

/**
 * The chapter's tidied text (anchor.js) and, for each character, the text node and offset it came from, across its
 * frames in order: a chapter split around assessments reads the same as a whole one. Hosts the client adds after links
 * are left out.
 */
function textModel(frames) {
  /** @type {{ node: Text, offset: number }[]} */
  const points = [];
  let text = '', space = null, block = null;
  for (const { contentDocument: doc } of frames) {
    const walker = doc.createTreeWalker(doc.body, 4 /* text */);
    for (let n = /** @type {Text} */ (walker.nextNode()); n; n = /** @type {Text} */ (walker.nextNode())) {
      if (n.parentElement.closest('[data-added], style')) continue;
      const own = n.parentElement.closest(BLOCK);
      for (let i = 0; i < n.length; i++) {
        if (/\s/.test(n.data[i])) { space ??= { node: n, offset: i }; continue; }
        if (text && (space || own !== block)) { text += ' '; points.push(space ?? { node: n, offset: i }); }
        block = own;
        space = null;
        text += n.data[i];
        points.push({ node: n, offset: i });
      }
    }
  }
  return { text, points };
}

/** What is selected in one of the chapter's frames, as a note's place in the whole chapter, or null. */
function selected(frames, frame) {
  if (frames.some((f) => !f.contentDocument?.body)) return null;
  const sel = frame.contentDocument.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const { text, points } = textModel(frames);
  let start = -1, end = -1, last = null, from = 0, to = 0;
  points.forEach(({ node, offset }, i) => {
    if (node !== last) {
      last = node;
      const here = node.ownerDocument === frame.contentDocument && range.intersectsNode(node);
      from = here && node === range.startContainer ? range.startOffset : 0;
      to = !here ? 0 : node === range.endContainer ? range.endOffset : node.length;
    }
    if (offset < from || offset >= to) return;
    if (start === -1) start = i;
    end = i + 1;
  });
  if (start === -1) return null;
  while (start < end && text[start] === ' ') start++;
  while (end > start && text[end - 1] === ' ') end--;
  if (start === end) return null;
  return { quote: text.slice(start, end), start, prefix: text.slice(Math.max(0, start - CONTEXT), start), suffix: text.slice(end, end + CONTEXT) };
}

/** Where each note was last found, and in what text: looking for words that are gone takes a while. */
const found = new WeakMap();

/** Marks the notes in the chapter. @returns {Set<string>} the notes whose words have changed since they were made */
function paint(frames, notes) {
  for (const m of frames.flatMap((f) => [...f.contentDocument.querySelectorAll('mark[data-note]')])) { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); }
  const { text, points } = textModel(frames);
  /** @type {Map<Text, { note: any, from: number, to: number }[]>} */
  const spans = new Map();
  const changed = new Set();
  for (const note of notes) {
    if (!note.quote) continue;
    if (found.get(note)?.text !== text) found.set(note, { text, at: locate(text, note) });
    const { at } = found.get(note);
    if (!at) continue;
    note.start = at.start;
    if (text.slice(at.start, at.end) !== tidy(note.quote).trim()) changed.add(note.id);
    let span = null, last = null;
    for (const { node, offset } of points.slice(at.start, at.end)) {
      if (node !== last) { last = node; span = { note, from: offset, to: 0 }; spans.set(node, [...(spans.get(node) ?? []), span]); }
      span.to = offset + 1;
    }
  }
  for (const [node, list] of spans) {
    const cuts = [...new Set([0, node.length, ...list.flatMap((s) => [s.from, s.to])])].sort((a, b) => a - b);
    for (let i = cuts.length - 2; i >= 0; i--) { // from the end, so the node keeps its earlier offsets
      const over = list.filter((s) => s.from <= cuts[i] && s.to >= cuts[i + 1]);
      const part = cuts[i] > 0 ? node.splitText(cuts[i]) : node;
      if (!part.data.trim()) continue;
      for (const { note } of over) { // the newest note's mark is the innermost, so its colour shows
        const mark = part.ownerDocument.createElement('mark');
        mark.dataset.note = note.id;
        if (note.color) mark.dataset.color = note.color;
        part.replaceWith(mark);
        mark.append(part);
      }
    }
  }
  return changed;
}

/**
 * The buttons above the chapter and the list of notes below it.
 * @param {HTMLIFrameElement[]} frames the chapter's parts, in order
 * @param {{ get: () => Promise<any[]>, put: (notes: any[]) => Promise<void> }} store this chapter's notes
 * @param {(frame: HTMLIFrameElement, el: Element) => void} reveal brings something in a part into view
 */
export function annotator(frames, store, reveal) {
  let notes = [], last = null, loaded = false;
  const status = h('span', { class: 'muted', role: 'status' });
  const list = h('section', { class: 'notes', 'aria-label': S.notes });

  // A tap on a button can clear the selection first (phones), and not every browser reports selections in a frame
  // without scripts. So the client looks a few times a second and keeps the last one briefly.
  // Each part can hold a selection of its own, so a new one clears the others.
  const seen = new Map();
  const look = () => {
    let current = null;
    for (const frame of frames) {
      const place = selected(frames, frame);
      const key = place && `${place.start} ${place.quote.length}`;
      if (key && (!current || key !== seen.get(frame))) current = { frame, place };
      seen.set(frame, key);
    }
    if (current) for (const f of frames) if (f !== current.frame) f.contentDocument.getSelection()?.removeAllRanges();
    if (current) last = { place: current.place, at: Date.now() };
    return current?.place ?? null;
  };
  const timer = setInterval(() => (frames[0].isConnected ? look() : clearInterval(timer)), 250);

  const save = async () => {
    try { await store.put(notes); } catch { status.textContent = S.notesNotSaved; }
  };
  const marks = (id) => frames.flatMap((frame) => [...frame.contentDocument.querySelectorAll(`mark[data-note="${id}"]`)].map((el) => ({ frame, el })));

  function render(focusId) {
    const changed = paint(frames, notes);
    notes.sort((a, b) => a.start - b.start);
    list.replaceChildren(...(notes.length ? [h('h2', {}, S.notes), h('ul', {}, notes.map((note) => {
      const box = /** @type {HTMLTextAreaElement} */ (h('textarea', { rows: '2', maxlength: '5000', 'aria-label': note.quote ? S.noteOn(note.quote.slice(0, 60)) : S.chapterNote,
        placeholder: S.notePlaceholder, oninput: () => { note.body = box.value; save(); } }));
      box.value = note.body;
      const placed = note.quote && marks(note.id).length > 0;
      const item = h('li', {}, note.quote ? h('blockquote', { 'data-color': note.color }, note.quote) : h('p', { class: 'muted' }, S.chapterNote),
        note.quote && !placed && h('p', { class: 'muted' }, S.noteMoved), changed.has(note.id) && h('p', { class: 'muted' }, S.noteChanged), note.set && h('p', { class: 'muted' }, S.fromSet(note.set)), box,
        h('div', { class: 'actions' },
          placed && h('button', { onclick: () => { const [m] = marks(note.id); reveal(m.frame, m.el); } }, S.showInChapter),
          h('button', { onclick: () => { notes = notes.filter((n) => n !== note); render(); save(); status.textContent = S.noteDeleted; } }, S.deleteNote)));
      if (note.id === focusId) queueMicrotask(() => box.focus());
      return item;
    }))] : []));
  }

  const add = (withNote) => {
    if (!loaded) return; // or this would replace the saved notes
    const place = look() ?? (last && Date.now() - last.at < 3000 ? last.place : null);
    if (!place && !withNote) { status.textContent = S.selectFirst; return; }
    const note = { id: crypto.randomUUID(), quote: '', start: 0, prefix: '', suffix: '', ...place, body: '', created: new Date().toISOString().slice(0, 10) };
    notes = [...notes, note];
    last = null;
    for (const f of frames) f.contentDocument.getSelection()?.removeAllRanges();
    status.textContent = withNote ? '' : S.highlighted;
    render(withNote ? note.id : undefined);
    save();
  };

  const ready = async () => {
    try { notes = await store.get(); loaded = true; render(); } catch { status.textContent = S.notesNotSaved; }
  };
  Promise.all(frames.map((f) => new Promise((resolve) => f.addEventListener('load', resolve, { once: true })))).then(ready);

  return {
    tools: h('div', { class: 'note-tools', role: 'group', 'aria-label': S.notes },
      h('button', { onclick: () => add(false) }, S.highlight), h('button', { onclick: () => add(true) }, S.addNote), status),
    list,
  };
}

/** A course's notes as a text file a person can read. @param {{ title: string, notes: any[] }[]} chapters */
export function notesText(title, chapters) {
  return [`# ${title}`, ...chapters.flatMap((c) => [`\n## ${c.title}`, ...c.notes.map((n) => [n.quote && `\n> ${n.quote.replace(/\s+/g, ' ')}`, n.body && `\n${n.body}`].filter(Boolean).join('\n'))])].join('\n') + '\n';
}
