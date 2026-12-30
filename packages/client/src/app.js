/**
 * PAC reference course-mode client. Launch links: /book/<book-id>#c=<code>&e=<edition>&ch=<chapter>,
 * with q=<list> when assessments go inside the chapter,
 * and /assessment/<vendor-id>/<assessment-id>#c=<code>, with s=<scorer-id> when the university runs its own scorer.
 * The fragment is read and removed before anything else runs. The code, keys and the student's name
 * never leave this browser.
 */
import {
  codeWords, deriveProfile, fromB64u, normalizeCode, openRecord, parseBlocklist, parseWordList, phrase, sealRecord,
  signCanonical, toB64u, verifyRecord, open as openSealed, fromUtf8, checkPlaintext, deriveAssessmentKeys, decodeAuthorization, decodeEmbeds,
} from '@pacport/core';
import { registry as vendorRegistry } from './registry.js';
import adjectives from '../../../spec/wordlists/v1/adjectives.txt';
import nouns1 from '../../../spec/wordlists/v1/nouns1.txt';
import nouns2 from '../../../spec/wordlists/v1/nouns2.txt';
import blocklist from '../../../spec/wordlists/v1/blocklist.txt';
import { api } from './api.js';
import { h, icon, mount } from './dom.js';
import { narrationPlayer } from './narration.js';
import { chapterBox } from './pages.js';
import { chapterParts, loadManifest, verifiedFile } from './reader.js';
import { annotator, notesText } from './annotate.js';
import { MAX_BYTES, newNotes, readNotesFile, writeNotesFile } from './notes-file.js';
import { chapterNotes, courses, deviceMode, displayName, forgetEverything, textSize, TEXT_SIZES } from './storage.js';
import { S } from './strings.js';
import { CONFIG } from './config.js';
import { itemApiEntry, openItemApi } from './itemapi.js';
import { checkItems, itemsForm } from './items.js';

const LISTS = { version: 'v1', adjectives: parseWordList(adjectives), nouns1: parseWordList(nouns1), nouns2: parseWordList(nouns2), blocklist: parseBlocklist(blocklist) };
const today = () => new Date().toISOString().slice(0, 10);

// ---- 1. Take the code out of the address bar before anything else.
const launch = (() => {
  const frag = new URLSearchParams(location.hash.slice(1));
  const book = location.pathname.match(/^\/book\/([a-z0-9-]+)/)?.[1];
  const a = location.pathname.match(/^\/assessment\/([a-z0-9][a-z0-9._-]*)\/([a-z0-9][a-z0-9._-]*)$/);
  if (location.hash) history.replaceState(null, '', location.pathname);
  if (!frag.get('c')) return null;
  const s = frag.get('s');
  // A list that isn't well formed is left out: the reading still opens.
  let embeds = [];
  try { if (frag.get('q')) embeds = decodeEmbeds(frag.get('q')); } catch { console.error('pac: embeds'); }
  return { code: frag.get('c'), book, edition: frag.get('e'), chapter: Number(frag.get('ch')) || null, embeds, seat: frag.get('t'),
    scorer: s && /^[a-z0-9][a-z0-9._-]{0,63}$/.test(s) ? s : null, assessment: a ? { vendor: a[1], id: a[2] } : null };
})();

const keysCache = new Map();
async function keysFor(course) {
  if (!keysCache.has(course.lookupId)) keysCache.set(course.lookupId, await deriveProfile(course.code));
  return keysCache.get(course.lookupId);
}

const go = (label, action, attrs = {}) => h('a', { href: '#', ...attrs, onclick: (e) => { e.preventDefault(); action(); } }, label);
/** Who runs the course service, wherever the reader carries another name. */
const operatedBy = () => S.operatedBy && h('p', { class: 'operator' }, S.operatedBy);
/** The credit and free version from the signed manifest. */
const attribution = (m) => h('p', { class: 'attribution' }, m.attribution, m.free_url ? [' ', h('a', { href: m.free_url, target: '_blank', rel: 'noreferrer noopener' }, S.freeVersion)] : null);

/**
 * The bar at the top, with the menu behind its button.
 * @param {any} [course] @param {{ m?: any, chapter?: number, title?: string, tools?: Node }} [o] the book's manifest, the chapter shown and
 *   controls for the menu
 */
function header(course, { m, chapter: n, title, tools } = {}) {
  const menu = /** @type {HTMLDialogElement} */ (h('dialog', { class: 'menu', 'aria-label': S.menu, onclick: (e) => { if (e.target === menu) menu.close(); } },
    h('div', { class: 'menu-head' }, h('button', { class: 'round', 'aria-label': S.closeMenu, onclick: () => menu.close() }, icon('close')),
      m ? go(m.title ?? m.book_id, () => courseView(course), { class: 'book' }) : h('a', { href: '/', class: 'book' }, S.product)),
    h('div', { class: 'menu-body' },
      m && h('nav', { 'aria-label': S.chapters }, h('ol', { class: 'contents' }, m.toc.map((c) => h('li', {},
        go(c.title, () => chapter(course, c.chapter), c.chapter === n ? { 'aria-current': 'page' } : {}),
        course.completed.includes(c.chapter) && h('span', { class: 'done', role: 'img', 'aria-label': S.done }, ' ✓'))))),
      tools,
      h('ul', { class: 'menu-links' }, h('li', {}, h('a', { href: '/' }, S.yourCourses)), h('li', {}, go(S.settings, () => settings(course)))),
      course && h('p', { class: 'muted' }, `${S.yourWords}: `, h('span', { class: 'words' }, course.phrase)),
      m && attribution(m), operatedBy())));
  return h('header', { class: 'bar' },
    h('button', { class: 'round', 'aria-label': S.menu, 'aria-haspopup': 'dialog', onclick: () => menu.showModal() }, icon('menu')),
    h('a', { href: '/', class: 'brand' }, S.product),
    h('span', { class: 'title' }, title ?? ''),
    course && h('span', { class: 'words', title: S.yourWords }, course.phrase),
    menu);
}

function fail(message) {
  mount(header(), h('main', {}, h('h1', {}, S.error), h('p', {}, message), h('p', {}, h('a', { href: '/' }, S.back))));
}

const bookError = (e) => (e.message === 'hash_mismatch' || e.code ? S.tampered : e.message === 'book_unreachable' ? S.bookUnreachable : S.offline);

// ---- 2. First visit
async function start() {
  if (!launch) return home();
  let code;
  try { code = normalizeCode(launch.code); } catch { return fail(S.badCode); }
  if (!launch.assessment && (!launch.book || !launch.edition)) return fail(S.badCode);
  if (!deviceMode.get()) await askDevice();
  const keys = await deriveProfile(code);
  const existing = await courses.get(keys.lookupId);
  const cw = await codeWords(code, LISTS);
  let course = existing ?? {
    lookupId: keys.lookupId, code, book: launch.book ?? null, edition: launch.edition ?? null, phrase: phrase(cw.words),
    listVersion: cw.listVersion, label: '', added: today(), completed: [], checks: {}, assessments: {},
  };
  if (!existing) {
    if (!(await confirmWords(course.phrase))) return;
    if (!displayName.get()) await askName();
    try {
      await api.register({ lookup_id: keys.lookupId, sign_pub: toB64u(keys.signPub), enc_pub: toB64u(keys.encPub) });
    } catch { return fail(S.offline); }
    await courses.put(course);
  }
  keysCache.set(keys.lookupId, keys);
  if (existing && !existing.book && launch.book) {
    course = { ...existing, book: launch.book, edition: launch.edition };
    await courses.put(course);
  }
  // The university's own scorer, if it has one: kept with the course, and named again at every launch.
  if ((course.scorer ?? null) !== launch.scorer) {
    course = { ...course, scorer: launch.scorer };
    await courses.put(course);
  }
  // A reading placement's edition and the assessments inside its chapter: the instructor may have changed them since.
  if (launch.book && launch.book === course.book) {
    course = { ...course, edition: launch.edition, ...(launch.chapter ? { embeds: { ...course.embeds, [launch.chapter]: launch.embeds } } : {}) };
    await courses.put(course);
  }
  if (launch.assessment) return assessment(course, launch.assessment.vendor, launch.assessment.id);
  if (launch.chapter) return chapter(course, launch.chapter);
  return courseView(course);
}

const choice = (title, body, buttons) => new Promise((resolve) => {
  mount(header(), h('main', {}, h('h1', {}, title), body && (body instanceof Node ? body : h('p', {}, body)),
    h('div', { class: 'actions' }, buttons.map(([label, value, cls]) => h('button', { class: cls ?? '', onclick: () => resolve(value) }, label))), operatedBy()));
});

async function askDevice() {
  const own = await choice(S.deviceQ, S.welcomeBody, [[S.deviceOwn, true, 'primary'], [S.deviceShared, false]]);
  deviceMode.set(own ? 'own' : 'shared');
}

async function confirmWords(p) {
  const body = h('div', {}, h('p', {}, S.wordsBody), h('p', { class: 'big-words' }, p));
  const ok = await choice(S.wordsTitle, body, [[S.wordsYes, true, 'primary'], [S.wordsNo, false]]);
  if (!ok) fail(S.wordsMismatch);
  return ok;
}

function askName() {
  return new Promise((resolve) => {
    const input = h('input', { id: 'name', autocomplete: 'off', maxlength: '60' });
    mount(header(), h('main', {}, h('h1', {}, S.nameTitle), h('p', {}, S.nameBody),
      h('form', { onsubmit: (e) => { e.preventDefault(); displayName.set(input.value.trim()); resolve(); } },
        h('label', { for: 'name' }, S.nameLabel), input,
        h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, S.save), h('button', { type: 'button', onclick: () => resolve() }, S.skip))), operatedBy()));
  });
}

// ---- 3. Home: the course switcher
async function home() {
  const list = await courses.all();
  mount(header(), h('main', {},
    h('h1', {}, S.hello(displayName.get())),
    list.length ? [h('h2', {}, S.yourCourses), h('ul', { class: 'courses' }, list.map((c) =>
      h('li', {}, h('a', { href: '#', onclick: (e) => { e.preventDefault(); courseView(c); } }, c.label || (c.book ? `${c.book} ${c.edition}` : S.course)), ' ', h('span', { class: 'words' }, c.phrase))))]
      : h('p', {}, S.noCourse), operatedBy()));
}

// ---- 4. Course view, with progress rebuilt from this profile's own encrypted records
async function syncProgress(course) {
  const keys = await keysFor(course);
  let operatorKey;
  try { operatorKey = fromB64u((await api.operator()).auth_key.public_key); } catch { return course; }
  const records = (await api.prefix(course.lookupId.slice(0, 3))).filter((r) => r.lookup_id === course.lookupId);
  const completed = new Set(course.completed);
  const checks = { ...course.checks };
  const assessments = structuredClone(course.assessments ?? {});
  const registry = records.some((r) => r.kind === 'assessment' || r.scorer_key_id) ? await vendorRegistry() : null;
  /** The key that signed a vendor or scorer result, if the registry lists it for that record. */
  const signerKey = (r) => {
    const v = registry?.validAt(r.scorer_key_id ?? r.vendor_key_id ?? '', r.date);
    if (!v?.ok) return null;
    if (r.scorer_key_id ? v.entry.type !== 'scorer' : v.entry.type !== 'vendor_key' || v.entry.vendor_id !== r.vendor_id) return null;
    return fromB64u(v.entry.public_key);
  };
  // Checks run by a scorer are sealed to per-check keys: try those of this book's chapters.
  let bookChecks = [];
  if (course.book && records.some((r) => r.kind === 'check' && r.scorer_key_id)) {
    try {
      const entry = (await api.catalog()).books.find((b) => b.book_id === course.book && b.edition === course.edition);
      bookChecks = (entry?.chapters ?? []).filter((c) => c.check_id && c.check_vendor_id);
    } catch { /* offline: show what this device knows */ }
  }
  for (const r of records) {
    try {
      if (r.kind === 'event') {
        const p = openRecord(r, keys.encSecret, keys.signPub);
        if (p.type === 'chapter_complete' && p.book === course.book) completed.add(p.chapter);
      } else if (r.kind === 'check' && r.scorer_key_id) {
        const pub = signerKey(r);
        if (!pub) continue;
        for (const c of bookChecks.filter((x) => x.check_vendor_id === r.vendor_id)) {
          const ck = await deriveAssessmentKeys(course.code, r.vendor_id, c.check_id);
          let p;
          try { p = openRecord(r, ck.secret, pub); } catch { continue; } finally { ck.secret.fill(0); }
          if (p.type !== 'check_result' || p.check_id !== c.check_id) continue;
          const prev = checks[p.check_id];
          if (!prev || p.score >= prev.score) checks[p.check_id] = { score: p.score, max_score: p.max_score };
        }
      } else if (r.kind === 'check' && verifyRecord(r, operatorKey)) {
        // A check the operator scored itself, from before scorers.
        const p = checkPlaintext(JSON.parse(fromUtf8(openSealed(fromB64u(r.ciphertext), keys.encSecret))));
        const prev = checks[p.check_id];
        if (!prev || p.score >= prev.score) checks[p.check_id] = { score: p.score, max_score: p.max_score };
      } else if (r.kind === 'assessment' && registry) {
        const pub = signerKey(r);
        if (!pub) continue;
        for (const key of Object.keys(assessments).filter((k) => k.startsWith(`${r.vendor_id}/`))) {
          const id = key.slice(r.vendor_id.length + 1);
          const ak = await deriveAssessmentKeys(course.code, r.vendor_id, id);
          let p;
          try { p = openRecord(r, ak.secret, pub); } catch { continue; } finally { ak.secret.fill(0); }
          if (p.type === 'assessment_result' && p.assessment_id === id) assessments[key] = { ...assessments[key], score: p.score, max_score: p.max_score, seq: r.seq };
        }
      }
    } catch { /* a record that fails its checks is ignored */ }
  }
  course = { ...course, completed: [...completed].sort((a, b) => a - b), checks, assessments };
  await courses.put(course);
  return course;
}

function assessmentList(course) {
  const list = Object.entries(course.assessments ?? {});
  if (!list.length) return null;
  return [h('h2', {}, S.assessments), h('ul', { class: 'chapters' }, list.map(([key, a]) => {
    const [vendor, id] = [key.slice(0, key.indexOf('/')), key.slice(key.indexOf('/') + 1)];
    return h('li', {}, a.title,
      a.score != null ? h('span', { class: 'score' }, ` · ${S.checkScore(a.score, a.max_score)}`)
        : a.submitted ? h('span', { class: 'muted' }, ` · ${S.submittedShort}`)
        : h('button', { class: 'link', onclick: () => (a.chapter ? chapter(course, a.chapter) : assessment(course, vendor, id)) }, ` ${S.start}`));
  }))];
}

async function courseView(course) {
  mount(header(course), h('main', {}, h('p', {}, '…')));
  if (!course.book) {
    try { course = await syncProgress(course); } catch { /* show what this device knows */ }
    return mount(header(course), h('main', {}, h('h1', {}, course.label || S.course), h('p', { class: 'muted' }, S.hello(displayName.get())), assessmentList(course)));
  }
  let m, cat;
  try {
    [m, cat] = await Promise.all([loadManifest(course.book, course.edition), api.catalog()]);
    course = await syncProgress(course);
  } catch (e) { return fail(bookError(e)); }
  const entry = cat.books.find((b) => b.book_id === course.book && b.edition === course.edition);
  mount(header(course, { m, title: m.title ?? m.book_id }), h('main', {},
    h('h1', {}, m.title ?? m.book_id),
    h('p', { class: 'muted' }, S.hello(displayName.get())),
    attribution(m),
    h('h2', {}, S.chapters),
    h('ol', { class: 'chapters' }, m.toc.map((c) => {
      const checkId = entry?.chapters.find((x) => x.chapter === c.chapter)?.check_id;
      const score = checkId && course.checks[checkId];
      return h('li', {},
        h('a', { href: '#', onclick: (e) => { e.preventDefault(); chapter(course, c.chapter); } }, c.title),
        course.completed.includes(c.chapter) && h('span', { class: 'done' }, ` ✓ ${S.done}`),
        score && h('span', { class: 'score' }, ` · ${S.checkScore(score.score, score.max_score)}`));
    })),
    assessmentList(course),
    await notesSummary(course, m), operatedBy()));
}

function saveFile(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  h('a', { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Where the notes are kept, and ways to take them along or bring some. Nothing here is sent anywhere: files are made and read in the browser. */
function notesSummary(course, m) {
  const status = h('p', { role: 'status', class: 'status' });
  const box = h('section', { class: 'notes', 'aria-label': S.notes });
  const known = (n) => m.toc.some((c) => c.chapter === n);

  const add = async (file) => {
    let said;
    try {
      if (file.size > MAX_BYTES) throw Object.assign(new Error('not_notes'), { code: 'not_notes' });
      const { rows, unreadable } = readNotesFile(await file.text(), course.book);
      let added = 0, total = 0;
      for (const [n, incoming] of rows) {
        const has = await chapterNotes.get(course.lookupId, course.book, n);
        const fresh = newNotes(has, incoming);
        if (fresh.length) await chapterNotes.put(course.lookupId, course.book, n, [...has, ...fresh]);
        added += fresh.length;
        total += incoming.length;
      }
      said = S.notesAdded(added, total - added, unreadable);
    } catch (e) {
      said = e.code === 'not_notes' ? S.notNotesFile : e.code === 'other_book' ? S.otherBookNotes : S.notesNotSaved;
    }
    await render();
    status.textContent = said;
  };
  const picker = /** @type {HTMLInputElement} */ (h('input', { type: 'file', accept: '.json,application/json', class: 'visually-hidden', tabindex: '-1', 'aria-hidden': 'true',
    onchange: async () => { const [file] = picker.files; picker.value = ''; if (file) await add(file); } }));
  const bring = h('button', { onclick: () => picker.click() }, S.importNotes);

  async function render() {
    const rows = (await chapterNotes.all(course.lookupId).catch(() => [])).filter((r) => r.book === course.book);
    const loose = rows.filter((r) => !known(r.chapter));
    const title = (n) => m.toc.find((c) => c.chapter === n)?.title ?? S.unplacedNotes;
    const drop = async (r, note) => { await chapterNotes.put(course.lookupId, r.book, r.chapter, r.notes.filter((n) => n !== note)); await render(); status.textContent = S.noteDeleted; bring.focus(); };
    box.replaceChildren(h('h2', {}, S.notes), ...(rows.length ? [h('p', { class: 'muted' }, deviceMode.get() === 'shared' ? S.notesWhereShared : S.notesWhere)] : []),
      h('p', { class: 'muted' }, S.notesMove),
      h('div', { class: 'actions' }, bring,
        rows.length > 0 && h('button', { onclick: () => saveFile(`${m.book_id}-notes.json`, 'application/json', writeNotesFile(m, rows)) }, S.exportNotes),
        rows.length > 0 && h('button', { onclick: () => saveFile(`${m.book_id}-notes.md`, 'text/markdown', notesText(m.title ?? m.book_id, rows.map((r) => ({ title: title(r.chapter), notes: r.notes })))) }, S.downloadNotes)),
      picker, status,
      ...(loose.length ? [h('h3', {}, S.unplacedNotes), h('ul', {}, loose.flatMap((r) => r.notes.map((note) => h('li', {}, note.quote && h('blockquote', { 'data-color': note.color }, note.quote),
        note.body && h('p', { class: 'saved-text' }, note.body), h('div', { class: 'actions' }, h('button', { onclick: () => drop(r, note) }, S.deleteNote))))))] : []));
  }
  return render().then(() => box);
}

// ---- 5. Reader
/**
 * The text size control for the menu. The client scales the frame from outside: at 150% the frame is laid out at two thirds of the width and drawn half again as large, so lines still wrap to fit.
 */
function sizeControl(box) {
  const apply = (percent) => box.style.setProperty('--text-scale', String(percent / 100));
  const select = /** @type {HTMLSelectElement} */ (h('select', { id: 'text-size', autocomplete: 'off', onchange: () => {
    const percent = Number(select.value);
    textSize.set(percent);
    apply(percent);
  } }, TEXT_SIZES.map((p) => h('option', { value: String(p), selected: p === textSize.get() }, `${p}%`))));
  apply(textSize.get());
  return h('div', { class: 'text-size' }, h('label', { for: 'text-size' }, S.textSize), select);
}

async function chapter(course, n) {
  let m, cat, view;
  try {
    [m, cat] = await Promise.all([loadManifest(course.book, course.edition), api.catalog()]);
    const t = m.toc.find((c) => c.chapter === n) ?? m.toc[0];
    n = t.chapter;
    view = await chapterParts(m, n, t.title, (course.embeds?.[n] ?? []).map((e) => e.at));
  } catch (e) { return fail(bookError(e)); }
  const chk = cat.books.find((b) => b.book_id === course.book && b.edition === course.edition)?.chapters.find((c) => c.chapter === n);
  const checkId = chk?.check_id && chk.check_vendor_id ? chk.check_id : null;
  const save = (change) => { course = change(course); return courses.put(course); };
  const panels = new Map();
  const reg = course.embeds?.[n]?.length ? await vendorRegistry() : null;
  for (const e of course.embeds?.[n] ?? []) {
    const offer = cat.assessments?.find((a) => a.vendor_id === e.vendor && a.assessment_id === e.assessment);
    const key = `${e.vendor}/${e.assessment}`;
    if (offer) await save((c) => ({ ...c, assessments: { ...c.assessments, [key]: { ...c.assessments?.[key], title: offer.title, chapter: n } } }));
    panels.set(e.at, [...(panels.get(e.at) ?? []), embedPanel(() => course, save, m, e, offer && { ...offer, vendor_name: reg?.vendorKeys(e.vendor, today())[0]?.name ?? offer.vendor_name })]);
  }
  const status = h('p', { role: 'status', class: 'status' });
  const markBtn = h('button', { class: 'primary', onclick: async () => {
    markBtn.disabled = true;
    try {
      const keys = await keysFor(course);
      await api.event(course.lookupId, sealRecord({ v: 1, type: 'chapter_complete', book: course.book, chapter: n, date: today() }, keys.encPub, keys.signSecret));
      await save((c) => ({ ...c, completed: [...new Set([...c.completed, n])] }));
      status.textContent = S.markedDone;
    } catch { status.textContent = S.offline; markBtn.disabled = false; }
  } }, S.markDone);
  if (course.completed.includes(n)) { markBtn.disabled = true; status.textContent = S.markedDone; }
  const idx = m.toc.findIndex((c) => c.chapter === n);
  const { box, reveal } = chapterBox(view.parts, (at) => panels.get(at));
  const annotations = annotator(view.parts.map((p) => p.frame), { get: () => chapterNotes.get(course.lookupId, course.book, n), put: (list) => chapterNotes.put(course.lookupId, course.book, n, list) }, reveal);
  const turn = (to, cls, label, name) => to && h('button', { class: `round turn ${cls}`, 'aria-label': label, title: to.title, onclick: () => chapter(course, to.chapter) }, icon(name));
  mount(header(course, { m, chapter: n, title: m.toc[idx].title, tools: sizeControl(box) }), h('main', { class: 'reader' },
    h('h1', { class: 'visually-hidden' }, m.toc[idx].title),
    h('div', { class: 'reader-tools' }, annotations.tools),
    box,
    view.clips.length > 0 && narrationPlayer(view.clips, (path) => verifiedFile(m, path), reveal),
    h('div', { class: 'actions' }, markBtn,
      checkId && h('button', { onclick: () => check(course, n, chk.check_vendor_id, checkId) }, S.takeCheck)),
    status, annotations.list, attribution(m),
    h('nav', { 'aria-label': S.chapters }, turn(m.toc[idx - 1], 'previous', S.previousChapter, 'previous'), turn(m.toc[idx + 1], 'next', S.nextChapter, 'next'))));
}

/** The name of the book's publisher, if the registry shows that it approved this exact package for this edition. */
async function approvedBy(m, e, pkg) {
  const reg = pkg && m.signer && await vendorRegistry();
  if (!reg?.approvalFor({ publisherId: m.signer, book: m.book_id, edition: m.edition, vendorId: e.vendor, assessmentId: e.assessment, pkg }, today())) return null;
  return reg.publisher(m.signer, today()).name;
}

/**
 * An assessment inside a chapter, marked as its vendor's. It stays closed, and nobody is asked for anything, until the
 * student starts it. The publisher never learns it is there.
 * @param {() => any} current the course as it is now @param {(change: (c: any) => any) => Promise<void>} save
 */
function embedPanel(current, save, m, e, offer) {
  const key = `${e.vendor}/${e.assessment}`;
  const body = h('div');
  const state = h('p', { class: 'muted', role: 'status' });
  const badge = h('div');
  const show = () => {
    const a = current().assessments?.[key] ?? {};
    state.textContent = a.score != null ? S.checkScore(a.score, a.max_score) : a.submitted ? S.submittedShort : '';
    button.textContent = a.score != null || a.submitted ? S.tryAgain : S.start;
  };
  const button = /** @type {HTMLButtonElement} */ (h('button', { class: 'primary', onclick: async () => {
    button.disabled = true;
    try {
      const panel = await scoredPanel(current(), { vendorId: e.vendor, assessmentId: e.assessment, title: offer.title, onSubmitted: async (score) => {
        await save((c) => {
          const was = c.assessments[key];
          const better = score && !(was.score != null && was.score / was.max_score > score.score / score.max_score);
          return { ...c, assessments: { ...c.assessments, [key]: { ...was, submitted: today(), ...(better ? score : {}) } } };
        });
        show();
        button.disabled = false;
        button.hidden = false;
      } });
      body.replaceChildren(...panel.nodes);
      // The registry's word only, for the package the student is about to take: never the operator's or the vendor's.
      const publisher = await approvedBy(m, e, panel.package);
      badge.replaceChildren(...(publisher ? [h('p', { class: 'approved' }, `✓ ${S.approvedBy(publisher)}`)] : []));
      button.hidden = true;
    } catch (err) {
      body.replaceChildren(h('p', {}, err.shown ?? S.offline));
      button.disabled = false;
    }
  } }));
  if (offer) show();
  return h('section', { class: 'embed', 'aria-label': offer?.title ?? e.assessment }, h('h2', {}, offer?.title ?? e.assessment),
    offer ? [h('p', { class: 'muted' }, S.byVendor(offer.vendor_name)), badge, state, body, h('div', { class: 'actions' }, button)] : h('p', {}, S.assessmentUnavailable));
}

// ---- 6. Comprehension check: a scoring package, run by a scorer in a sandboxed frame like a vendor
// assessment (P8: the operator never sees the answers or the score). The frame shows the score at
// once; it reaches the university only through the feed.
async function check(course, n, vendorId, checkId) {
  let m;
  try { m = await loadManifest(course.book, course.edition); } catch { return fail(S.offline); }
  const t = m.toc.find((c) => c.chapter === n);
  await scoredFrame(course, { vendorId, assessmentId: checkId, title: t ? S.checkFor(t.title) : S.takeCheck, back: () => chapter(course, n), backLabel: S.backToChapter,
    onSubmitted: async (score) => {
      if (!score) return;
      const prev = course.checks[checkId];
      if (!prev || score.score >= prev.score) course = { ...course, checks: { ...course.checks, [checkId]: score } };
      await courses.put(course);
    } });
}

// ---- 7. Vendor assessment. The operator signs an anonymous authorization, which carries the per-assessment public
// key and never the lookup ID. A vendor with an item API (option C) has its items drawn here, reached through the
// operator's Oblivious HTTP relay; otherwise (option A) the vendor's or scorer's page runs in a sandboxed frame
// (opaque origin, no cookies or storage). The score reaches the school only through the feed.
async function assessment(course, vendorId, assessmentId) {
  const key = `${vendorId}/${assessmentId}`;
  let a;
  try {
    a = (await api.catalog()).assessments?.find((x) => x.vendor_id === vendorId && x.assessment_id === assessmentId);
  } catch { return fail(S.offline); }
  if (!a) return fail(S.assessmentUnavailable);
  course = { ...course, assessments: { ...course.assessments, [key]: { title: a.title, ...(course.assessments?.[key] ?? {}) } } };
  await courses.put(course);
  await scoredFrame(course, { vendorId, assessmentId, title: a.title, byline: S.byVendor(a.vendor_name), back: () => courseView(course),
    onSubmitted: async () => {
      course = { ...course, assessments: { ...course.assessments, [key]: { ...course.assessments[key], submitted: today() } } };
      await courses.put(course);
    } });
}

/**
 * The frame for an authorization: the university's own scorer when the course names one and the registry
 * lets it run this package (spec: University-hosted scorers), otherwise the one the operator returned. The
 * operator never learns which.
 */
async function frameUrl(course, auth) {
  if (!course.scorer) return auth.frame_url;
  try {
    const pkg = decodeAuthorization(auth.authorization).claims?.package;
    const reg = pkg && await vendorRegistry();
    const date = today();
    const entry = reg?.packageEntry(pkg, date);
    const scorer = entry?.scorers?.includes(course.scorer) && reg.scorer(course.scorer, date);
    if (scorer?.kind === 'university') return `${new URL(scorer.origin).origin}/pac/v1/frame`;
  } catch { /* fall back to the operator's frame */ }
  return auth.frame_url;
}

/** An assessment on a page of its own. */
async function scoredFrame(course, o) {
  let panel;
  try { panel = await scoredPanel(course, o); } catch (e) { return fail(e.shown ?? S.offline); }
  mount(header(course), h('main', { class: 'reader' },
    h('nav', { class: 'crumbs' }, h('a', { href: '#', onclick: (e) => { e.preventDefault(); o.back(); } }, `← ${o.backLabel ?? S.back}`)),
    h('h1', {}, o.title),
    o.byline && h('p', { class: 'muted' }, o.byline),
    panel.nodes));
}

/**
 * Gets an authorization and gives the assessment, for a page or a place in a chapter: drawn here when the vendor scores
 * it and has an item API, otherwise in the frame the operator named, with the authorization handed over by postMessage.
 * If it can't be started, throws an error whose `shown` is what to tell the student.
 * @returns {Promise<{ nodes: Node[], package?: string }>} package: the scoring package it was authorized for
 */
async function scoredPanel(course, o) {
  let auth;
  try {
    const keys = await keysFor(course);
    const ak = await deriveAssessmentKeys(course.code, o.vendorId, o.assessmentId);
    const body = { lookup_id: course.lookupId, vendor_id: o.vendorId, assessment_id: o.assessmentId, assess_pub: toB64u(ak.pub) };
    ak.secret.fill(0);
    auth = await api.authorize({ ...body, signature: signCanonical({ action: 'authorize', ...body }, keys.signSecret) });
  } catch (e) { throw Object.assign(new Error('not_started'), { shown: e.status === 404 ? S.assessmentUnavailable : S.offline }); }
  let pkg;
  try { pkg = decodeAuthorization(auth.authorization).claims?.package; } catch { pkg = 'unread'; /* use the frame */ }
  if (!pkg) {
    const reg = await vendorRegistry();
    if (itemApiEntry(reg, o.vendorId, today())) return drawnItems(o, auth, reg);
  }
  const status = h('p', { role: 'status', class: 'status' });
  const frame = h('iframe', { src: await frameUrl(course, auth), sandbox: 'allow-scripts allow-forms', referrerpolicy: 'no-referrer', title: o.title, class: 'vendor-frame' });
  let sent = false;
  const onMessage = async (ev) => {
    if (!frame.isConnected) return removeEventListener('message', onMessage);
    if (ev.source !== frame.contentWindow || typeof ev.data?.type !== 'string') return;
    if (ev.data.type === 'pac-frame-ready' && !sent) {
      sent = true;
      // The frame's origin is opaque because of the sandbox, so no named target origin can match it.
      // The message goes only to the frame this page created, after it said it was ready.
      frame.contentWindow.postMessage({ type: 'pac-authorization', authorization: auth.authorization }, '*');
    } else if (ev.data.type === 'pac-assessment-submitted') {
      // A scorer's frame also passes the score, for this device to show; the school gets it from the feed.
      const { score, max_score } = ev.data;
      const shown = Number.isFinite(score) && Number.isFinite(max_score) && score >= 0 && score <= max_score ? { score, max_score } : null;
      await o.onSubmitted(shown);
      status.textContent = shown ? S.scored : S.submitted;
    } else if (ev.data.type === 'pac-frame-height' && Number.isFinite(ev.data.height)) {
      /** @type {HTMLElement} */ (frame).style.height = `${Math.min(Math.max(Math.ceil(ev.data.height) + 2, 120), 4000)}px`;
    }
  };
  addEventListener('message', onMessage);
  return { nodes: [frame, status], package: pkg };
}

/** Option C: the vendor's items, drawn in the book's own look, with no vendor code on the page. They appear once fetched. */
function drawnItems(o, auth, reg) {
  const status = h('p', { role: 'status', class: 'status' });
  const body = h('div', { class: 'drawn-items' }, h('p', { class: 'muted' }, '…'));
  drawItems(o, auth, reg, body, status);
  return { nodes: [body, status] };
}

async function drawItems(o, auth, reg, body, status) {
  let itemApi, items;
  try {
    itemApi = await openItemApi({ vendorId: o.vendorId, registry: reg, operatorApi: CONFIG.operatorApi, today: today() });
    const r = await itemApi.post('/pac/v1/items', { authorization: auth.authorization });
    if (r.status !== 200) throw new Error(`items_${r.status}`);
    items = checkItems(r.body?.items);
  } catch (e) {
    console.error('pac: items', e?.code ?? e?.message);
    return body.replaceChildren(h('p', {}, S.itemsFailed));
  }
  body.replaceChildren(itemsForm(items, async (answers) => {
    try {
      const r = await itemApi.post('/pac/v1/answers', { authorization: auth.authorization, answers });
      if (r.status !== 200 || r.body?.status !== 'received') return false;
    } catch { return false; }
    await o.onSubmitted(null);
    status.textContent = S.submitted;
    return true;
  }));
}

// ---- 8. Settings and "Not you?"
async function settings(course) {
  const name = h('input', { id: 'nm', value: displayName.get(), maxlength: '60', autocomplete: 'off' });
  const label = course && h('input', { id: 'lb', value: course.label ?? '', maxlength: '60', autocomplete: 'off' });
  mount(header(course), h('main', {}, h('h1', {}, S.settings),
    h('form', { onsubmit: async (e) => {
      e.preventDefault();
      displayName.set(name.value.trim());
      if (course) await courses.put({ ...course, label: label.value.trim() });
      course ? courseView({ ...course, label: label.value.trim() }) : home();
    } },
      h('label', { for: 'nm' }, S.nameLabel), name,
      course && [h('label', { for: 'lb' }, S.labelLabel), label],
      h('div', { class: 'actions' }, h('button', { class: 'primary', type: 'submit' }, S.save))),
    h('p', { class: 'muted' }, deviceMode.get() === 'shared' ? S.deviceSharedNote : ''),
    h('div', { class: 'actions danger' },
      course && h('button', { onclick: async () => {
        if ((await chapterNotes.all(course.lookupId).catch(() => [])).length && !confirm(S.notesWillGo)) return;
        await chapterNotes.remove(course.lookupId);
        await courses.remove(course.lookupId);
        home();
      } }, S.removeCourse),
      h('button', { onclick: async () => { await forgetEverything(); location.replace('/'); } }, S.notYou)), operatedBy()));
}

// Shared devices: forget after 30 idle minutes.
if (deviceMode.get() === 'shared') {
  let t;
  const reset = () => { clearTimeout(t); t = setTimeout(async () => { await forgetEverything(); location.replace('/'); }, 30 * 60_000); };
  ['click', 'keydown'].forEach((ev) => addEventListener(ev, reset));
  addEventListener('play', reset, true); // each narration clip counts as use
  reset();
}

start().catch((e) => { console.error('pac:', e?.code ?? e?.name ?? 'error', e?.code ? '' : String(e?.message ?? '').slice(0, 120)); fail(S.offline); });
