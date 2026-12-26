#!/usr/bin/env node
// pacport-witness: a C2SP tlog-witness for registry logs (https://c2sp.org/tlog-witness), meant to run on a
// machine the steward does not control.
//   pacport-witness --key <key-file> --name <witness name> --state <state-file> --log <origin>=<log key, base64url> ...
//                   [--listen 0.0.0.0:8792]
//   POST /add-checkpoint          the log submits a checkpoint and a consistency proof; answers with a cosignature
//   GET  /<sha256(origin)>/checkpoint   the last checkpoint cosigned for that log, with its signatures
//   GET  /                        the witness's name and verifier key
// The key file is a pacport-registry keygen file. The state file keeps the last checkpoint cosigned per log;
// it is written (and flushed) before a cosignature is returned, so a restart never lets the witness cosign
// a tree that does not extend one it cosigned before.
import { createServer } from 'node:http';
import { closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, writeSync } from 'node:fs';
import { parseArgs } from 'node:util';
import { fromB64u, publicKeyFor } from '@pacport/core';
import { witnessVerifierKey } from '../src/log.js';
import { addCheckpoint, originPath } from '../src/witness.js';

const { values: o } = parseArgs({ options: {
  key: { type: 'string' }, name: { type: 'string' }, state: { type: 'string' }, log: { type: 'string', multiple: true },
  listen: { type: 'string', default: '0.0.0.0:8792' },
} });
const die = (m) => { console.error(m); process.exit(1); };
if (!o.key || !o.name || !o.state || !o.log?.length) die('usage: pacport-witness --key <file> --name <name> --state <file> --log <origin>=<key> ...');
if (/[\s+]/.test(o.name) || !o.name.length || o.name.length > 255) die('the witness name has no spaces or "+"');

const secret = fromB64u(JSON.parse(readFileSync(o.key, 'utf8')).secret);
const witness = { name: o.name, secret };
const logs = new Map(o.log.map((l) => { const i = l.lastIndexOf('='); return [l.slice(0, i), fromB64u(l.slice(i + 1))]; }));
for (const [origin, key] of logs) if (!origin || key.length !== 32) die(`bad --log ${origin}`);

/** @type {Record<string, { size: number, root: string, note: string }>} */
const state = existsSync(o.state) ? JSON.parse(readFileSync(o.state, 'utf8')) : {};
function save(next) {
  const tmp = `${o.state}.tmp`;
  const fd = openSync(tmp, 'w', 0o600);
  writeSync(fd, JSON.stringify(next, null, 2) + '\n');
  fsyncSync(fd);
  closeSync(fd);
  renameSync(tmp, o.state);
}

// One request at a time: the check against the last checkpoint and the write that replaces it are atomic.
let queue = Promise.resolve();
const serially = (fn) => { const p = queue.then(fn, fn); queue = p.catch(() => {}); return p; };

const vkey = witnessVerifierKey(o.name, publicKeyFor(secret));
const byPath = () => new Map(Object.entries(state).map(([origin, r]) => [`/${originPath(origin)}`, r.note]));

const server = createServer((req, res) => {
  const send = (status, body, type = 'text/plain; charset=utf-8') => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }); res.end(body); };
  const url = new URL(req.url ?? '/', 'http://witness');
  if (req.method === 'GET' && url.pathname === '/') return send(200, `${o.name}\n${vkey}\n`);
  if (req.method === 'GET') { const note = byPath().get(url.pathname); return note ? send(200, note) : send(404, 'not found\n'); }
  if (req.method !== 'POST' || url.pathname !== '/add-checkpoint') return send(404, 'not found\n');
  const chunks = [];
  let size = 0;
  req.on('data', (c) => { size += c.length; if (size > 65536) { send(413, 'too large\n'); req.destroy(); } else chunks.push(c); });
  req.on('end', () => {
    if (res.writableEnded) return;
    serially(() => {
      const r = addCheckpoint({ body: Buffer.concat(chunks).toString('utf8'), logs, latest: (origin) => state[origin], witness });
      if (r.record) {
        const { origin, ...rec } = r.record;
        save({ ...state, [origin]: rec }); // on disk first: a failed write leaves the old record in force
        state[origin] = rec;
        console.log(`cosigned ${origin} at ${rec.size}`);
      } else console.log(`refused ${r.status}: ${r.body.trim()}`);
      send(r.status, r.body, r.contentType);
    }).catch((err) => { console.error(err); if (!res.writableEnded) send(500, 'error\n'); });
  });
});
const at = o.listen.lastIndexOf(':');
server.listen(Number(o.listen.slice(at + 1)), o.listen.slice(0, at), () => console.log(`witness ${vkey} listening on ${o.listen}, logs: ${[...logs.keys()].join(', ')}`));
