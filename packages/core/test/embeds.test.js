import { expect, it } from 'vitest';
import { checkEmbeds, decodeEmbeds, encodeEmbeds, fromB64u, fromUtf8, pointEnd, toB64u, utf8 } from '../src/index.js';

const one = { vendor: 'v', assessment: 'quiz-1', at: 'pond-edges', grade: 'reading' };

it('carries the list in the launch without its grades', () => {
  const q = encodeEmbeds([one, { ...one, assessment: 'quiz-2', at: 'end', grade: 'own' }]);
  expect(fromUtf8(fromB64u(q))).toBe('[{"assessment":"quiz-1","at":"pond-edges","vendor":"v"},{"assessment":"quiz-2","at":"end","vendor":"v"}]');
  expect(decodeEmbeds(q)).toEqual([{ vendor: 'v', assessment: 'quiz-1', at: 'pond-edges' }, { vendor: 'v', assessment: 'quiz-2', at: 'end' }]);
});

it('refuses anything that is not a well-formed list', () => {
  for (const bad of [{}, 'x', [null], [{ ...one, vendor: 'V/../x' }], [{ ...one, at: '' }], [{ ...one, at: 'a b' }], [{ ...one, at: 3 }], [one, one], Array(21).fill(one)]) expect(() => checkEmbeds(bad)).toThrow('invalid_embeds');
  expect(() => checkEmbeds([{ ...one, grade: 'x' }], { grades: true })).toThrow('invalid_embeds');
  for (const q of ['', '!!', toB64u(utf8('{}')), toB64u(utf8('[{'))]) expect(() => decodeEmbeds(q)).toThrow('invalid_embeds');
  expect(checkEmbeds([{ ...one, note: 'x' }], { grades: true })).toEqual([one]);
});

it('puts an assessment after its element or, for a heading, after the section the heading starts', () => {
  const el = (localName, id = '') => ({ localName, id });
  const [h2a, p1, h3, p2, h2b, sec, p3] = [el('h2', 'a'), el('p'), el('h3', 'a1'), el('p'), el('h2', 'b'), el('section', 's'), el('p')];
  const all = [h2a, p1, h3, p2, h2b, sec, p3];
  expect(pointEnd(all, 'a')).toBe(p2);
  expect(pointEnd(all, 'a1')).toBe(p2);
  expect(pointEnd(all, 's')).toBe(sec);
  expect(pointEnd(all, 'b')).toBe(p3);
  expect(pointEnd(all, 'gone')).toBe(null);
});
