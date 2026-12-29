import { describe, expect, it } from 'vitest';
import { newSigningKey, toB64u } from '@pacport/core';
import { countersign, makeEntry, openRegistry, signList } from '../src/index.js';

describe('registry list', async () => {
  const steward = newSigningKey(), vendor = newSigningKey(), op = newSigningKey();
  const v = countersign(await makeEntry('vendor_key', vendor.secret, { vendor_id: 'vendor-a', name: 'Vendor A', origin: 'https://vendor.test' }, '2026-01-01'), steward.secret);
  const o = countersign(await makeEntry('operator', op.secret, { operator_id: 'op', name: 'Op', course_mode_origin: 'https://c.test', feed_endpoint: 'https://o.test' }, '2026-01-01'), steward.secret);
  const rev = countersign(await makeEntry('revocation', steward.secret, { revoked_key_id: v.entry.key_id, revoked_from: '2026-12-01', reason: 'rotated' }, '2026-12-01'), steward.secret);
  const doc = await signList([v, o, rev], steward.secret, '2026-12-22');

  it('verifies and answers key status by date', async () => {
    const r = await openRegistry(doc, steward.pub);
    expect(r.rejected).toEqual([]);
    expect(r.validAt(v.entry.key_id, '2026-11-30').ok).toBe(true);
    expect(r.validAt(v.entry.key_id, '2026-12-01').reason).toBe('revoked_key');
    expect(r.validAt(v.entry.key_id, '2025-12-31').reason).toBe('not_yet_valid');
    expect(r.operator('op', '2026-12-22').course_mode_origin).toBe('https://c.test');
  });
  it('gives a publisher\'s content host from its newest valid entry, and takes only an https origin', async () => {
    const [k1, k2] = [newSigningKey(), newSigningKey()];
    const pub = async (k, from, origin) => countersign(await makeEntry('publisher_key', k.secret, { publisher_id: 'p', name: 'P', ...(origin ? { content_origin: origin } : {}) }, from), steward.secret);
    const r = await openRegistry(await signList([await pub(k1, '2026-01-01', 'https://content.test'), await pub(k2, '2026-06-01')], steward.secret, '2026-12-22'), steward.pub);
    expect(r.contentOrigin('p', '2026-05-31')).toBe('https://content.test');
    expect(r.contentOrigin('p', '2026-06-01')).toBeUndefined();
    expect(r.contentOrigin('q', '2026-05-31')).toBeUndefined();
    for (const bad of ['http://content.test', 'https://content.test/', 'https://content.test/x', 'https://u@content.test', "https://content.test;script-src", 'https://a.test https://b.test'])
      await expect(pub(k1, '2026-01-01', bad)).rejects.toThrow(/content_origin/);
    await expect(makeEntry('vendor_key', k1.secret, { vendor_id: 'v', name: 'V', origin: 'https://v.test', content_origin: 'https://content.test' }, '2026-01-01')).rejects.toThrow(/content_origin/);
  });
  describe('approvals', async () => {
    const pub = newSigningKey(), rival = newSigningKey(), pkg = 'ab'.repeat(32), other = 'cd'.repeat(32), day = '2026-12-22';
    const sign = async (type, key, fields, from = '2026-01-01') => countersign(await makeEntry(type, key.secret, fields, from), steward.secret);
    const approval = (key, change = {}, from) => sign('assessment_approval', key, { publisher_id: 'p', book_id: 'b', editions: ['1.0', '1.1'], vendor_id: 'vendor-a', assessment_id: 'quiz', package: pkg, approved_by: ['author', 'publisher'], ...change }, from);
    const base = [v, await sign('publisher_key', pub, { publisher_id: 'p', name: 'P' }), await sign('publisher_key', rival, { publisher_id: 'rival', name: 'R' }),
      ...await Promise.all([pkg, other].map((x) => sign('scoring_package', vendor, { vendor_id: 'vendor-a', assessment_id: 'quiz', package: x, scorers: ['s'], services: [] })))];
    const ask = { publisherId: 'p', book: 'b', edition: '1.0', vendorId: 'vendor-a', assessmentId: 'quiz', pkg };
    const open = async (...more) => openRegistry(await signList([...base, ...more], steward.secret, day), steward.pub);
    const good = await approval(pub);

    it('covers one exact package for the named editions of the publisher\'s own book', async () => {
      const r = await open(good);
      expect(r.rejected).toEqual([]);
      expect(r.approvalFor(ask, day)?.id).toBe(`assessment_approval:p:b:${pkg.slice(0, 16)}:2026-01-01`);
      expect(r.approvalFor({ ...ask, edition: '1.1' }, day)).toBeTruthy();
      for (const wrong of [{ edition: '1.2' }, { book: 'c' }, { publisherId: 'rival' }, { vendorId: 'vendor-b' }, { assessmentId: 'quiz-2' }, { pkg: other }, { pkg: undefined }]) expect(r.approvalFor({ ...ask, ...wrong }, day)).toBeUndefined();
      expect(r.approvalFor(ask, '2025-12-31')).toBeUndefined();
      // The publisher's key still answers for itself: the approval doesn't stand in for it.
      expect(r.validAt(good.entry.key_id, day).entry.type).toBe('publisher_key');
    });
    it('means nothing when another publisher\'s key signed it', async () => expect((await open(await approval(rival))).approvalFor(ask, day)).toBeUndefined());
    it('ends when it, the package or the publisher\'s key is withdrawn, and withdrawing it leaves the package alone', async () => {
      const revoke = (id) => sign('revocation', steward, { revoked_key_id: id, revoked_from: '2026-12-01', reason: 'withdrawn' }, '2026-12-01');
      for (const id of [good.entry.id, pkg, good.entry.key_id]) {
        const r = await open(good, await revoke(id));
        expect(r.approvalFor(ask, '2026-11-30')).toBeTruthy();
        expect(r.approvalFor(ask, day)).toBeUndefined();
        expect(!!r.packageEntry(pkg, day)).toBe(id !== pkg);
      }
      expect((await open(good, await revoke(good.entry.id), await approval(pub, {}, '2026-12-15'))).approvalFor(ask, day)).toBeTruthy();
    });
    it('needs both the author and the publisher', async () => {
      for (const approved_by of [['publisher'], ['author'], ['publisher', 'author'], undefined]) await expect(approval(pub, { approved_by })).rejects.toThrow(/approved_by/);
    });
  });
  it('rejects a list signed by another key, a tampered list and an old list', async () => {
    await expect(openRegistry(doc, newSigningKey().pub)).rejects.toThrow(/unknown_key/);
    const t = structuredClone(doc); t.list.entries[0].entry.origin = 'https://evil.test';
    await expect(openRegistry(t, steward.pub)).rejects.toThrow(/bad_signature/);
    await expect(openRegistry(doc, steward.pub, { notBefore: '2026-12-23' })).rejects.toThrow(/older/);
  });
  it('drops an entry whose subject signature is wrong', async () => {
    const bad = countersign({ entry: v.entry, subject_sig: toB64u(new Uint8Array(64)) }, steward.secret);
    const r = await openRegistry(await signList([bad], steward.secret, '2026-12-22'), steward.pub);
    expect(r.entries).toHaveLength(0);
    expect(r.rejected[0].reason).toBe('subject_sig');
  });
});
