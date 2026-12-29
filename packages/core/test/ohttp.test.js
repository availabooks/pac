import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import * as c from '../src/index.js';

const v = JSON.parse(readFileSync(new URL('../../../spec/vectors/v1/ohttp.json', import.meta.url), 'utf8'));
const hex = c.fromHex;

describe('oblivious HTTP', () => {
  it('matches the RFC 9458 example', () => {
    // The example's configuration also offers ChaCha20-Poly1305; PAC's suite is picked from it.
    const len = hex(v.key_config).length;
    const [config] = c.parseKeys(c.concat(new Uint8Array([0, len]), hex(v.key_config)));
    expect(config.keyId).toBe(1);
    const { encapsulated, context } = c.encapsulateRequest(config, hex(v.request), hex(v.ephemeral_secret));
    expect(c.toHex(encapsulated)).toBe(v.encapsulated_request);

    const gw = c.decapsulateRequest((id) => (id === 1 ? hex(v.gateway_secret) : undefined), encapsulated);
    expect(c.toHex(gw.request)).toBe(v.request);
    const res = c.encapsulateResponse(gw.context, hex(v.response), hex(v.response_nonce));
    expect(c.toHex(res)).toBe(v.encapsulated_response);
    expect(c.toHex(c.decapsulateResponse(context, res))).toBe(v.response);
  });

  it('reads the example binary HTTP messages', () => {
    expect(c.decodeRequest(hex(v.request))).toMatchObject({ method: 'GET', scheme: 'https', authority: 'example.com', path: '/', headers: [] });
    expect(c.decodeResponse(hex(v.response)).status).toBe(200);
  });

  it('round-trips requests and responses with headers and bodies', () => {
    const body = c.utf8(JSON.stringify({ authorization: 'x'.repeat(500) }));
    const req = c.decodeRequest(c.encodeRequest({ method: 'POST', url: 'https://vendor.test/pac/v1/items?x=1', headers: [['Content-Type', 'application/json']], body }));
    expect(req).toMatchObject({ method: 'POST', scheme: 'https', authority: 'vendor.test', path: '/pac/v1/items?x=1', headers: [['content-type', 'application/json']] });
    expect(c.fromUtf8(req.body)).toBe(c.fromUtf8(body));
    const res = c.decodeResponse(c.concat(c.encodeResponse({ status: 403, headers: [['content-type', 'application/json']], body: c.utf8('{}') }), new Uint8Array(3)));
    expect(res.status).toBe(403);
    expect(c.fromUtf8(res.body)).toBe('{}');
    expect(() => c.decodeResponse(c.concat(c.encodeResponse({ status: 200 }), new Uint8Array([1])))).toThrow(/invalid_message/);
  });

  it('refuses a tampered request or response, and an unknown key', () => {
    const secret = c.randomBytes(32);
    const [config] = c.parseKeys(c.encodeKeys([c.keyConfig(secret, 7)]));
    const { encapsulated, context } = c.encapsulateRequest(config, c.encodeRequest({ method: 'GET', url: 'https://v.test/' }));
    const bad = encapsulated.slice();
    bad[bad.length - 1] ^= 1;
    expect(() => c.decapsulateRequest(() => secret, bad)).toThrow(/invalid_ciphertext/);
    expect(() => c.decapsulateRequest(() => undefined, encapsulated)).toThrow(/unknown_key/);
    const gw = c.decapsulateRequest((id) => (id === 7 ? secret : undefined), encapsulated);
    const res = c.encapsulateResponse(gw.context, c.encodeResponse({ status: 200 }));
    res[20] ^= 1;
    expect(() => c.decapsulateResponse(context, res)).toThrow(/invalid_ciphertext/);
  });

  it('signs the key configuration with the vendor key', async () => {
    const vendor = c.newSigningKey(), other = c.newSigningKey();
    const vendorKeyId = await c.keyId(vendor.pub);
    const doc = c.signOhttpKeys({ vendorId: 'v', configs: [c.keyConfig(c.randomBytes(32), 3)], expires: '2027-01-31', vendorSecret: vendor.secret, vendorKeyId });
    const keyFor = (kid) => (kid === vendorKeyId ? vendor.pub : undefined);
    expect(c.verifyOhttpKeys(doc, { vendorId: 'v', today: '2027-01-01', keyFor }).keyId).toBe(3);
    expect(() => c.verifyOhttpKeys(doc, { vendorId: 'w', today: '2027-01-01', keyFor })).toThrow(/invalid_key/);
    expect(() => c.verifyOhttpKeys(doc, { vendorId: 'v', today: '2027-02-01', keyFor })).toThrow(/expired/);
    expect(() => c.verifyOhttpKeys(doc, { vendorId: 'v', today: '2026-12-01', keyFor })).toThrow(/too late/);
    // A relay that swaps in its own key cannot sign for the vendor.
    const swapped = { ...doc, config: { ...doc.config, keys: c.toB64u(c.encodeKeys([c.keyConfig(c.randomBytes(32), 3)])) } };
    expect(() => c.verifyOhttpKeys(swapped, { vendorId: 'v', today: '2027-01-01', keyFor })).toThrow(/bad_signature/);
    const resigned = { ...swapped, signature: c.signCanonical(swapped.config, other.secret) };
    expect(() => c.verifyOhttpKeys(resigned, { vendorId: 'v', today: '2027-01-01', keyFor })).toThrow(/bad_signature/);
  });
});
