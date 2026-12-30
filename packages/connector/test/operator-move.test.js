import { describe, expect, it } from 'vitest';
import * as core from '@pacport/core';
import { loadWordLists } from '@pacport/core/wordlists';
import { createConnector } from '../src/app.js';
import { asyncDb } from '../src/db.js';
import { testDb } from './test-db.js';
import { createCodes, importCodeKey } from '../src/codes.js';

describe('moving to another operator', () => {
  it('gives a student a new code at the new operator and keeps the old one', async () => {
    const raw = await testDb();
    const key = await importCodeKey(core.toB64u(core.randomBytes(32)));
    // The connector makes the tables.
    await createConnector({
      config: { public_url: 'https://c.test', platforms: [], operators: [] },
      db: raw, codeKey: key, toolKey: { privateJwk: {}, publicJwk: {} }, wordLists: loadWordLists('v1'), staticFiles: {},
    });
    const db = asyncDb(raw);
    const codes = createCodes(db, key, () => '2026-12-29');
    const who = { platformId: 'p', deploymentId: 'd', contextId: 'c', subject: 's' };
    const first = await codes.findOrIssue({ ...who, operatorId: 'old-op' });
    expect((await codes.findOrIssue({ ...who, operatorId: 'old-op' })).code).toBe(first.code);
    const moved = await codes.findOrIssue({ ...who, operatorId: 'new-op' });
    expect(moved.code).not.toBe(first.code);
    expect(moved.enrollment.operator_id).toBe('new-op');
    expect((await codes.findOrIssue({ ...who, operatorId: 'new-op' })).code).toBe(moved.code);
    const rows = await db.prepare('SELECT operator_id FROM enrollments WHERE subject = ? AND retired_on IS NULL ORDER BY id').all('s');
    expect(rows.map((r) => r.operator_id)).toEqual(['old-op', 'new-op']);
  });
});
