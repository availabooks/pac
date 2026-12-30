/**
 * The notes file (spec: Notes file): a book's highlights and notes, for the student to carry between sites that show the
 * same book. Made and read only in the browser. It holds nothing about the student, the course or the site, and a reader
 * takes only the fields named here, so a file can't bring an identifier in or carry one out.
 */
import { tidy } from './anchor.js';

export const FORMAT = 'pac-notes/1';
export const COLORS = ['yellow', 'green', 'blue', 'pink', 'purple'];
export const MAX_BYTES = 10_000_000;
const MAX_NOTES = 10_000;
const LIMITS = { quote: 200_000, prefix: 200, suffix: 200, text: 200_000, set: 200 };

/**
 * @param {{ book_id: string, edition?: string }} book
 * @param {{ chapter: number, notes: any[] }[]} rows as storage.js keeps them; chapter 0 is a note whose chapter isn't known
 */
export function writeNotesFile({ book_id, edition }, rows) {
  const notes = rows.flatMap(({ chapter, notes }) => notes.map((n) => ({
    ...(chapter ? { chapter } : {}),
    quote: tidy(n.quote).trim(), prefix: tidy(n.prefix), suffix: tidy(n.suffix), text: n.body,
    color: n.color ?? 'yellow', ...(n.set ? { set: n.set } : {}), created: n.created,
  })));
  return JSON.stringify({ format: FORMAT, book_id, ...(edition ? { edition } : {}), notes }, null, 1);
}

/**
 * Reads a notes file. Throws an error whose code says why the whole file can't be used; a single note that can't be is
 * counted in `unreadable`.
 * @param {string} text @param {string} bookId
 * @returns {{ rows: Map<number, any[]>, unreadable: number }} notes by chapter, in the shape annotate.js keeps, without IDs
 */
export function readNotesFile(text, bookId) {
  const fail = (code) => { throw Object.assign(new Error(code), { code }); };
  let file;
  try { file = JSON.parse(text.replace(/^\uFEFF/, '')); } catch { fail('not_notes'); }
  if (file?.format !== FORMAT || !Array.isArray(file.notes) || file.notes.length > MAX_NOTES) fail('not_notes');
  if (file.book_id !== bookId) fail('other_book');
  const rows = new Map();
  let unreadable = 0;
  for (const n of file.notes) {
    const field = (k) => n[k] ?? '';
    const ok = n && typeof n === 'object' && Object.entries(LIMITS).every(([k, max]) => typeof field(k) === 'string' && field(k).length <= max)
      && (n.chapter === undefined || (Number.isInteger(n.chapter) && n.chapter > 0 && n.chapter < 10_000)) && (field('quote').trim() || field('text').trim());
    if (!ok) { unreadable++; continue; }
    const chapter = n.chapter ?? 0;
    rows.set(chapter, [...(rows.get(chapter) ?? []), {
      quote: tidy(field('quote')).trim(), start: 0, prefix: tidy(field('prefix')), suffix: tidy(field('suffix')), body: field('text'),
      created: /^\d{4}-\d{2}-\d{2}$/.test(n.created) ? n.created : new Date().toISOString().slice(0, 10),
      ...(COLORS.includes(n.color) && n.color !== 'yellow' ? { color: n.color } : {}), ...(field('set').trim() ? { set: field('set').trim() } : {}),
    }]);
  }
  return { rows, unreadable };
}

// Two copies of a book may space their text differently, so spaces don't count; a few characters each side tell a repeated phrase apart.
const close = (s) => s.replace(/\s+/g, '');
const content = (n) => JSON.stringify([close(n.quote), close(n.body), n.quote ? close(n.prefix).slice(-8) : '', n.quote ? close(n.suffix).slice(0, 8) : '']);

/** The notes in `incoming` that a chapter doesn't have yet, each with a new ID. */
export function newNotes(existing, incoming) {
  const seen = new Set(existing.map(content));
  return incoming.filter((n) => { const key = content(n); return !seen.has(key) && seen.add(key); }).map((n) => ({ id: crypto.randomUUID(), ...n }));
}
