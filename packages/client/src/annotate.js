/**
 * Highlights and notes. The client reaches into the chapter's frame to read what the student selected and to mark it;
 * the frame itself still runs no scripts. Notes stay in this browser (storage.js) and are never sent anywhere.
 */
import { h } from './dom.js';
import { S } from './strings.js';

const CONTEXT = 32;

/** The chapter's text nodes with their offsets in its whole text. Hosts the client adds after links are left out. */
function textModel(body) {
  const walker = body.ownerDocument.createTreeWalker(body, 4 /* text */);
  const nodes = [];
  let text = '';
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement.closest('[data-added], style')) continue;
    nodes.push({ node: n, start: text.length });
    text += n.data;
  }
  return { text, nodes };
}

/**
 * Where a note's words are in the text: at its stored place, or else the same words with the most similar surroundings
 * (a newer edition moves them). Null when the words are gone; the note is then listed without a place.
 * @param {string} text @param {{ quote: string, start: number, prefix: string, suffix: string }} note
 */
export function locate(text, note) {
  if (!note.quote) return null;
  if (text.startsWith(note.quote, note.start)) return note.start;
  const same = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
  const back = (s) => [...s].reverse().join('');
  let best = null;
  for (let at = text.indexOf(note.quote); at !== -1; at = text.indexOf(note.quote, at + 1)) {
    const end = at + note.quote.length;
    const score = same(back(note.prefix), back(text.slice(Math.max(0, at - CONTEXT), at))) + same(note.suffix, text.slice(end, end + CONTEXT));
    if (!best || score > best.score) best = { at, score };
  }
  return best?.at ?? null;
}

/** The selected part of the chapter, as a note's place, or null. */
function selected(frame) {
  const doc = frame.contentDocument;
  const sel = doc?.getSelection();
  if (!sel?.rangeCount || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  const { text, nodes } = textModel(doc.body);
  let start = null, end = null;
  for (const { node, start: at } of nodes) {
    if (!range.intersectsNode(node)) continue;
    const from = node === range.startContainer ? range.startOffset : 0;
    const to = node === range.endContainer ? range.endOffset : node.length;
    if (to <= from) continue;
    start ??= at + from;
    end = at + to;
  }
  if (start === null) return null;
  while (start < end && /\s/.test(text[start])) start++;
  while (end > start && /\s/.test(text[end - 1])) end--;
  if (start === end) return null;
  return { quote: text.slice(start, end), start, prefix: text.slice(Math.max(0, start - CONTEXT), start), suffix: text.slice(end, end + CONTEXT) };
}

function paint(frame, notes) {
  const doc = frame.contentDocument;
  for (const m of doc.querySelectorAll('mark[data-note]')) { const p = m.parentNode; m.replaceWith(...m.childNodes); p.normalize(); }
  for (const note of notes) {
    const { text, nodes } = textModel(doc.body);
    const at = locate(text, note);
    if (at === null) continue;
    const end = at + note.quote.length;
    for (const { node, start } of nodes) {
      const from = Math.max(at - start, 0), to = Math.min(end - start, node.length);
      if (to <= from || !node.data.slice(from, to).trim()) continue;
      const part = from > 0 ? node.splitText(from) : node;
      if (to - from < part.length) part.splitText(to - from);
      const mark = doc.createElement('mark');
      mark.dataset.note = note.id;
      part.replaceWith(mark);
      mark.append(part);
    }
  }
}

/**
 * The buttons above the chapter and the list of notes below it.
 * @param {HTMLIFrameElement} frame
 * @param {{ get: () => Promise<any[]>, put: (notes: any[]) => Promise<void> }} store this chapter's notes
 */
export function annotator(frame, store) {
  let notes = [], last = null, loaded = false;
  const status = h('span', { class: 'muted', role: 'status' });
  const list = h('section', { class: 'notes', 'aria-label': S.notes });

  // A tap on a button can clear the selection first (phones), and not every browser reports selections in a frame
  // without scripts. So the client looks a few times a second and keeps the last one briefly.
  const timer = setInterval(() => {
    if (!frame.isConnected) return clearInterval(timer);
    const s = selected(frame);
    if (s) last = { place: s, at: Date.now() };
  }, 250);

  const save = async () => {
    try { await store.put(notes); } catch { status.textContent = S.notesNotSaved; }
  };
  const marks = (id) => frame.contentDocument.querySelectorAll(`mark[data-note="${id}"]`);

  function render(focusId) {
    paint(frame, notes);
    list.replaceChildren(...(notes.length ? [h('h2', {}, S.notes), h('ul', {}, notes.map((note) => {
      const box = /** @type {HTMLTextAreaElement} */ (h('textarea', { rows: '2', maxlength: '5000', 'aria-label': note.quote ? S.noteOn(note.quote.slice(0, 60)) : S.chapterNote,
        placeholder: S.notePlaceholder, oninput: () => { note.body = box.value; save(); } }));
      box.value = note.body;
      const placed = note.quote && marks(note.id).length > 0;
      const item = h('li', {}, note.quote ? h('blockquote', {}, note.quote) : h('p', { class: 'muted' }, S.chapterNote),
        note.quote && !placed && h('p', { class: 'muted' }, S.noteMoved), box,
        h('div', { class: 'actions' },
          placed && h('button', { onclick: () => marks(note.id)[0].scrollIntoView({ block: 'center' }) }, S.showInChapter),
          h('button', { onclick: () => { notes = notes.filter((n) => n !== note); render(); save(); status.textContent = S.noteDeleted; } }, S.deleteNote)));
      if (note.id === focusId) queueMicrotask(() => box.focus());
      return item;
    }))] : []));
  }

  const add = (withNote) => {
    if (!loaded) return; // or this would replace the saved notes
    const place = selected(frame) ?? (last && Date.now() - last.at < 3000 ? last.place : null);
    if (!place && !withNote) { status.textContent = S.selectFirst; return; }
    const note = { id: crypto.randomUUID(), quote: '', start: 0, prefix: '', suffix: '', ...place, body: '', created: new Date().toISOString().slice(0, 10) };
    notes = [...notes, note].sort((a, b) => a.start - b.start);
    last = null;
    frame.contentDocument.getSelection()?.removeAllRanges();
    status.textContent = withNote ? '' : S.highlighted;
    render(withNote ? note.id : undefined);
    save();
  };

  const ready = async () => {
    try { notes = await store.get(); loaded = true; render(); } catch { status.textContent = S.notesNotSaved; }
  };
  frame.addEventListener('load', ready, { once: true });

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
