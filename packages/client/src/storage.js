/**
 * Device storage. On the student's own device, courses live in IndexedDB and the display name in
 * local storage. On a shared device both go to session storage and vanish with the tab.
 * Nothing here is ever sent to a server.
 */
const DB = 'pac', STORE = 'courses';

export const deviceMode = {
  get: () => localStorage.getItem('pac.device') ?? sessionStorage.getItem('pac.device'),
  set(mode) {
    if (mode === 'own') { localStorage.setItem('pac.device', 'own'); sessionStorage.removeItem('pac.device'); }
    else { sessionStorage.setItem('pac.device', 'shared'); localStorage.removeItem('pac.device'); }
  },
};
const shared = () => deviceMode.get() === 'shared';

export const displayName = {
  get: () => (shared() ? sessionStorage : localStorage).getItem('pac.name') ?? '',
  set: (v) => (shared() ? sessionStorage : localStorage).setItem('pac.name', v),
};

/** Percent sizes the reader can choose for chapter text. */
export const TEXT_SIZES = [85, 100, 115, 130, 150, 175, 200];
export const textSize = {
  get() {
    const v = Number((shared() ? sessionStorage : localStorage).getItem('pac.textSize'));
    return TEXT_SIZES.includes(v) ? v : 100;
  },
  set: (v) => (shared() ? sessionStorage : localStorage).setItem('pac.textSize', String(v)),
};

function idb() {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'lookupId' });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function tx(mode, fn) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const out = fn(t.objectStore(STORE));
    t.oncomplete = () => resolve(out instanceof IDBRequest ? out.result : out);
    t.onerror = () => reject(t.error);
  });
}
const sessionCourses = () => JSON.parse(sessionStorage.getItem('pac.courses') ?? '{}');

export const courses = {
  async all() {
    if (shared()) return Object.values(sessionCourses());
    return tx('readonly', (s) => s.getAll());
  },
  async get(lookupId) {
    if (shared()) return sessionCourses()[lookupId];
    return tx('readonly', (s) => s.get(lookupId));
  },
  async put(course) {
    if (shared()) { const all = sessionCourses(); all[course.lookupId] = course; sessionStorage.setItem('pac.courses', JSON.stringify(all)); return; }
    await tx('readwrite', (s) => s.put(course));
  },
  async remove(lookupId) {
    if (shared()) { const all = sessionCourses(); delete all[lookupId]; sessionStorage.setItem('pac.courses', JSON.stringify(all)); return; }
    await tx('readwrite', (s) => s.delete(lookupId));
  },
};

/** Highlights and notes, by chapter. They have their own database, so an older tab left open can't block an upgrade. */
const NOTES = 'pac-notes';
async function notesTx(mode, fn) {
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open(NOTES, 1);
    r.onupgradeneeded = () => r.result.createObjectStore('chapters', { keyPath: ['lookupId', 'book', 'chapter'] });
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const t = db.transaction('chapters', mode);
      const out = fn(t.objectStore('chapters'));
      t.oncomplete = () => resolve(out?.result);
      t.onerror = t.onabort = () => reject(t.error);
    });
  } finally { db.close(); }
}
const sessionNotes = () => JSON.parse(sessionStorage.getItem('pac.notes') ?? '[]');

export const chapterNotes = {
  /** Every chapter of a course that has notes: { lookupId, book, chapter, notes }. */
  async all(lookupId) {
    const rows = shared() ? sessionNotes() : await notesTx('readonly', (s) => s.getAll());
    return rows.filter((r) => r.lookupId === lookupId).sort((a, b) => a.chapter - b.chapter);
  },
  async get(lookupId, book, chapter) {
    return (await this.all(lookupId)).find((r) => r.book === book && r.chapter === chapter)?.notes ?? [];
  },
  async put(lookupId, book, chapter, notes) {
    const row = { lookupId, book, chapter, notes };
    const other = (r) => r.lookupId !== lookupId || r.book !== book || r.chapter !== chapter;
    if (shared()) return sessionStorage.setItem('pac.notes', JSON.stringify([...sessionNotes().filter(other), ...(notes.length ? [row] : [])]));
    await notesTx('readwrite', (s) => (notes.length ? s.put(row) : s.delete([lookupId, book, chapter])));
  },
  async remove(lookupId) {
    for (const r of await this.all(lookupId)) await this.put(lookupId, r.book, r.chapter, []);
  },
};

/** "Not you? Remove from this device": the name, every code and all cached data. */
export async function forgetEverything() {
  localStorage.clear();
  sessionStorage.clear();
  for (const name of [DB, NOTES]) await new Promise((resolve) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = r.onerror = r.onblocked = () => resolve(); });
}
