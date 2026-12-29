// Transport option C end to end, in one process: the client's item API code, the dev operator's Oblivious HTTP
// relay and the sample vendor's gateway, with a steward-signed registry.
import { beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as core from '@pacport/core';
import { countersign, makeEntry, openRegistry, signList } from '@pacport/registry';
import { createVendor } from '@pacport/vendor-sdk';
import { createOperator } from '../../dev-operator/src/app.js';
import { openStore } from '../../dev-operator/src/store.js';
import { createVendorApp } from '../../dev-vendor/src/app.js';
import { itemApiEntry, openItemApi } from '../src/itemapi.js';
import { checkItems, parseRich, MAX_IMAGE_BYTES } from '../src/items.js';

const OPS = 'https://operator.test', CLIENT = 'https://client.test', VENDOR = 'https://vendor.test';
const today = new Date().toISOString().slice(0, 10);
const assessments = JSON.parse(readFileSync(new URL('../../dev-vendor/data/assessments.json', import.meta.url), 'utf8'));
const steward = core.newSigningKey(), opKey = core.newSigningKey(), vendorKey = core.newSigningKey(), ohttpSecret = core.randomBytes(32);

let operator, vendorApp, registry, code, profile;
/** What each party received: [host, method, path, content type, body text]. */
let seen = [];
let tamper = null;

const route = async (req) => {
  const u = new URL(req.url);
  const text = await req.clone().text().catch(() => '');
  seen.push({ host: u.host, method: req.method, path: u.pathname, type: req.headers.get('content-type'), text, headers: [...req.headers.keys()] });
  if (u.host === 'operator.test') return operator(req);
  if (u.host === 'vendor.test') {
    const res = await vendorApp(req);
    return tamper ? tamper(u, res) : res;
  }
  throw new Error('unrouted ' + u.host);
};
const fetchVia = (url, init) => route(new Request(url, init));
const postTo = (handler, url, body) => handler(new Request(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }));

async function authorize() {
  const ak = await core.deriveAssessmentKeys(code, 'sample-vendor', 'pond-quiz-1');
  const body = { lookup_id: profile.lookupId, vendor_id: 'sample-vendor', assessment_id: 'pond-quiz-1', assess_pub: core.toB64u(ak.pub) };
  const r = await postTo(operator, `${OPS}/authorizations`, { ...body, signature: core.signCanonical({ action: 'authorize', ...body }, profile.signSecret) });
  expect(r.status).toBe(201);
  return { auth: await r.json(), ak };
}

beforeAll(async () => {
  const doc = await signList([
    countersign(await makeEntry('operator', opKey.secret, { operator_id: 'dev-operator', name: 'Dev', course_mode_origin: CLIENT, feed_endpoint: OPS }, '2026-01-01'), steward.secret),
    countersign(await makeEntry('vendor_key', vendorKey.secret, { vendor_id: 'sample-vendor', name: 'Sample Vendor', origin: VENDOR,
      item_api_url: `${VENDOR}/pac/v1/gateway`, ohttp_config_url: `${VENDOR}/pac/v1/ohttp-keys` }, '2026-01-01'), steward.secret),
  ], steward.secret, today);
  registry = await openRegistry(doc, steward.pub);
  operator = await createOperator({ db: openStore(':memory:'), operatorId: 'dev-operator', publicUrl: OPS, courseModeOrigin: CLIENT,
    authSecret: opKey.secret, bundlesDir: '/nonexistent', checks: {}, fetch: fetchVia,
    assessments: [{ vendor_id: 'sample-vendor', assessment_id: 'pond-quiz-1', title: 'Pond Life Quiz' }], registry: async () => registry });
  const vendor = await createVendor({ vendorId: 'sample-vendor', secret: vendorKey.secret, registry: async () => registry, fetch: fetchVia, ohttp: { secret: ohttpSecret } });
  vendorApp = createVendorApp({ vendor, assessments, staticFiles: {} });
  code = core.generateCode();
  profile = await core.deriveProfile(code);
  expect((await postTo(operator, `${OPS}/profiles`, { lookup_id: profile.lookupId, sign_pub: core.toB64u(profile.signPub), enc_pub: core.toB64u(profile.encPub) })).status).toBe(201);
});

describe('item API through the relay (option C)', () => {
  it('finds the vendor’s item API in the registry', () => {
    expect(itemApiEntry(registry, 'sample-vendor', today)?.item_api_url).toBe(`${VENDOR}/pac/v1/gateway`);
    expect(itemApiEntry(registry, 'other-vendor', today)).toBe(null);
  });

  it('gets items and sends answers; the operator relays them without reading them, and the result reaches the feed', async () => {
    const { auth, ak } = await authorize();
    seen = [];
    const api = await openItemApi({ vendorId: 'sample-vendor', registry, operatorApi: OPS, today, fetch: fetchVia });
    const items = await api.post('/pac/v1/items', { authorization: auth.authorization });
    expect(items.status).toBe(200);
    expect(checkItems(items.body.items)).toHaveLength(4);
    expect(JSON.stringify(items.body)).not.toContain('"answer"');
    const answers = [{ id: 'q1', value: 1 }, { id: 'q2', value: [3, 0, 1] }, { id: 'q3', value: 6 }, { id: 'q4', value: 'Tadpole' }];
    expect(await api.post('/pac/v1/answers', { authorization: auth.authorization, answers })).toEqual({ status: 200, body: { status: 'received' } });
    expect((await api.post('/pac/v1/answers', { authorization: auth.authorization, answers })).status).toBe(403); // used up

    // The client spoke only to the operator, and the operator passed on only ciphertext.
    const fromClient = seen.filter((s) => s.host === 'operator.test' && s.path.startsWith('/relay/'));
    const toVendor = seen.filter((s) => s.host === 'vendor.test');
    expect(fromClient.map((s) => s.path)).toEqual(['/relay/sample-vendor/keys', '/relay/sample-vendor', '/relay/sample-vendor', '/relay/sample-vendor']);
    for (const s of fromClient.filter((x) => x.method === 'POST')) {
      expect(s.type).toBe('message/ohttp-req');
      expect(s.text).not.toContain(auth.authorization.slice(0, 40));
      expect(s.text).not.toContain('Tadpole');
    }
    for (const s of toVendor.filter((x) => x.method === 'POST')) expect(s.headers).toEqual(['content-type']);

    const feed = await operator(new Request(`${OPS}/feed/prefix/${profile.lookupId.slice(0, 3)}`));
    const { gunzipSync } = await import('node:zlib');
    const rec = gunzipSync(Buffer.from(await feed.arrayBuffer())).toString().split('\n').filter(Boolean).map((l) => JSON.parse(l)).find((x) => x.kind === 'assessment');
    expect(core.openRecord(rec, ak.secret, vendorKey.pub)).toMatchObject({ type: 'assessment_result', score: 4, max_score: 4 });
  });

  it('refuses a gateway key the vendor did not sign', async () => {
    tamper = async (u, res) => {
      if (u.pathname !== '/pac/v1/ohttp-keys') return res;
      const doc = await res.json();
      doc.config.keys = core.toB64u(core.encodeKeys([core.keyConfig(core.randomBytes(32), 1)]));
      return Response.json(doc);
    };
    const relayed = await createOperator({ db: openStore(':memory:'), operatorId: 'dev-operator', publicUrl: OPS, courseModeOrigin: CLIENT,
      authSecret: opKey.secret, bundlesDir: '/nonexistent', checks: {}, fetch: fetchVia, registry: async () => registry });
    const prev = operator;
    operator = relayed; // a fresh relay, without the good key cached
    try {
      await expect(openItemApi({ vendorId: 'sample-vendor', registry, operatorApi: OPS, today, fetch: fetchVia })).rejects.toThrow(/bad_signature/);
    } finally { operator = prev; tamper = null; }
  });

  it('relays only to item APIs in the registry, and only sealed requests', async () => {
    expect((await operator(new Request(`${OPS}/relay/other-vendor/keys`))).status).toBe(404);
    expect((await operator(new Request(`${OPS}/relay/other-vendor`, { method: 'POST', headers: { 'content-type': 'message/ohttp-req' }, body: new Uint8Array(80) }))).status).toBe(404);
    expect((await postTo(operator, `${OPS}/relay/sample-vendor`, { authorization: 'x' })).status).toBe(415);
    // The gateway refuses what it can't open, and anything but the two item endpoints.
    const bad = await operator(new Request(`${OPS}/relay/sample-vendor`, { method: 'POST', headers: { 'content-type': 'message/ohttp-req' }, body: new Uint8Array(80) }));
    expect(bad.status).toBe(502);
    const [config] = core.parseKeys(core.encodeKeys([core.keyConfig(ohttpSecret, 1)]));
    const r = await core.obliviousFetch({ relayUrl: `${OPS}/relay/sample-vendor`, config, method: 'GET', url: `${VENDOR}/pac/v1/frame`, fetch: fetchVia });
    expect(r.status).toBe(404);
  });
});

describe('drawing items', () => {
  it('keeps only items it can draw', () => {
    expect(() => checkItems([])).toThrow();
    expect(() => checkItems([{ id: 'a', kind: 'essay', prompt: 'x' }])).toThrow();
    expect(() => checkItems([{ id: 'a', kind: 'choice', prompt: 'x', choices: ['only one'] }])).toThrow();
    expect(() => checkItems([{ id: 'a', kind: 'short', prompt: 'x' }, { id: 'a', kind: 'short', prompt: 'y' }])).toThrow();
    const [s, c] = checkItems([{ id: 'a', kind: 'short', prompt: 'x', max_length: 400, script: '<b>' },
      { id: 'b', kind: 'choice', prompt: 'y', choices: ['1', '2'], choice_audio: [{ media_type: 'audio/mpeg', data: 'AAAA' }, { media_type: 'text/html', data: 'AAAA' }], audio: null }]);
    expect(s).toEqual({ id: 'a', kind: 'short', prompt: 'x', max_length: 40 });
    expect(c.choice_audio).toEqual([{ media_type: 'audio/mpeg', data: 'AAAA' }, null]);
  });

  it('reads the Markdown subset and leaves links and remote images as text', () => {
    const img = 'data:image/png;base64,iVBORw0KGgo=';
    expect(parseRich(`**Bold** and *it* and \`x\`\nnext\n\n![a pond](${img})`)).toEqual([
      [{ t: 'b', v: 'Bold' }, { t: 'text', v: ' and ' }, { t: 'i', v: 'it' }, { t: 'text', v: ' and ' }, { t: 'code', v: 'x' }, { t: 'br' }, { t: 'text', v: 'next' }],
      [{ t: 'img', v: img, alt: 'a pond' }],
    ]);
    expect(parseRich('[link](https://x.test) ![r](https://x.test/a.png)')).toEqual([[{ t: 'text', v: '[link](https://x.test) ![r](https://x.test/a.png)' }]]);
    const big = `![big](data:image/png;base64,${'A'.repeat(Math.ceil((MAX_IMAGE_BYTES + 3) * 4 / 3))})`;
    expect(parseRich(big)).toEqual([[{ t: 'text', v: 'big' }]]);
  });
});
