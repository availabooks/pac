/**
 * Items drawn by the client itself (spec: Item API): the four kinds, prompts in the Markdown subset, inline images
 * and recordings. Nothing here fetches anything: images are data URLs and recordings are played from memory.
 * The same drawing serves vendor assessments (option C) and, later, practice sets.
 */
import { fromB64u } from '@pacport/core';
import { h } from './dom.js';
import { S } from './strings.js';

export const KINDS = ['choice', 'multi_choice', 'numeric', 'short'];
/** The published size limits: an inline image, and a recording, in bytes once decoded. */
export const MAX_IMAGE_BYTES = 262_144;
export const MAX_AUDIO_BYTES = 1_048_576;
export const AUDIO_TYPES = ['audio/mpeg', 'audio/mp4'];

const isText = (s, max) => typeof s === 'string' && s.length > 0 && s.length <= max;
const decodedSize = (b64) => Math.floor((b64.replace(/=+$/, '').length * 3) / 4);

/** A recording as the spec defines it, or null if it isn't one. */
export function checkClip(c) {
  if (!c || !AUDIO_TYPES.includes(c.media_type) || typeof c.data !== 'string' || !/^[A-Za-z0-9+/_-]+=*$/.test(c.data)) return null;
  return decodedSize(c.data) <= MAX_AUDIO_BYTES ? { media_type: c.media_type, data: c.data } : null;
}

/**
 * Checks items from a vendor and keeps only the fields the client draws. Throws on anything it can't draw.
 * @returns {{ id: string, kind: string, prompt: string, choices?: string[], max_length?: number, audio?: any, choice_audio?: any[] }[]}
 */
export function checkItems(items) {
  if (!Array.isArray(items) || items.length === 0 || items.length > 200) throw new Error('invalid_items');
  const ids = new Set();
  return items.map((it) => {
    if (!isText(it?.id, 64) || ids.has(it.id) || !KINDS.includes(it.kind) || !isText(it.prompt, 20_000)) throw new Error('invalid_items');
    ids.add(it.id);
    const out = { id: it.id, kind: it.kind, prompt: it.prompt };
    if (it.kind === 'choice' || it.kind === 'multi_choice') {
      if (!Array.isArray(it.choices) || it.choices.length < 2 || it.choices.length > 26 || !it.choices.every((c) => isText(c, 2000))) throw new Error('invalid_items');
      out.choices = it.choices;
      if (Array.isArray(it.choice_audio) && it.choice_audio.length === it.choices.length) out.choice_audio = it.choice_audio.map((c) => (c == null ? null : checkClip(c)));
    }
    if (it.kind === 'short') out.max_length = Number.isInteger(it.max_length) && it.max_length > 0 && it.max_length <= 40 ? it.max_length : 40;
    if (it.audio != null) out.audio = checkClip(it.audio);
    return out;
  });
}

// ---- The Markdown subset: paragraphs, line breaks, **bold**, *italic* or _italic_, `code`, and inline images.
// Links, HTML and remote images stay as plain text.
const INLINE = /\*\*([^*\n]+)\*\*|\*([^*\n]+)\*|_([^_\n]+)_|`([^`\n]+)`|!\[([^\]\n]*)\]\((data:image\/(?:png|jpeg|gif|webp);base64,[A-Za-z0-9+/]+=*)\)/g;

/** @returns {{ t: 'text' | 'b' | 'i' | 'code' | 'img' | 'br', v?: string, alt?: string }[][]} paragraphs of runs */
export function parseRich(text) {
  return String(text).split(/\n{2,}/).map((para) => {
    const runs = [];
    const lines = para.split('\n');
    lines.forEach((line, n) => {
      if (n) runs.push({ t: 'br' });
      let at = 0;
      for (const m of line.matchAll(INLINE)) {
        if (m.index > at) runs.push({ t: 'text', v: line.slice(at, m.index) });
        if (m[1] != null) runs.push({ t: 'b', v: m[1] });
        else if (m[2] != null) runs.push({ t: 'i', v: m[2] });
        else if (m[3] != null) runs.push({ t: 'i', v: m[3] });
        else if (m[4] != null) runs.push({ t: 'code', v: m[4] });
        else if (decodedSize(m[6].slice(m[6].indexOf(',') + 1)) <= MAX_IMAGE_BYTES) runs.push({ t: 'img', v: m[6], alt: m[5] });
        else runs.push({ t: 'text', v: m[5] });
        at = m.index + m[0].length;
      }
      if (at < line.length) runs.push({ t: 'text', v: line.slice(at) });
    });
    return runs;
  }).filter((p) => p.length);
}

const run = (r) => (r.t === 'text' ? r.v : r.t === 'br' ? h('br') : r.t === 'img' ? h('img', { src: r.v, alt: r.alt ?? '' })
  : h(r.t === 'b' ? 'strong' : r.t === 'i' ? 'em' : 'code', {}, r.v));
/** Inline content only (for legends and labels): paragraphs are joined by line breaks. */
const richInline = (text) => parseRich(text).flatMap((p, i) => [i ? h('br') : null, ...p.map(run)]);

// ---- Recordings: one at a time, from memory, only when the student asks; nothing records that they were played.
let current = null;
function play(clip) {
  current?.stop();
  const bytes = fromB64u(clip.data.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''));
  const url = URL.createObjectURL(new Blob([/** @type {BlobPart} */ (bytes)], { type: clip.media_type }));
  const audio = new Audio(url);
  const stop = () => { audio.pause(); URL.revokeObjectURL(url); if (current?.audio === audio) current = null; };
  current = { audio, stop };
  audio.addEventListener('ended', stop);
  audio.play().catch(stop);
}
const listenButton = (clip, label) => clip && h('button', { type: 'button', class: 'listen', 'aria-label': label, title: label, onclick: () => play(clip) }, '🔊');

/**
 * The items as one form. onSubmit gets the answers ({ id, value }[]) and says whether they were taken.
 * @param {ReturnType<typeof checkItems>} items
 * @param {(answers: { id: string, value: any }[]) => Promise<boolean>} onSubmit
 */
export function itemsForm(items, onSubmit) {
  const fields = items.map((it, i) => {
    const name = `item-${i}`;
    const legend = h('legend', {}, `${i + 1}. `, richInline(it.prompt), ' ', listenButton(it.audio, S.listenQuestion));
    if (it.kind === 'choice' || it.kind === 'multi_choice') {
      return h('fieldset', { class: 'item' }, legend, it.choices.map((c, j) => h('label', { class: 'opt' },
        h('input', { type: it.kind === 'choice' ? 'radio' : 'checkbox', name, value: String(j), required: it.kind === 'choice' }), ' ', richInline(c),
        ' ', listenButton(it.choice_audio?.[j], S.listenChoice(j + 1)))));
    }
    if (it.kind === 'numeric') return h('fieldset', { class: 'item' }, legend, h('input', { type: 'text', inputmode: 'decimal', name, required: true, autocomplete: 'off', pattern: '\\s*-?[0-9]*[.,]?[0-9]+\\s*', 'aria-label': S.yourAnswer }));
    return h('fieldset', { class: 'item' }, legend, h('input', { type: 'text', name, maxlength: String(it.max_length), required: true, autocomplete: 'off', spellcheck: 'false', 'aria-label': S.yourAnswer }));
  });
  const status = h('p', { role: 'status', class: 'status' });
  const button = /** @type {HTMLButtonElement} */ (h('button', { type: 'submit', class: 'primary' }, S.submit));
  const form = /** @type {HTMLFormElement} */ (h('form', { class: 'items', onsubmit: async (e) => {
    e.preventDefault();
    current?.stop();
    const answers = items.map((it, i) => {
      const inputs = /** @type {HTMLInputElement[]} */ ([...form.querySelectorAll(`input[name="item-${i}"]`)]);
      if (it.kind === 'multi_choice') return { id: it.id, value: inputs.filter((x) => x.checked).map((x) => Number(x.value)) };
      if (it.kind === 'choice') return { id: it.id, value: Number(inputs.find((x) => x.checked)?.value) };
      if (it.kind === 'numeric') return { id: it.id, value: Number(inputs[0].value.trim().replace(',', '.')) };
      return { id: it.id, value: inputs[0].value.trim() };
    });
    button.disabled = true;
    status.textContent = S.sending;
    if (await onSubmit(answers)) {
      for (const el of form.querySelectorAll('input, button')) /** @type {HTMLInputElement} */ (el).disabled = true;
      status.textContent = '';
    } else {
      button.disabled = false;
      status.textContent = S.answersFailed;
    }
  } }, fields, h('div', { class: 'actions' }, button), status));
  return form;
}
