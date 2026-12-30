/**
 * Book content. Every file is checked against the publisher-signed manifest before use, and chapter
 * HTML is shown in a sandboxed frame with scripts disabled, so book content can never run code in
 * the client's origin.
 */
import { checkFileHash, fromUtf8, pointEnd, verifyBundleManifest } from '@pacport/core';
import { api } from './api.js';
import { themeFonts } from './fonts.js';
import { publisherKeys, publisherSource } from './registry.js';

const manifests = new Map();

export async function loadManifest(book, edition) {
  const key = `${book}/${edition}`;
  if (!manifests.has(key)) {
    manifests.set(key, (async () => {
      const [bytes, sigBytes] = await Promise.all([api.bookFile(book, edition, 'manifest.json'), api.bookFile(book, edition, 'manifest.sig')]);
      const sig = JSON.parse(fromUtf8(sigBytes));
      const m = await verifyBundleManifest(bytes, sig, await publisherKeys());
      if (m.book_id !== book || m.edition !== edition) throw new Error('hash_mismatch');
      return { ...m, ...(await publisherSource(m.publisher_id, sig.key_id)) };
    })());
    manifests.get(key).catch(() => manifests.delete(key));
  }
  return manifests.get(key);
}

/** A file of the book, from the publisher's content host if it has one, otherwise from the operator's mirror. */
export async function verifiedFile(m, path) {
  const f = m.files.find((x) => x.path === path);
  if (!f) throw new Error('missing_file');
  const bytes = m.contentOrigin ? await api.contentFile(m.contentOrigin, f.sha256) : await api.bookFile(m.book_id, m.edition, `files/${f.sha256}`);
  return { bytes: await checkFileHash(bytes, f.sha256), type: f.media_type };
}

function dataUrl(bytes, type) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return `data:${type};base64,${btoa(bin)}`;
}

// Marks the passage being read aloud (see narration.js).
const READING = '<style>:target { background: #fff3c4; color: #1a1f2b; box-shadow: -.3rem 0 #d98a00; scroll-margin-top: 15vh; }</style>';

/**
 * Removes event handlers, and every link that is not a checked `a[href]` or a reference inside the chapter (image-map
 * areas, SVG `xlink:href`), so none can open a tab outside the sandbox.
 */
export function cleanAttributes(doc) {
  for (const el of doc.querySelectorAll('*')) {
    for (const { name, value } of [...el.attributes]) {
      const link = /^(xlink:)?href$/i.test(name) && !(name === 'href' && el.localName === 'a') && !value.startsWith('#');
      if (link || /^on/i.test(name)) el.removeAttribute(name);
    }
  }
}

// A chapter's frames are as tall as their text, so its styles may not make it as tall as its frame.
const PART = '<style>html, body { height: auto !important; min-height: 0 !important; max-height: none !important; } body { margin-block: 0 !important; padding-block: 1rem !important; } html { overflow-y: hidden !important; }</style>';

/**
 * The elements the points' assessments follow (spec: Assessments in a reading). A point the chapter doesn't have, or that
 * is its last element anyway, is at the end.
 * @param {Document} doc @param {string[]} points
 */
export function findPlaces(doc, points) {
  const after = new Map(), end = [];
  const children = [...doc.body.children];
  for (const at of points) {
    const el = at === 'end' ? null : pointEnd(children, at);
    if (!el || el === children.at(-1)) end.push(at);
    else after.set(el, [...(after.get(el) ?? []), at]);
  }
  return { after, end };
}

/**
 * The chapter as one page, or as consecutive pages split at the places given. Text keeps its order and none is left out,
 * so a note's place in the chapter's text is the same either way.
 * @returns {{ html: string, nodes: ChildNode[], points: string[] }[]}
 */
export function splitChapter(doc, { after, end }) {
  const parts = [{ nodes: [], points: [] }];
  for (const node of doc.body.childNodes) {
    parts.at(-1).nodes.push(node);
    if (after.has(node)) { parts.at(-1).points = after.get(node); parts.push({ nodes: [], points: [] }); }
  }
  parts.at(-1).points = end;
  return parts.map((p) => {
    const page = doc.cloneNode(false).appendChild(doc.documentElement.cloneNode(false));
    page.append(doc.head.cloneNode(true), doc.body.cloneNode(false));
    page.lastElementChild.append(...p.nodes.map((n) => n.cloneNode(true)));
    page.firstElementChild.insertAdjacentHTML('beforeend', PART);
    return { ...p, html: '<!DOCTYPE html>' + page.outerHTML };
  });
}

function chapterFrame(html, title) {
  const frame = document.createElement('iframe');
  // Never add allow-scripts here: with allow-same-origin it would let a book run code as the client. Same-origin alone
  // lets the client reach in, for highlights and notes. Popups only so a click on an https link opens a normal tab.
  frame.setAttribute('sandbox', 'allow-same-origin allow-popups allow-popups-to-escape-sandbox');
  frame.setAttribute('title', title);
  frame.setAttribute('referrerpolicy', 'no-referrer');
  frame.className = 'chapter-frame';
  frame.srcdoc = html;
  return frame;
}

/**
 * Builds the chapter's sandboxed frames from verified files only: one, or one for each part when assessments go inside.
 * Also lists the chapter's narration: each element whose `data-audio` names an audio file in the bundle, in reading order.
 * @param {string[]} [points] where assessments go
 * @returns {Promise<{ parts: { frame: HTMLIFrameElement, points: string[] }[], clips: { id: string, path: string, frame: HTMLIFrameElement }[] }>}
 */
export async function chapterParts(m, chapter, title, points = []) {
  const entry = m.toc.find((c) => c.chapter === chapter);
  const [{ bytes }, fonts] = await Promise.all([verifiedFile(m, entry.path), themeFonts()]);
  const doc = new DOMParser().parseFromString(fromUtf8(bytes), 'text/html');
  doc.querySelectorAll('script, iframe, object, embed, form, base, meta[http-equiv], animate, set').forEach((e) => e.remove());
  const dir = entry.path.includes('/') ? entry.path.slice(0, entry.path.lastIndexOf('/') + 1) : '';
  for (const link of doc.querySelectorAll('link')) {
    const href = link.getAttribute('href');
    if (link.rel === 'stylesheet' && href && m.files.some((f) => f.path === dir + href)) {
      const { bytes: css } = await verifiedFile(m, dir + href);
      const style = doc.createElement('style');
      style.textContent = fromUtf8(css).replace(/url\([^)]*\)/g, 'none');
      link.replaceWith(style);
    } else link.remove();
  }
  for (const img of doc.querySelectorAll('img')) {
    const src = img.getAttribute('src');
    img.removeAttribute('srcset');
    if (src && m.files.some((f) => f.path === dir + src)) {
      const f = await verifiedFile(m, dir + src);
      img.setAttribute('src', dataUrl(f.bytes, f.type));
    } else img.remove();
  }
  // Links (spec: Chapter display): https links open in a new tab with no referrer and show their host;
  // any other link (relative, mailto:, javascript:, ...) loses its href.
  for (const a of doc.querySelectorAll('a[href]')) {
    let url = null;
    try { url = new URL(a.getAttribute('href') ?? ''); } catch { /* not an absolute URL */ }
    if (!url || url.protocol !== 'https:') { a.removeAttribute('href'); continue; }
    a.setAttribute('href', url.href);
    a.setAttribute('target', '_blank');
    a.setAttribute('rel', 'noopener noreferrer');
    a.setAttribute('referrerpolicy', 'no-referrer');
    a.setAttribute('title', url.href);
    if (!a.textContent.includes(url.hostname)) {
      const host = doc.createElement('span');
      host.dataset.added = ''; // not the book's words, so notes skip it
      host.textContent = ` (${url.hostname})`;
      a.append(host);
    }
  }
  cleanAttributes(doc);
  // Places are found by the book's own IDs, before narration gives passages theirs.
  const places = findPlaces(doc, points);
  const clips = [...doc.querySelectorAll('[data-audio]')].map((el, i) => {
    el.id = `passage-${i + 1}`;
    return { el, id: el.id, path: new URL(el.getAttribute('data-audio') ?? '', `https://bundle.invalid/${entry.path}`).pathname.slice(1) };
  }).filter((c) => m.files.some((f) => f.path === c.path && f.media_type.startsWith('audio/')));
  doc.head.insertAdjacentHTML('beforeend', '<style>mark[data-note] { background: #ffe27a; color: #1a1f2b; } mark[data-color=green] { background: #b9f3cd; } mark[data-color=blue] { background: #c3dcfd; } mark[data-color=pink] { background: #fbcfe5; } mark[data-color=purple] { background: #dcd2fd; }</style>');
  if (clips.length) doc.head.insertAdjacentHTML('beforeend', READING);
  if (fonts) { const style = doc.createElement('style'); style.textContent = fonts; doc.head.append(style); }
  const parts = splitChapter(doc, places).map((p) => ({ ...p, frame: chapterFrame(p.html, title) }));
  return {
    parts: parts.map(({ frame, points: at }) => ({ frame, points: at })),
    clips: clips.map(({ el, id, path }) => ({ id, path, frame: parts.find((p) => p.nodes.some((n) => n.contains(el))).frame })),
  };
}
