/** Assessments placed inside a chapter (spec: Assessments in a reading; Placement parameters; Launch). */
import { canonicalJson } from './canonical-json.js';
import { fromB64u, fromUtf8, toB64u, utf8 } from './encoding.js';
import { PacError } from './errors.js';

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const POINT = /^\S{1,128}$/;
const MAX = 20;

/**
 * Checks a list and keeps only its own fields. Each assessment may appear once in a chapter: a result does not say
 * where in the chapter it was taken.
 * @param {any} list @param {{ grades?: boolean }} [o] grades: each names how it is graded, as in `pac_embeds`; without it, `grade` is left out
 * @returns {{ vendor: string, assessment: string, at: string, grade?: 'reading' | 'own' }[]}
 */
export function checkEmbeds(list, { grades = false } = {}) {
  if (!Array.isArray(list) || list.length > MAX) throw new PacError('invalid_embeds');
  const seen = new Set();
  return list.map((e) => {
    const key = `${e?.vendor}/${e?.assessment}`;
    if (!ID.test(e?.vendor ?? '') || !ID.test(e.assessment ?? '') || typeof e.at !== 'string' || !POINT.test(e.at) || seen.has(key)) throw new PacError('invalid_embeds');
    if (grades && e.grade !== 'reading' && e.grade !== 'own') throw new PacError('invalid_embeds', 'grade');
    seen.add(key);
    return { vendor: e.vendor, assessment: e.assessment, at: e.at, ...(grades ? { grade: e.grade } : {}) };
  });
}

/** The launch fragment's `q`: the list without grades, which are the university's business. */
export const encodeEmbeds = (list) => toB64u(utf8(canonicalJson(checkEmbeds(list))));

/** @param {string} q */
export function decodeEmbeds(q) {
  let list;
  try { list = JSON.parse(fromUtf8(fromB64u(q))); } catch { throw new PacError('invalid_embeds'); }
  return checkEmbeds(list);
}

const level = (el) => /^h([1-6])$/.exec(el.localName)?.[1];
/**
 * The child of the chapter's body that a point's assessment follows: the element with that ID or, when it is a heading,
 * the last element of the section it starts. Null when the chapter has no such point.
 * @template {{ id: string, localName: string }} T @param {T[]} children @param {string} id @returns {T | null}
 */
export function pointEnd(children, id) {
  let i = children.findIndex((el) => el.id === id);
  if (i === -1) return null;
  const mine = level(children[i]);
  if (mine) while (i + 1 < children.length && !(level(children[i + 1]) <= mine)) i++;
  return children[i];
}
