import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { locate, notesText } from '../src/annotate.js';
import { chapterNotes, deviceMode } from '../src/storage.js';

const note = (quote, start, prefix = '', suffix = '') => ({ quote, start, prefix, suffix });

it('finds a note at its place, and by its surroundings when the text has moved', () => {
  expect(locate('a fox and a dog', note('dog', 12))).toBe(12);
  expect(locate('New. The red fox ran. The old fox sat.', note('fox', 26, 'The old ', ' sat'))).toBe(30);
  expect(locate('Nothing here', note('fox', 0))).toBe(null);
  expect(locate('Chapter note', note('', 0))).toBe(null);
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
