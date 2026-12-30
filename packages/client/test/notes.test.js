import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { validate } from '@pacport/conformance/schemas';
import { locate } from '../src/anchor.js';
import { notesText } from '../src/annotate.js';
import { newNotes, readNotesFile, writeNotesFile } from '../src/notes-file.js';
import { chapterNotes, deviceMode } from '../src/storage.js';

const note = (quote, start, prefix = '', suffix = '') => ({ quote, start, prefix, suffix });

it('finds a note at its place, and by its surroundings when the text has moved', () => {
  expect(locate('a fox and a dog', note('dog', 12))).toEqual({ start: 12, end: 15 });
  expect(locate('New. The red fox ran. The old fox sat.', note('fox', 26, 'The old ', ' sat'))).toEqual({ start: 30, end: 33 });
  expect(locate('Nothing here', note('fox', 0))).toBe(null);
  expect(locate('Chapter note', note('', 0))).toBe(null);
});

const at = (text, n) => { const p = locate(text, n); return p && text.slice(p.start, p.end); };

it('finds a note whose quote was spaced differently, or crossed paragraphs', () => {
  expect(at('One end. Two start here.', note('end.\n  Two\nstart', 0, 'One ', ' here.'))).toBe('end. Two start');
});

it('finds a note whose own words were edited, and gives up when too few are left', () => {
  const was = note('normalization splits wide tables into narrower related tables', 0, 'As the last chapter said, ', ' and so on, as shown below.');
  expect(at('As the last chapter said, normalization divides a wide table and so on, as shown below.', was)).toBe('normalization divides a wide table');
  expect(at('New start: normalization splits broad tables into narrower related tables. New end.', was)).toBe('normalization splits broad tables into narrower related tables');
  expect(at('Tables and chairs were related to nothing in this chapter at all.', was)).toBe(null);
  expect(at('A few data points.', note('data', 0, 'the stored ', ' was lost'))).toBe(null);
});

const book = { book_id: 'b1', edition: '1' };
const saved = { id: 'x1', quote: 'a\n fox', start: 9, prefix: 'The ', suffix: ' ran', body: '<b>Mine</b>', created: '2026-12-01', color: 'green', set: 'Exam' };
const file = (notes, extra = {}) => JSON.stringify({ format: 'pac-notes/1', book_id: 'b1', notes, ...extra });

it('writes a notes file that holds the notes and nothing else', () => {
  const text = writeNotesFile(book, [{ lookupId: 'SECRET', chapter: 2, notes: [saved] }, { chapter: 0, notes: [{ ...saved, set: undefined, color: undefined }] }]);
  expect(validate('notes-file', JSON.parse(text))).toEqual([]);
  expect(JSON.parse(text)).toEqual({ format: 'pac-notes/1', book_id: 'b1', edition: '1', notes: [
    { chapter: 2, quote: 'a fox', prefix: 'The ', suffix: ' ran', text: '<b>Mine</b>', color: 'green', set: 'Exam', created: '2026-12-01' },
    { quote: 'a fox', prefix: 'The ', suffix: ' ran', text: '<b>Mine</b>', color: 'yellow', created: '2026-12-01' }] });
});

it('reads its own file back, with new IDs, and adds nothing the second time', () => {
  const { rows, unreadable } = readNotesFile(writeNotesFile(book, [{ chapter: 2, notes: [saved, { ...saved, prefix: 'Another ', id: 'x2' }] }]), 'b1');
  expect([[...rows.keys()], unreadable]).toEqual([[2], 0]);
  const added = newNotes([], rows.get(2));
  expect(added).toHaveLength(2);
  expect(added[0]).toMatchObject({ quote: 'a fox', body: '<b>Mine</b>', color: 'green', set: 'Exam' });
  expect(added[0].id).not.toBe('x1');
  expect(newNotes(added, rows.get(2))).toEqual([]);
  expect(newNotes([saved], rows.get(2))).toHaveLength(1);
});

it('refuses a file that is damaged or for another book', () => {
  const code = (text) => { try { readNotesFile(text, 'b1'); } catch (e) { return e.code; } };
  for (const text of ['', '{', 'null', '[]', '{"format":"pac-notes/1"}', file([]).replace('/1', '/2'), file([]).slice(0, -3)]) expect(code(text)).toBe('not_notes');
  expect(code(file([], { book_id: 'b2' }))).toBe('other_book');
});

it('takes only the fields it knows, and counts the notes it cannot read', () => {
  const { rows, unreadable } = readNotesFile(file([null, 5, {}, { text: 7 }, { chapter: 'x', text: 'a' }, { chapter: -1, text: 'a' }, { text: 'x'.repeat(200_001) },
    { chapter: 1, text: 'Kept', id: 'tracker', color: 'url(x)', created: 'yesterday', account: 'me' }, { text: 'No chapter' }], { reader: 'me' }), 'b1');
  expect(unreadable).toBe(7);
  expect(Object.keys(rows.get(1)[0]).sort()).toEqual(['body', 'created', 'prefix', 'quote', 'start', 'suffix']);
  expect(rows.get(1)[0].created).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  expect(rows.get(0)[0].body).toBe('No chapter');
});

it('writes notes out as readable text', () => {
  expect(notesText('Book', [{ title: 'One', notes: [{ quote: 'a\n fox', body: 'Mine' }, { quote: '', body: 'Whole chapter' }] }])).toBe('# Book\n\n## One\n\n> a fox\n\nMine\n\nWhole chapter\n');
});

beforeEach(() => { const store = () => { const m = new Map(); return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) }; }; vi.stubGlobal('localStorage', store()); vi.stubGlobal('sessionStorage', store()); });
afterEach(() => vi.unstubAllGlobals());

it('keeps notes only for the session on a shared device, and apart for each course', async () => {
  deviceMode.set('shared');
  await chapterNotes.put('a', 'b1', 1, [note('x', 0)]);
  await chapterNotes.put('c', 'b1', 1, [note('y', 0)]);
  expect((await chapterNotes.get('a', 'b1', 1))[0].quote).toBe('x');
  await chapterNotes.remove('a');
  expect(await chapterNotes.all('a')).toEqual([]);
  expect(await chapterNotes.all('c')).toHaveLength(1);
  expect(localStorage.getItem('pac.notes')).toBe(null);
});
