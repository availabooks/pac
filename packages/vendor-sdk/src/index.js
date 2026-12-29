/**
 * PAC vendor SDK (spec: Assessment vendor integration). A vendor:
 *   1. receives an operator authorization (a compact JWS) with the student's per-assessment public key;
 *   2. checks it against the steward's operator registry (verifyAuthorization);
 *   3. scores the answers, seals the result to the per-assessment key and signs it (sealResult);
 *   4. sends it to the operator that issued the authorization (returnResult).
 * The vendor never learns who the student is, and nothing here can link two assessments.
 */
import {
  decapsulateRequest, decodeRequest, encapsulateResponse, encodeResponse, fromB64u, keyConfig, keyId, publicKeyFor, sealRecord,
  signOhttpKeys, verifyAuthorization, PacError,
} from '@pacport/core';

const ITEM_PATHS = ['/pac/v1/items', '/pac/v1/answers'];
const MAX_ENCAPSULATED = 262_144;

/**
 * @param {{ vendorId: string, secret: Uint8Array, registry: () => Promise<any>,
 *   fetch?: typeof fetch, now?: () => number, ohttp?: { secret: Uint8Array, keyId?: number } }} o
 *   registry() returns a verified view from @pacport/registry's openRegistry (refresh it as you like).
 *   ohttp: the X25519 secret of the vendor's Oblivious HTTP gateway, for the item API (option C).
 */
export async function createVendor(o) {
  const vendorKeyId = await keyId(publicKeyFor(o.secret));
  const doFetch = o.fetch ?? fetch;
  const nowMs = () => o.now?.() ?? Date.now();
  const today = () => new Date(nowMs()).toISOString().slice(0, 10);
  const used = new Map(); // jti -> exp (seconds); entries go when the authorization expires

  function sweep() {
    const t = nowMs() / 1000;
    for (const [jti, exp] of used) if (exp <= t) used.delete(jti);
  }

  /**
   * Checks signature, kid (a current operator key in the registry), aud, lifetime and replay.
   * consume: mark the authorization used (do this when the answers are scored, not when items are shown).
   */
  async function verify(jws, { consume = false } = {}) {
    const reg = await o.registry();
    const date = today();
    const claims = verifyAuthorization(jws, {
      audience: o.vendorId,
      now: Math.floor(nowMs() / 1000),
      seen: (jti) => used.has(jti),
      keyFor: (kid) => {
        const v = reg.validAt(kid, date);
        return v.ok && v.entry.type === 'operator' ? v.entry : undefined;
      },
    });
    if (consume) { sweep(); used.set(claims.jti, claims.exp); }
    return claims;
  }

  /**
   * @param {any} claims verified authorization claims
   * @param {{ score: number, max_score: number, item_results?: any[] }} result
   */
  function sealResult(claims, result) {
    if (typeof result.score !== 'number' || typeof result.max_score !== 'number') throw new PacError('invalid_result');
    const plaintext = {
      v: 1, type: 'assessment_result', vendor_id: o.vendorId, assessment_id: claims.assessment_id,
      score: result.score, max_score: result.max_score, item_results: result.item_results ?? [], date: today(),
    };
    const { ciphertext, signature } = sealRecord(plaintext, fromB64u(claims.assess_pub), o.secret);
    return { handle: claims.handle, assessment_id: claims.assessment_id, ciphertext, signature, vendor_key_id: vendorKeyId };
  }

  /** Sends a sealed result to the issuing operator's API (its registry entry's feed_endpoint). */
  async function returnResult(claims, sealed) {
    const reg = await o.registry();
    const op = reg.operator(claims.iss, today());
    if (!op) throw new PacError('unknown_key', 'operator');
    const r = await doFetch(`${op.feed_endpoint.replace(/\/$/, '')}/results`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(sealed), referrerPolicy: 'no-referrer',
    });
    if (!r.ok) throw new PacError('result_rejected', String(r.status));
    return r.json();
  }

  /** Course-mode origins of every certified operator: the only parents a vendor frame should accept. */
  async function parentOrigins() {
    const reg = await o.registry();
    return [...new Set(reg.entries.filter((e) => e.type === 'operator' && reg.validAt(e.key_id, today()).ok).map((e) => new URL(e.course_mode_origin).origin))];
  }

  /** Un-marks an authorization, so the student can retry when returning the result failed. */
  const release = (jti) => used.delete(jti);

  // ---- Item API through the operator's Oblivious HTTP relay (option C)
  const ohttpKeyId = o.ohttp?.keyId ?? 1;

  /** The signed key configuration served at the registry entry's ohttp_config_url. It is good for 7 days. */
  function ohttpKeys() {
    if (!o.ohttp) throw new PacError('not_configured', 'ohttp');
    const expires = new Date(nowMs() + 7 * 86400_000).toISOString().slice(0, 10);
    return signOhttpKeys({ vendorId: o.vendorId, configs: [keyConfig(o.ohttp.secret, ohttpKeyId)], expires, vendorSecret: o.secret, vendorKeyId });
  }

  /**
   * The gateway at the registry entry's item_api_url. It opens a request the relay forwarded, passes it to
   * handler as a request to this origin's /pac/v1/items or /pac/v1/answers (and nothing else), and seals the reply.
   * The request it builds carries only the method, path, content type and body: nothing about the relay or the student.
   * @param {Request} request @param {(r: Request) => Promise<Response>} handler
   */
  async function gateway(request, handler) {
    const plain = (status) => new Response(null, { status, headers: { 'cache-control': 'no-store' } });
    if (!o.ohttp) return plain(404);
    if (request.method !== 'POST') return plain(405);
    if (request.headers.get('content-type') !== 'message/ohttp-req') return plain(415);
    const bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_ENCAPSULATED) return plain(413);
    let opened, inner;
    try {
      opened = decapsulateRequest((id) => (id === ohttpKeyId ? o.ohttp.secret : undefined), bytes);
      inner = decodeRequest(opened.request);
    } catch { return plain(400); }
    const path = inner.path.split('?')[0];
    /** @type {{ status: number, headers: [string, string][], body: Uint8Array }} */
    let reply;
    if (inner.method !== 'POST' || !ITEM_PATHS.includes(path)) {
      reply = { status: 404, headers: [['content-type', 'application/json']], body: new TextEncoder().encode('{"error":"not_found"}') };
    } else {
      const type = inner.headers.find(([n]) => n === 'content-type')?.[1] ?? 'application/json';
      const res = await handler(new Request(new URL(path, request.url), { method: 'POST', headers: { 'content-type': type }, body: /** @type {BodyInit} */ (inner.body) }));
      reply = { status: res.status, headers: [['content-type', res.headers.get('content-type') ?? 'application/octet-stream']], body: new Uint8Array(await res.arrayBuffer()) };
    }
    return new Response(/** @type {BodyInit} */ (encapsulateResponse(opened.context, encodeResponse(reply))), {
      headers: { 'content-type': 'message/ohttp-res', 'cache-control': 'no-store' },
    });
  }

  return { vendorKeyId, verifyAuthorization: verify, sealResult, returnResult, parentOrigins, release, ohttpKeys, gateway };
}

/**
 * Scores items of the kinds the item API defines (choice, multi_choice, numeric, short).
 * Each item carries its answer key: { id, kind, answer, tolerance? }.
 */
export function scoreItems(items, answers) {
  const given = new Map((Array.isArray(answers) ? answers : []).map((a) => [String(a?.id), a?.value]));
  const item_results = items.map((it) => {
    const v = given.get(it.id);
    let correct = false;
    if (it.kind === 'choice') correct = v === it.answer;
    else if (it.kind === 'multi_choice') correct = Array.isArray(v) && [...v].sort().join() === [...it.answer].sort().join();
    else if (it.kind === 'numeric') correct = typeof v === 'number' && Math.abs(v - it.answer) <= (it.tolerance ?? 0);
    else if (it.kind === 'short') correct = typeof v === 'string' && v.trim().toLowerCase() === String(it.answer).toLowerCase();
    return { id: it.id, correct };
  });
  return { score: item_results.filter((r) => r.correct).length, max_score: items.length, item_results };
}

/** The public form of items (answer keys removed), as POST /pac/v1/items returns them. */
export const publicItems = (items) => items.map(({ answer, tolerance, ...it }) => it);
