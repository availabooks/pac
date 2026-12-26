/**
 * A witness for the registry log, speaking the C2SP tlog-witness protocol (https://c2sp.org/tlog-witness).
 *
 * The log (here the steward) posts each new checkpoint to `<prefix>/add-checkpoint` with the size of the last
 * checkpoint this witness cosigned and a consistency proof from that one to the new one. The witness checks
 * the log's signature and the proof, records the new checkpoint, and answers with its cosignature
 * (C2SP tlog-cosignature, cosignature/v1, Ed25519). A witness never cosigns a checkpoint that does not extend
 * the last one it cosigned, so a steward cannot show different logs to different readers without a witness
 * refusing.
 *
 * addCheckpoint() is the protocol's decision, free of I/O; submitCheckpoint() is the log's side.
 */
import { sha256 } from '@noble/hashes/sha2.js';
import { utf8, PacError } from '@pacport/core';
import { consistencyProof, cosignCheckpoint, verifyCheckpoint, verifyConsistency, verifyCosignatures } from './log.js';

const MAX_PROOF = 63;
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const EMPTY_ROOT = sha256(new Uint8Array(0));
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/** The monitoring path for an origin: the lowercase hex SHA-256 of the origin. */
export const originPath = (origin) => `${hex(sha256(utf8(origin)))}/checkpoint`;

const reply = (status, body = '', contentType = 'text/plain; charset=utf-8') => ({ status, body, contentType });

/**
 * Decides an add-checkpoint request.
 * @param {{ body: string, logs: Map<string, Uint8Array>, latest: (origin: string) => ({ size: number, root: string, note: string } | undefined),
 *   witness: { name: string, secret: Uint8Array }, time?: number }} o
 *   logs: origin -> the log's Ed25519 key (the steward key). latest: the last checkpoint cosigned for an origin.
 * @returns {{ status: number, body: string, contentType: string, record?: { origin: string, size: number, root: string, note: string } }}
 *   record: what to store (before answering) when the status is 200.
 */
export function addCheckpoint(o) {
  const split = o.body.indexOf('\n\n');
  if (split < 0) return reply(400, 'missing the empty line before the checkpoint\n');
  const head = o.body.slice(0, split).split('\n');
  const note = o.body.slice(split + 2);
  const m = /^old (0|[1-9][0-9]*)$/.exec(head[0]);
  if (!m || !Number.isSafeInteger(Number(m[1]))) return reply(400, 'bad old size line\n');
  const old = Number(m[1]);
  const proofLines = head.slice(1);
  if (proofLines.length > MAX_PROOF) return reply(400, 'too many proof lines\n');
  let proof;
  try {
    proof = proofLines.map((l) => { const h = unb64(l); if (h.length !== 32 || b64(h) !== l) throw new Error(); return h; });
  } catch { return reply(400, 'bad proof line\n'); }

  const origin = note.slice(0, note.indexOf('\n'));
  const key = o.logs.get(origin);
  if (!key) return reply(404, 'unknown log\n');
  let cp;
  try {
    cp = verifyCheckpoint(note, origin, key);
  } catch (err) {
    return err instanceof PacError && err.code === 'bad_signature' ? reply(403, 'not signed by the log\n') : reply(400, 'bad checkpoint\n');
  }
  if (old > cp.size) return reply(400, 'old size is larger than the checkpoint\n');
  const last = o.latest(origin) ?? { size: 0, root: b64(EMPTY_ROOT) };
  if (old !== last.size) return reply(409, `${last.size}\n`, 'text/x.tlog.size');
  if (cp.size === 0 && b64(cp.root) !== b64(EMPTY_ROOT)) return reply(422, 'an empty tree has the empty root\n');
  if (old === 0 && proof.length) return reply(422, 'no proof is needed from the empty tree\n');
  if (old === cp.size && b64(cp.root) !== last.root) return reply(422, 'same size, different root\n');
  if (old > 0 && old < cp.size && !verifyConsistency(old, cp.size, unb64(last.root), cp.root, proof)) return reply(422, 'the consistency proof does not verify\n');

  const cosigned = cosignCheckpoint(note, { ...o.witness, time: o.time });
  const line = cosigned.trimEnd().split('\n').pop();
  return { ...reply(200, `${line}\n`), record: { origin, size: cp.size, root: b64(cp.root), note: cosigned } };
}

/** Adds signature lines to a note, replacing any earlier line with the same name and key ID. */
export function addSignatureLines(note, lines) {
  const split = note.lastIndexOf('\n\n');
  if (split < 0 || !note.endsWith('\n')) throw new PacError('invalid_note', 'not a signed note');
  const id = (l) => { const m = /^— (\S+) ([A-Za-z0-9+/=]+)$/.exec(l); return m ? `${m[1]} ${b64(unb64(m[2]).slice(0, 4))}` : l; };
  const added = new Set(lines.map(id));
  const kept = note.slice(split + 2).split('\n').filter(Boolean).filter((l) => !added.has(id(l)));
  return `${note.slice(0, split + 1)}\n${[...kept, ...lines].join('\n')}\n`;
}

/**
 * The log's side: posts a checkpoint to a witness, retrying once with the size the witness reports
 * (409), and returns the note with the witness's cosignature added after checking it.
 * @param {{ url: string, note: string, leaves: Uint8Array[], witness: { name: string, pub: Uint8Array },
 *   oldSize?: number, fetch?: typeof fetch }} o url: the witness's submission prefix. leaves: the log's leaf hashes.
 */
export async function submitCheckpoint(o) {
  const f = o.fetch ?? fetch;
  const size = o.leaves.length;
  let old = Math.min(o.oldSize ?? 0, size);
  for (let attempt = 0; attempt < 2; attempt++) {
    const proof = consistencyProof(o.leaves, old, size).map(b64);
    const body = `old ${old}\n${proof.map((p) => `${p}\n`).join('')}\n${o.note}`;
    const r = await f(`${o.url.replace(/\/$/, '')}/add-checkpoint`, { method: 'POST', body, headers: { 'content-type': 'text/plain' } });
    const text = await r.text();
    if (r.status === 409 && attempt === 0) {
      const reported = /^(0|[1-9][0-9]*)\n$/.exec(text);
      if (!reported || Number(reported[1]) > size) throw new PacError('witness_refused', `${o.witness.name}: it has cosigned a larger tree (${text.trim()})`);
      old = Number(reported[1]);
      continue;
    }
    if (r.status !== 200) throw new PacError('witness_refused', `${o.witness.name}: ${r.status} ${text.trim()}`);
    // Keep only a line that is a valid cosignature by this witness; anything else in the answer is ignored.
    const line = text.split('\n').find((l) => l && verifyCosignatures(addSignatureLines(o.note, [l]), [o.witness]).length);
    if (!line) throw new PacError('witness_refused', `${o.witness.name}: no valid cosignature in its answer`);
    return addSignatureLines(o.note, [line]);
  }
  throw new PacError('witness_refused', `${o.witness.name}: size conflict`);
}

