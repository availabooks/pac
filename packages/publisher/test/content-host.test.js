import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkContentHost } from '../../conformance/src/index.js';
import { createContentHost } from '../src/content-host.js';
import { build, bundleFiles } from '../src/index.js';

const out = join(mkdtempSync(join(tmpdir(), 'pac-host-')), 'b');
const manifest = await build(new URL('../../../examples/books/pond-life', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), out, { publisherId: 'p', bookId: 'pond-life', edition: '1.0', published: '2026-12-22' });
const host = createContentHost(bundleFiles([out]));
const HOST = 'https://book-content.test';
const failed = async (handler) => (await checkContentHost(HOST, manifest, { all: true, fetch: (u, init) => handler(new Request(u, init)) })).filter((r) => !r.ok).map((r) => r.id);

it('passes the content host checks', async () => expect(await failed(host)).toEqual([]));

it('fails a host that varies its answer, sets cookies, serves other pages or changes a file', async () => {
  const changed = (f) => async (req) => f(req, await host(req));
  const withHeader = (r, k, v) => { const h = new Headers(r.headers); h.append(k, v); return new Response(r.body, { status: r.status, headers: h }); };
  expect(await failed(changed((_, r) => withHeader(r, 'set-cookie', 'id=1')))).toContain('content.no_cookies');
  expect(await failed(changed((req, r) => (req.headers.get('origin') ? new Response(null, { status: 403 }) : r)))).toEqual(['content.same_answer']);
  expect(await failed(changed((req, r) => (new URL(req.url).pathname === '/' ? new Response('hello') : r)))).toEqual(['content.files_only']);
  expect(await failed(changed((_, r) => (r.ok ? new Response('other', { headers: r.headers }) : r)))).toEqual(['content.files']);
});

it('says nothing about a file that cannot be read', async () => {
  const r = await createContentHost(async () => { throw new Error('disk path'); })({ url: `${HOST}/files/${'a'.repeat(64)}`, method: 'GET' });
  expect([r.status, await r.text()]).toEqual([503, '']);
});
