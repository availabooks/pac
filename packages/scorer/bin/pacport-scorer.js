#!/usr/bin/env node
// pacport-scorer: build and check scoring packages.
//   pack <source.json> --key-file <vendor-key> --out <dir> [--module <file.wasm>]
//       source.json: { "manifest": { vendor_id, assessment_id, version, title, kind, [book, edition, chapter], [limits] },
//                      "items": [{ id, kind, prompt, choices | max_length, answer, tolerance? }] }
//       Answer keys are moved out of the items into data.bin. The module defaults to the stock scorer.
//       Prints { package, dir }.
//   check <dir> --vendor-public <base64url>
//       checks a package's files, signature, items and module, and prints its ID.
//   statistics <scorer-url> --scorer-id <id> --vendor-id <id> --key-file <vendor-key> --package <package ID>
//       asks a scorer for a package's item statistics (ended months with at least 20 results), signing the
//       request with the vendor's registered key, and prints the scorer's signed report.
// Keys belong in a key management service; key files are for development only.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { fromB64u, keyId, utf8, canonicalJson, publicKeyFor, signCanonical } from '@pacport/core';
import { FILES, makePackage, openPackage } from '../src/package.js';
import { splitAnswerKey, STOCK_MODULE } from '../src/stock.js';

const [cmd, ...rest] = process.argv.slice(2);
const { values: o, positionals: p } = parseArgs({ args: rest, allowPositionals: true, options: {
  'key-file': { type: 'string' }, out: { type: 'string' }, module: { type: 'string' }, 'vendor-public': { type: 'string' },
  'scorer-id': { type: 'string' }, 'vendor-id': { type: 'string' }, package: { type: 'string' },
} });
const die = (m) => { console.error(m); process.exit(1); };
try {
  if (cmd === 'statistics') {
    if (!p[0] || !o['scorer-id'] || !o['vendor-id'] || !o['key-file'] || !o.package) die('usage: statistics <scorer-url> --scorer-id <id> --vendor-id <id> --key-file <file> --package <id>');
    const secret = fromB64u(JSON.parse(readFileSync(o['key-file'], 'utf8')).secret);
    const request = { type: 'pac-statistics-request/1', scorer_id: o['scorer-id'], vendor_id: o['vendor-id'], package: o.package, at: new Date().toISOString() };
    const r = await fetch(`${p[0].replace(/\/$/, '')}/pac/v1/statistics`, { method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ request, key_id: await keyId(publicKeyFor(secret)), signature: signCanonical(request, secret) }) });
    const out = await r.json();
    if (!r.ok) die(`${r.status} ${out.error ?? ''}`);
    console.log(JSON.stringify(out, null, 2));
  } else if (cmd === 'pack') {
    if (!p[0] || !o['key-file'] || !o.out) die('usage: pack <source.json> --key-file <file> --out <dir> [--module <file.wasm>]');
    const src = JSON.parse(readFileSync(p[0], 'utf8'));
    const { items, key } = splitAnswerKey(src.items);
    const secret = fromB64u(JSON.parse(readFileSync(o['key-file'], 'utf8')).secret);
    const module = new Uint8Array(o.module ? readFileSync(o.module) : STOCK_MODULE());
    const { id, files } = await makePackage({ manifest: src.manifest, items, data: utf8(canonicalJson(key)), module, secret });
    mkdirSync(o.out, { recursive: true });
    for (const [name, bytes] of Object.entries(files)) writeFileSync(join(o.out, name), bytes);
    console.log(JSON.stringify({ package: id, dir: o.out }));
  } else if (cmd === 'check') {
    const pub = fromB64u(o['vendor-public'] ?? '');
    const kid = await keyId(pub);
    const files = Object.fromEntries(FILES.map((f) => [f, new Uint8Array(readFileSync(join(p[0], f)))]));
    const pkg = await openPackage(files, (k) => (k === kid ? pub : undefined));
    console.log(JSON.stringify({ package: pkg.id, vendor_id: pkg.manifest.vendor_id, assessment_id: pkg.manifest.assessment_id, items: pkg.items.length }));
  } else die('commands: pack, check, statistics');
} catch (e) { die(e.code ? `${e.code}: ${e.message}` : e.message); }
