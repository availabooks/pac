/** The points where an instructor may place an assessment in a chapter (spec: Assessments in a reading). */
import { parse } from 'parse5';

// What the client takes out before it shows a chapter (packages/client/src/reader.js).
const REMOVED = new Set(['script', 'iframe', 'object', 'embed', 'form', 'base', 'meta', 'link', 'style', 'img', 'template']);
const HEADING = /^h[1-6]$/;
const attr = (el, name) => el.attrs?.find((a) => a.name === name)?.value;
const text = (n) => (n.nodeName === '#text' ? n.value : (n.childNodes ?? []).map(text).join(''));
const heading = (el) => (HEADING.test(el.tagName ?? '') ? el : (el.childNodes ?? []).map(heading).find(Boolean));

/**
 * Each point as { id, label }, in order. The label is the element's heading, or the start of its text.
 * @param {string} html a chapter from a signed bundle, read as a browser would read it
 */
export function chapterPoints(html) {
  const root = /** @type {any} */ (parse(html)).childNodes.find((n) => n.tagName === 'html');
  const body = root?.childNodes.find((n) => n.tagName === 'body');
  const seen = new Set(['end']);
  return (body?.childNodes ?? []).flatMap((el) => {
    const id = el.tagName && !REMOVED.has(el.tagName) ? attr(el, 'id') : undefined;
    if (!id || !/^\S{1,128}$/.test(id) || seen.has(id)) return [];
    seen.add(id);
    const label = text(heading(el) ?? el).replace(/\s+/g, ' ').trim();
    return [{ id, label: label.length > 80 ? `${label.slice(0, 79).trimEnd()}…` : label || id }];
  });
}
