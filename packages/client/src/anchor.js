/**
 * Finding a note's words in a chapter again. Whitespace is tidied to single spaces and a new paragraph counts as one,
 * so a note finds its place in any copy of the book, however that copy lays out its HTML. Works on plain text, so it
 * can be tested without a browser. The approach is the Availabooks reader's (annotations-anchor.js).
 */
export const CONTEXT = 32;
const SHORT = 12;            // a shorter quote turns up everywhere, so it needs surroundings that match
const CONTEXT_MIN = 8;       // characters on each side that must survive to place a quote whose own words changed
const MAX_ERROR = 0.34;      // the share of a quote's words that may change
const MAX_WORDS = 400;

export const tidy = (s) => s.replace(/\s+/g, ' ');
const same = (a, b) => { let n = 0; while (n < a.length && n < b.length && a[n] === b[n]) n++; return n; };
const sameEnd = (a, b) => { let n = 0; while (n < a.length && n < b.length && a.at(-1 - n) === b.at(-1 - n)) n++; return n; };

/**
 * Where a note's words are in a chapter's tidied text: the same words with the most similar surroundings, or else what
 * now stands between the same surroundings, or else a passage with most of the same words. Null when none is good
 * enough; the note is then listed without a place.
 * @param {string} text @param {{ quote: string, start?: number, prefix: string, suffix: string }} note
 * @returns {{ start: number, end: number } | null}
 */
export function locate(text, note) {
  const quote = tidy(note.quote).trim(), prefix = tidy(note.prefix), suffix = tidy(note.suffix), was = note.start ?? 0;
  if (!quote) return null;
  let best = null;
  for (let at = text.indexOf(quote); at !== -1; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const score = sameEnd(prefix, text.slice(Math.max(0, at - prefix.length), at)) + same(suffix, text.slice(end, end + suffix.length));
    const far = Math.abs(at - was);
    if (!best || score > best.score || (score === best.score && far < best.far)) best = { start: at, end, score, far };
  }
  const around = prefix.length + suffix.length;
  if (best && (quote.length >= SHORT || !around || best.score / around >= 0.3)) return { start: best.start, end: best.end };
  return between(text, quote, prefix, suffix, was) ?? similar(text, quote);
}

function between(text, quote, prefix, suffix, was) {
  if (prefix.length < CONTEXT_MIN || suffix.length < CONTEXT_MIN) return null;
  let best = null;
  for (let at = text.indexOf(prefix); at !== -1; at = text.indexOf(prefix, at + 1)) {
    const start = at + prefix.length, end = text.indexOf(suffix, start);
    if (end <= start || end - start > Math.max(quote.length * 3, 40)) continue;
    if (!best || Math.abs(start - was) < Math.abs(best.start - was)) best = { start, end };
  }
  return best;
}

const words = (s) => [...s.matchAll(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu)].map((m) => ({ word: m[0].toLowerCase(), start: m.index, end: m.index + m[0].length }));

/** The passage that takes the fewest word changes to become the quote (Sellers' algorithm), if few enough. */
function similar(text, quote) {
  const want = words(quote).map((w) => w.word), have = words(text);
  const n = want.length;
  if (n < 3 || n > MAX_WORDS) return null;
  let row = Array.from({ length: n + 1 }, (_, i) => ({ cost: i, from: 0 })), best = { cost: n, from: 0, to: 0 };
  have.forEach(({ word }, j) => {
    const next = [{ cost: 0, from: j + 1 }];
    for (let i = 1; i <= n; i++) {
      const swap = { cost: row[i - 1].cost + (want[i - 1] === word ? 0 : 1), from: i === 1 ? j : row[i - 1].from };
      const extra = { cost: row[i].cost + 1, from: row[i].from }, missing = { cost: next[i - 1].cost + 1, from: next[i - 1].from };
      next.push(swap.cost <= extra.cost && swap.cost <= missing.cost ? swap : extra.cost <= missing.cost ? extra : missing);
    }
    row = next;
    if (row[n].cost < best.cost) best = { ...row[n], to: j + 1 };
  });
  if (best.to <= best.from || best.cost / n > MAX_ERROR) return null;
  return { start: have[best.from].start, end: have[best.to - 1].end };
}
