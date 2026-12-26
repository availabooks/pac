import { describe, expect, it } from 'vitest';
import * as core from '@pacport/core';
import { consistencyProof, leafHash, signCheckpoint, treeHash, verifyConsistency, verifyCosignatures } from '../src/log.js';
import { addCheckpoint, addSignatureLines, originPath, submitCheckpoint } from '../src/witness.js';

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const unhex = (h) => Uint8Array.from(h.match(/../g) ?? [], (x) => parseInt(x, 16));
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const leaves = Array.from({ length: 70 }, (_, i) => leafHash(core.utf8(`entry ${i}`)));

describe('consistency proofs (RFC 9162)', () => {
  it('matches the RFC 6962 reference proofs', () => {
    const ref = ['', '00', '10', '2021', '3031', '40414243', '5051525354555657', '606162636465666768696a6b6c6d6e6f'].map((h) => leafHash(unhex(h)));
    expect(consistencyProof(ref, 1, 8).map(hex)).toEqual(['96a296d224f285c67bee93c30f8a309157f0daa35dc5b87e410b78630a09cfc7',
      '5f083f0a1a33ca076a95279832580db3e0ef4584bdff1f54c8a360f50de3031e', '6b47aaf29ee3c2af9af889bc1fb9254dabd31177f16232dd6aab035ca39bf6e4']);
    expect(consistencyProof(ref, 6, 8).map(hex)).toEqual(['0ebc5d3437fbe2db158b9f126a1d118e308181031d0a949f8dededebc558ef6a',
      'ca854ea128ed050b41b35ffc1b87b8eb2bde461e9e3b5596ece6b9d5975a0ae0', 'd37ee418976dd95753c1c73862b9398fa2a2cf9b4ff0fdfe8b30cd95209614b7']);
    expect(consistencyProof(ref, 2, 5).map(hex)).toEqual(['5f083f0a1a33ca076a95279832580db3e0ef4584bdff1f54c8a360f50de3031e',
      'bc1a0643b12e4d2d7c77918f44e0f4f79a838b6cf9ec5b5c283e1f4d88599e6b']);
  });

  it('proves and checks every pair of sizes up to 70', () => {
    for (let n = 1; n <= 70; n++) {
      const newRoot = treeHash(leaves, 0, n);
      for (let m = 0; m <= n; m++) {
        const oldRoot = treeHash(leaves, 0, m);
        const proof = consistencyProof(leaves, m, n);
        expect(verifyConsistency(m, n, oldRoot, newRoot, proof)).toBe(true);
        if (m > 0 && m < n) {
          expect(proof.length).toBeLessThanOrEqual(2 * Math.ceil(Math.log2(n)));
          const bent = proof.map((h, i) => (i === 0 ? Uint8Array.from(h, (x, j) => (j === 0 ? x ^ 1 : x)) : h));
          expect(verifyConsistency(m, n, oldRoot, newRoot, bent)).toBe(false);
          expect(verifyConsistency(m, n, treeHash(leaves, 1, m + 1), newRoot, proof)).toBe(false);
          if (n < 70) expect(verifyConsistency(m, n, oldRoot, treeHash(leaves, 1, n + 1), proof)).toBe(false);
          if (n < 70) expect(verifyConsistency(m, n + 1, oldRoot, treeHash(leaves, 0, n + 1), proof)).toBe(false);
        }
      }
    }
  });
});

describe('witness (C2SP tlog-witness)', () => {
  const origin = 'pacport-test-registry';
  const steward = core.newSigningKey();
  const other = core.newSigningKey();
  const w = core.newSigningKey();
  const witness = { name: 'pine64.example/witness', secret: w.secret };
  const logs = new Map([[origin, steward.pub]]);
  const cp = (n, key = steward.secret, o = origin) => signCheckpoint(o, n, treeHash(leaves, 0, n), key);
  const body = (old, n, proof = consistencyProof(leaves, old, n), note = cp(n)) => `old ${old}\n${proof.map((h) => `${b64(h)}\n`).join('')}\n${note}`;

  function witnessHost() {
    const state = {};
    const post = (b) => {
      const r = addCheckpoint({ body: b, logs, latest: (o) => state[o], witness, time: 1798000000 });
      if (r.record) { const { origin: o, ...rec } = r.record; state[o] = rec; }
      return r;
    };
    return { state, post };
  }

  it('cosigns a first checkpoint, then only checkpoints that extend it', () => {
    const { state, post } = witnessHost();
    const first = post(body(0, 10));
    expect(first.status).toBe(200);
    expect(first.body).toMatch(/^— pine64\.example\/witness \S+\n$/);
    expect(verifyCosignatures(addSignatureLines(cp(10), [first.body.trim()]), [{ name: witness.name, pub: w.pub }])).toHaveLength(1);
    expect(state[origin].size).toBe(10);

    const conflict = post(body(0, 20));
    expect([conflict.status, conflict.body, conflict.contentType]).toEqual([409, '10\n', 'text/x.tlog.size']);
    expect(post(body(10, 20)).status).toBe(200);
    expect(state[origin].size).toBe(20);
    expect(post(body(20, 20, [])).status).toBe(200); // the same checkpoint again
  });

  it('refuses a proof that does not verify, and keeps its record', () => {
    const { state, post } = witnessHost();
    post(body(0, 10));
    const forked = leaves.map((h, i) => (i === 3 ? leafHash(core.utf8('changed')) : h));
    const note = signCheckpoint(origin, 20, treeHash(forked, 0, 20), steward.secret);
    expect(post(body(10, 20, consistencyProof(forked, 10, 20), note)).status).toBe(422);
    expect(post(body(10, 20, consistencyProof(leaves, 10, 20), note)).status).toBe(422);
    expect(state[origin].size).toBe(10);
  });

  it('answers each kind of bad request as the protocol says', () => {
    const { post } = witnessHost();
    expect(post(body(0, 10, [], cp(10, steward.secret, 'another-log'))).status).toBe(404);
    expect(post(body(0, 10, [], cp(10, other.secret))).status).toBe(403);
    expect(post(body(11, 10, [])).status).toBe(400);
    expect(post(body(0, 10, [leaves[0]])).status).toBe(422);
    expect(post(`old 01\n\n${cp(10)}`).status).toBe(400);
    expect(post(`old 0\n${cp(10)}`).status).toBe(400);
    expect(post(body(0, 10, Array(64).fill(leaves[0]))).status).toBe(400);
    expect(post(body(0, 0, [], signCheckpoint(origin, 0, leaves[0], steward.secret))).status).toBe(422);
    post(body(0, 10));
    expect(post(body(10, 10, [], signCheckpoint(origin, 10, leaves[0], steward.secret))).status).toBe(422);
    expect(post(body(10, 5, [])).status).toBe(400); // smaller than the last one cosigned
  });

  it('lets the log catch up with the size the witness reports', async () => {
    const { post } = witnessHost();
    const fetch = async (_url, init) => { const r = post(init.body); return new Response(r.body, { status: r.status, headers: { 'content-type': r.contentType } }); };
    const pub = { name: witness.name, pub: w.pub };
    const at10 = await submitCheckpoint({ url: 'http://w', note: cp(10), leaves: leaves.slice(0, 10), witness: pub, fetch });
    expect(verifyCosignatures(at10, [pub])).toHaveLength(1);
    const at30 = await submitCheckpoint({ url: 'http://w', note: cp(30), leaves: leaves.slice(0, 30), witness: pub, fetch });
    expect(verifyCosignatures(at30, [pub])).toHaveLength(1);
    expect(at30.split('— ').length).toBe(3); // the steward's signature and one cosignature
    await expect(submitCheckpoint({ url: 'http://w', note: cp(20), leaves: leaves.slice(0, 20), witness: pub, fetch })).rejects.toThrow(/larger tree/);
    const liar = async (u, init) => { const r = await fetch(u, init); return new Response(`— ${witness.name} ${b64(new Uint8Array(76))}\n`, { status: r.status }); };
    await expect(submitCheckpoint({ url: 'http://w', note: cp(40), leaves: leaves.slice(0, 40), witness: pub, fetch: liar, oldSize: 30 })).rejects.toThrow(/no valid cosignature/);
  });

  it('names the monitoring path by the hash of the origin', () => {
    expect(originPath('example.com/log')).toMatch(/^[0-9a-f]{64}\/checkpoint$/);
  });
});
