// Where a book's files come from (spec: Content hosts): its publisher's host when the registry lists one, and nowhere else.
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { newSigningKey, toB64u } from '@pacport/core';
import { countersign, makeEntry, signList } from '@pacport/registry';
import { createContentHost } from '../../publisher/src/content-host.js';
import { build, bundleFiles, sign } from '../../publisher/src/index.js';

const OPS = 'https://operator.test', HOST = 'https://book-content.test';
const steward = newSigningKey(), publisher = newSigningKey(), other = newSigningKey();
const dir = join(mkdtempSync(join(tmpdir(), 'pac-client-')), 'b');
await build(new URL('../../../examples/books/pond-life', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), dir, { publisherId: 'pub', bookId: 'pond-life', edition: '1.0', published: '2026-12-22' });
const host = createContentHost(bundleFiles([dir]));

let asked, hostDown, entries;
const entry = async (key, id, origin) => countersign(await makeEntry('publisher_key', key.secret, { publisher_id: id, name: id, ...(origin ? { content_origin: origin } : {}) }, '2026-01-01'), steward.secret);
beforeEach(async () => {
  asked = [];
  hostDown = false;
  entries = [await entry(publisher, 'pub', HOST), await entry(other, 'other')];
  await sign(dir, publisher.secret);
  vi.resetModules();
  vi.stubGlobal('__PAC_CONFIG__', { operatorApi: OPS, publisherKeys: [], stewardKey: toB64u(steward.pub), registryOrigin: '', witnesses: '' });
  vi.stubGlobal('fetch', async (url, init) => {
    asked.push({ url: String(url), init });
    const { origin, pathname } = new URL(url);
    if (origin === HOST) { if (hostDown) throw new TypeError('failed'); return host({ url, method: 'GET' }); }
    if (pathname === '/registry/vendors') return entries ? Response.json(await signList(entries, steward.secret, '2026-12-22')) : new Response('', { status: 500 });
    return new Response(readFileSync(join(dir, pathname.replace('/books/pond-life/1.0/', ''))));
  });
});
afterEach(() => vi.unstubAllGlobals());
const read = async () => {
  const { loadManifest, verifiedFile } = await import('../src/reader.js');
  return verifiedFile(await loadManifest('pond-life', '1.0'), 'ch1.html');
};

it('asks the publisher\'s content host for files, with nothing but the hash, and the operator only for the manifest', async () => {
  expect((await read()).type).toBe('text/html');
  const files = asked.filter((a) => a.url.includes('/files/'));
  expect(files).toHaveLength(1);
  expect(files[0].url).toMatch(/^https:\/\/book-content\.test\/files\/[0-9a-f]{64}$/);
  expect(files[0].init).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'error' });
  expect(files[0].init.headers).toBeUndefined();
});

it('says so when the content host is down, and does not turn to the operator', async () => {
  hostDown = true;
  await expect(read()).rejects.toThrow('book_unreachable');
  expect(asked.some((a) => a.url.startsWith(OPS) && a.url.includes('/files/'))).toBe(false);
});

it('uses the operator\'s mirror for a publisher without a content host', async () => {
  entries = [await entry(publisher, 'pub')];
  await read();
  expect(asked.at(-1).url).toMatch(/^https:\/\/operator\.test\/books\/pond-life\/1\.0\/files\//);
});

it('refuses a book signed by another registered publisher', async () => {
  await sign(dir, other.secret);
  await expect(read()).rejects.toThrow('hash_mismatch');
});
