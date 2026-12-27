// Writes consistency proofs from @pacport/registry for 70 leaves ("entry 0" ... "entry 69"), every pair of
// sizes, for the Go check (main.go) to compare with golang.org/x/mod/sumdb/tlog.
import { writeFileSync } from 'node:fs';
import { consistencyProof, leafHash } from '../../packages/registry/src/log.js';
const b64 = (b) => Buffer.from(b).toString('base64');
const leaves = Array.from({ length: 70 }, (_, i) => leafHash(new TextEncoder().encode(`entry ${i}`)));
const proofs = {};
for (let n = 1; n <= 70; n++) for (let m = 0; m <= n; m++) proofs[`${m},${n}`] = consistencyProof(leaves, m, n).map(b64);
writeFileSync(process.argv[2] ?? 'proofs.json', JSON.stringify({ leaves: leaves.map(b64), proofs }));
