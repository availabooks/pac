/** Pointing a connector that is already in use at another registry (connector.json: "registry"). */
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { newSigningKey, toB64u } from '@pacport/core';
import { countersign, makeEntry, signList } from '@pacport/registry';
import { asyncDb } from '../src/db.js';
import { createRegistry } from '../src/registry.js';
import { SCHEMA } from '../src/schema.js';

const [old, steward, vendor] = [newSigningKey(), newSigningKey(), newSigningKey()];
const list = async (by, issued) => signList([countersign(await makeEntry('vendor_key', vendor.secret, { vendor_id: 'v', name: 'V', origin: 'https://v.test' }, '2026-01-01'), by.secret)], by.secret, issued);

async function connector(row) {
  const db = asyncDb(new DatabaseSync(':memory:'));
  await db.exec(SCHEMA);
  const columns = (await db.prepare('PRAGMA table_info(registry_cache)').all()).map((c) => c.name);
  if (!columns.includes('checkpoint')) await db.exec('ALTER TABLE registry_cache ADD COLUMN checkpoint TEXT');
  await db.prepare('INSERT INTO registry_cache (id, doc, issued, fetched, checkpoint) VALUES (1, ?, ?, ?, ?)').run(JSON.stringify(row.doc), row.issued, row.fetched ?? '2026-12-01T00:00:00Z', row.checkpoint ?? null);
  return async (doc) => createRegistry({ db, config: { url: 'https://r.test/list', steward_key: toB64u(steward.pub) }, egress: async () => Response.json(doc) }).refresh();
}

it('moves from a log to a list', async () => {
  const load = await connector({ doc: (await list(old, '2026-12-28')).list.entries, issued: 'log:57', checkpoint: '{"size":57}', fetched: new Date().toISOString() });
  expect((await load(await list(steward, '2026-12-01'))).vendors('2026-12-02')).toHaveLength(1);
});
it('moves to another steward whose list is older', async () => {
  const load = await connector({ doc: await list(old, '2026-12-28'), issued: '2026-12-28' });
  expect((await load(await list(steward, '2026-12-01'))).issued).toBe('2026-12-01');
});
it('still refuses an older list from the same steward', async () => {
  const load = await connector({ doc: await list(steward, '2026-12-28'), issued: '2026-12-28' });
  expect((await load(await list(steward, '2026-12-01'))).issued).toBe('2026-12-28');
});
