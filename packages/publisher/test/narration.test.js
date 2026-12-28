import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { build } from '../src/index.js';

const book = (clip) => {
  const dir = mkdtempSync(join(tmpdir(), 'pac-narration-'));
  mkdirSync(join(dir, 'src', 'text'), { recursive: true });
  mkdirSync(join(dir, 'src', 'audio'));
  writeFileSync(join(dir, 'src', 'audio', 'a.mp3'), 'sound');
  writeFileSync(join(dir, 'src', 'text', 'ch1.html'), `<h1>One</h1><p data-audio="${clip}">Hello</p>`);
  writeFileSync(join(dir, 'src', 'book.json'), JSON.stringify({ title: 'T', license: 'L', attribution: 'A', chapters: [{ chapter: 1, title: 'One', path: 'text/ch1.html' }] }));
  return build(join(dir, 'src'), join(dir, 'out'), { publisherId: 'p', bookId: 'b', edition: '1.0', published: '2026-01-01' });
};

it('lists narration clips in the manifest as audio', async () => {
  expect((await book('../audio/a.mp3')).files).toContainEqual(expect.objectContaining({ path: 'audio/a.mp3', media_type: 'audio/mpeg' }));
});

it('refuses a chapter that names a clip the book does not have', async () => {
  await expect(book('../audio/b.mp3')).rejects.toThrow('missing narration clip: audio/b.mp3');
});
