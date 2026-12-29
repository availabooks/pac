/**
 * Oblivious HTTP (RFC 9458) for the item API (spec: Item API, option C), with the one suite PAC uses:
 * HPKE base mode (RFC 9180) with DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-128-GCM, carrying
 * known-length binary HTTP messages (RFC 9292).
 *
 * The client encapsulates a request to the vendor's gateway key and sends it through the operator's
 * relay. The relay sees the client's network address but not the request; the vendor sees the request
 * but only the relay's address.
 */
import { x25519 } from '@noble/curves/ed25519.js';
import { gcm } from '@noble/ciphers/aes.js';
import { expand, extract } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { PacError } from './errors.js';
import { concat, fromB64u, fromUtf8, randomBytes, toB64u, utf8 } from './encoding.js';
import { signCanonical, verifyCanonical } from './signing.js';

export const KEM_X25519 = 0x0020, KDF_HKDF_SHA256 = 0x0001, AEAD_AES_128_GCM = 0x0001;
const NK = 16, NN = 12, NH = 32, NPK = 32;
const EMPTY = new Uint8Array(0);

const u16 = (n) => new Uint8Array([(n >> 8) & 0xff, n & 0xff]);
const rd16 = (b, i) => (b[i] << 8) | b[i + 1];

// ---- HPKE (RFC 9180), base mode, single-shot: one message each way.
const KEM_SUITE = concat(utf8('KEM'), u16(KEM_X25519));
const HPKE_SUITE = concat(utf8('HPKE'), u16(KEM_X25519), u16(KDF_HKDF_SHA256), u16(AEAD_AES_128_GCM));
const V1 = utf8('HPKE-v1');
const labeledExtract = (suite, salt, label, ikm) => extract(sha256, concat(V1, suite, utf8(label), ikm), salt);
const labeledExpand = (suite, prk, label, info, length) => expand(sha256, prk, concat(u16(length), V1, suite, utf8(label), info), length);

function sharedSecret(dh, enc, pkR) {
  const prk = labeledExtract(KEM_SUITE, EMPTY, 'eae_prk', dh);
  return labeledExpand(KEM_SUITE, prk, 'shared_secret', concat(enc, pkR), NH);
}

function keySchedule(shared, info) {
  const context = concat(new Uint8Array([0]), labeledExtract(HPKE_SUITE, EMPTY, 'psk_id_hash', EMPTY), labeledExtract(HPKE_SUITE, EMPTY, 'info_hash', info));
  const secret = labeledExtract(HPKE_SUITE, shared, 'secret', EMPTY);
  return {
    key: labeledExpand(HPKE_SUITE, secret, 'key', context, NK),
    nonce: labeledExpand(HPKE_SUITE, secret, 'base_nonce', context, NN),
    exporter: labeledExpand(HPKE_SUITE, secret, 'exp', context, NH),
  };
}

function dh(secret, pub) {
  try { return x25519.getSharedSecret(secret, pub); } catch { throw new PacError('invalid_ciphertext', 'key'); }
}

// ---- Key configurations (RFC 9458 section 3)

/** The public key configuration for a gateway secret, offering only PAC's suite. */
export function keyConfig(secret, keyId = 1) {
  if (!Number.isInteger(keyId) || keyId < 0 || keyId > 255) throw new PacError('invalid_key', 'key id');
  return concat(new Uint8Array([keyId]), u16(KEM_X25519), x25519.getPublicKey(secret), u16(4), u16(KDF_HKDF_SHA256), u16(AEAD_AES_128_GCM));
}

/** application/ohttp-keys: each configuration preceded by its two-byte length. */
export const encodeKeys = (configs) => concat(...configs.flatMap((c) => [u16(c.length), c]));

/**
 * Reads application/ohttp-keys and returns the configurations PAC can use (X25519 with HKDF-SHA256 and AES-128-GCM).
 * @returns {{ keyId: number, publicKey: Uint8Array }[]}
 */
export function parseKeys(bytes) {
  const out = [];
  let i = 0;
  while (i < bytes.length) {
    if (i + 2 > bytes.length) throw new PacError('invalid_key', 'ohttp-keys');
    const end = i + 2 + rd16(bytes, i);
    const c = bytes.subarray(i + 2, end);
    if (end > bytes.length || c.length < 5) throw new PacError('invalid_key', 'ohttp-keys');
    i = end;
    const kem = rd16(c, 1);
    if (kem !== KEM_X25519) continue;
    if (c.length < 3 + NPK + 2) throw new PacError('invalid_key', 'ohttp-keys');
    const suitesLen = rd16(c, 3 + NPK);
    if (suitesLen % 4 || 5 + NPK + suitesLen !== c.length) throw new PacError('invalid_key', 'ohttp-keys');
    for (let j = 5 + NPK; j < c.length; j += 4) {
      if (rd16(c, j) === KDF_HKDF_SHA256 && rd16(c, j + 2) === AEAD_AES_128_GCM) { out.push({ keyId: c[0], publicKey: c.slice(3, 3 + NPK) }); break; }
    }
  }
  return out;
}

// ---- Encapsulation (RFC 9458 sections 4.3 and 4.4)

const header = (keyId) => concat(new Uint8Array([keyId]), u16(KEM_X25519), u16(KDF_HKDF_SHA256), u16(AEAD_AES_128_GCM));
const requestInfo = (hdr) => concat(utf8('message/bhttp request'), new Uint8Array([0]), hdr);

/**
 * @param {{ keyId: number, publicKey: Uint8Array }} config
 * @param {Uint8Array} request a binary HTTP request
 * @param {Uint8Array} [ephSecret] for test vectors only
 * @returns {{ encapsulated: Uint8Array, context: { enc: Uint8Array, exporter: Uint8Array } }} keep context to read the response
 */
export function encapsulateRequest(config, request, ephSecret = randomBytes(32)) {
  const hdr = header(config.keyId);
  const enc = x25519.getPublicKey(ephSecret);
  const ks = keySchedule(sharedSecret(dh(ephSecret, config.publicKey), enc, config.publicKey), requestInfo(hdr));
  const ct = gcm(ks.key, ks.nonce).encrypt(request);
  return { encapsulated: concat(hdr, enc, ct), context: { enc, exporter: ks.exporter } };
}

/**
 * @param {(keyId: number) => Uint8Array | undefined} secretFor the gateway's X25519 secret for a key ID
 * @param {Uint8Array} encapsulated
 */
export function decapsulateRequest(secretFor, encapsulated) {
  if (!(encapsulated instanceof Uint8Array) || encapsulated.length < 7 + NPK + 16) throw new PacError('invalid_ciphertext');
  const hdr = encapsulated.subarray(0, 7);
  if (rd16(hdr, 1) !== KEM_X25519 || rd16(hdr, 3) !== KDF_HKDF_SHA256 || rd16(hdr, 5) !== AEAD_AES_128_GCM) throw new PacError('invalid_ciphertext', 'suite');
  const secret = secretFor(hdr[0]);
  if (!secret) throw new PacError('unknown_key', 'ohttp');
  const enc = encapsulated.slice(7, 7 + NPK);
  const pkR = x25519.getPublicKey(secret);
  const ks = keySchedule(sharedSecret(dh(secret, enc), enc, pkR), requestInfo(hdr));
  let request;
  try { request = gcm(ks.key, ks.nonce).decrypt(encapsulated.subarray(7 + NPK)); } catch { throw new PacError('invalid_ciphertext'); }
  return { request, context: { enc, exporter: ks.exporter } };
}

function responseKeys(context, nonce) {
  const secret = labeledExpand(HPKE_SUITE, context.exporter, 'sec', utf8('message/bhttp response'), NK);
  const prk = extract(sha256, secret, concat(context.enc, nonce));
  return { key: expand(sha256, prk, utf8('key'), NK), nonce: expand(sha256, prk, utf8('nonce'), NN) };
}

/** @param {{ enc: Uint8Array, exporter: Uint8Array }} context from decapsulateRequest @param {Uint8Array} response binary HTTP */
export function encapsulateResponse(context, response, nonce = randomBytes(NK)) {
  const k = responseKeys(context, nonce);
  return concat(nonce, gcm(k.key, k.nonce).encrypt(response));
}

/** @param {{ enc: Uint8Array, exporter: Uint8Array }} context from encapsulateRequest */
export function decapsulateResponse(context, encapsulated) {
  if (!(encapsulated instanceof Uint8Array) || encapsulated.length < NK + 16) throw new PacError('invalid_ciphertext');
  const k = responseKeys(context, encapsulated.subarray(0, NK));
  try { return gcm(k.key, k.nonce).decrypt(encapsulated.subarray(NK)); } catch { throw new PacError('invalid_ciphertext'); }
}

// ---- Binary HTTP (RFC 9292), known-length messages only

function varint(n) {
  if (n < 64) return new Uint8Array([n]);
  if (n < 16384) return new Uint8Array([0x40 | (n >> 8), n & 0xff]);
  if (n < 2 ** 30) return new Uint8Array([0x80 | (n >>> 24), (n >> 16) & 0xff, (n >> 8) & 0xff, n & 0xff]);
  throw new PacError('too_large');
}
const lp = (b) => concat(varint(b.length), b);
const fields = (headers) => lp(concat(...headers.flatMap(([n, v]) => [lp(utf8(String(n).toLowerCase())), lp(utf8(String(v)))])));

class Reader {
  constructor(b) { this.b = b; this.i = 0; }
  get done() { return this.i >= this.b.length; }
  varint() {
    if (this.done) throw new PacError('invalid_message', 'bhttp');
    const first = this.b[this.i];
    const len = 1 << (first >> 6);
    if (len === 8 || this.i + len > this.b.length) throw new PacError('invalid_message', 'bhttp');
    let n = first & 0x3f;
    for (let k = 1; k < len; k++) n = n * 256 + this.b[this.i + k];
    this.i += len;
    return n;
  }
  bytes() {
    const n = this.varint();
    if (this.i + n > this.b.length) throw new PacError('invalid_message', 'bhttp');
    const out = this.b.subarray(this.i, this.i + n);
    this.i += n;
    return out;
  }
  /** A field section, or none if the message was truncated before it. @returns {[string, string][]} */
  fields() {
    if (this.done) return [];
    const r = new Reader(this.bytes());
    /** @type {[string, string][]} */
    const out = [];
    while (!r.done) out.push([fromUtf8(r.bytes()), fromUtf8(r.bytes())]);
    return out;
  }
  content() { return this.done ? new Uint8Array(0) : this.bytes(); }
  /** Whatever follows must be padding (zeros). */
  end() {
    for (; this.i < this.b.length; this.i++) if (this.b[this.i] !== 0) throw new PacError('invalid_message', 'bhttp');
  }
}

/**
 * @param {{ method: string, url: string, headers?: [string, string][], body?: Uint8Array }} r
 */
export function encodeRequest(r) {
  const u = new URL(r.url);
  return concat(varint(0), lp(utf8(r.method)), lp(utf8(u.protocol.slice(0, -1))), lp(utf8(u.host)), lp(utf8(u.pathname + u.search)),
    fields(r.headers ?? []), lp(r.body ?? new Uint8Array(0)), varint(0));
}

/** @returns {{ method: string, scheme: string, authority: string, path: string, headers: [string, string][], body: Uint8Array }} */
export function decodeRequest(bytes) {
  const r = new Reader(bytes);
  if (r.varint() !== 0) throw new PacError('invalid_message', 'bhttp framing');
  const method = fromUtf8(r.bytes()), scheme = fromUtf8(r.bytes()), authority = fromUtf8(r.bytes()), path = fromUtf8(r.bytes());
  const headers = r.fields(), body = r.content();
  r.fields();
  r.end();
  return { method, scheme, authority, path, headers, body };
}

/** @param {{ status: number, headers?: [string, string][], body?: Uint8Array }} r */
export const encodeResponse = (r) => concat(varint(1), varint(r.status), fields(r.headers ?? []), lp(r.body ?? new Uint8Array(0)), varint(0));

/** @returns {{ status: number, headers: [string, string][], body: Uint8Array }} */
export function decodeResponse(bytes) {
  const r = new Reader(bytes);
  if (r.varint() !== 1) throw new PacError('invalid_message', 'bhttp framing');
  let status = r.varint();
  while (status >= 100 && status < 200) { r.fields(); status = r.varint(); }
  if (status < 200 || status > 599) throw new PacError('invalid_message', 'bhttp status');
  const headers = r.fields(), body = r.content();
  r.fields();
  r.end();
  return { status, headers, body };
}

// ---- The client side of one request

/**
 * Sends one HTTP request to a gateway through a relay and returns the gateway's answer.
 * @param {{ relayUrl: string, config: { keyId: number, publicKey: Uint8Array }, method: string, url: string,
 *   headers?: [string, string][], body?: Uint8Array, fetch?: typeof fetch }} o
 */
export async function obliviousFetch(o) {
  const { encapsulated, context } = encapsulateRequest(o.config, encodeRequest(o));
  const r = await (o.fetch ?? fetch)(o.relayUrl, {
    method: 'POST', headers: { 'content-type': 'message/ohttp-req' }, body: /** @type {BodyInit} */ (encapsulated),
    referrerPolicy: 'no-referrer', credentials: 'omit', cache: 'no-store',
  });
  if (!r.ok || r.headers.get('content-type') !== 'message/ohttp-res') throw Object.assign(new PacError('relay_failed', String(r.status)), { status: r.status });
  return decodeResponse(decapsulateResponse(context, new Uint8Array(await r.arrayBuffer())));
}

// ---- The vendor's signed key configuration (spec: Item API, Keys)

/**
 * The document a vendor serves at its ohttp_config_url, signed with its registered vendor key so a relay
 * cannot put in a key of its own.
 * @param {{ vendorId: string, configs: Uint8Array[], expires: string, vendorSecret: Uint8Array, vendorKeyId: string }} o
 */
export function signOhttpKeys(o) {
  const config = { format: 'pac-ohttp-keys/1', vendor_id: o.vendorId, keys: toB64u(encodeKeys(o.configs)), expires: o.expires };
  return { config, key_id: o.vendorKeyId, signature: signCanonical(config, o.vendorSecret) };
}

/**
 * Checks a signed key configuration and returns the first usable key.
 * @param {any} doc
 * @param {{ vendorId: string, today: string, keyFor: (keyId: string) => Uint8Array | undefined }} o
 *   keyFor gives the public key of a vendor key the registry lists as valid today for that vendor
 */
export function verifyOhttpKeys(doc, o) {
  const c = doc?.config;
  if (c?.format !== 'pac-ohttp-keys/1' || c.vendor_id !== o.vendorId || typeof c.keys !== 'string' || typeof c.expires !== 'string') throw new PacError('invalid_key', 'ohttp config');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(c.expires) || c.expires < o.today) throw new PacError('expired', 'ohttp config');
  if (c.expires > new Date(Date.parse(o.today) + 30 * 86400_000).toISOString().slice(0, 10)) throw new PacError('invalid_key', 'ohttp config expires too late');
  const pub = typeof doc.key_id === 'string' ? o.keyFor(doc.key_id) : undefined;
  if (!pub) throw new PacError('unknown_key', 'ohttp config');
  if (!verifyCanonical(c, doc.signature, pub)) throw new PacError('bad_signature', 'ohttp config');
  const [first] = parseKeys(fromB64u(c.keys));
  if (!first) throw new PacError('invalid_key', 'no usable ohttp key');
  return first;
}
