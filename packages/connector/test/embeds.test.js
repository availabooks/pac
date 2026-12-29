// Assessments inside a chapter, end to end in one process: placing them, the launch, results from a vendor and from a
// scorer, an averaged grade, a column of its own, the publisher's approval in the picker, and a move to a new edition.
import { beforeAll, expect, it } from 'vitest';
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, decodeJwt, exportJWK, generateKeyPair } from 'jose';
import * as core from '@pacport/core';
import { loadWordLists } from '@pacport/core/wordlists';
import { countersign, makeEntry, openRegistry, signList } from '@pacport/registry';
import { createScorer } from '@pacport/scorer';
import { createScorerApp } from '@pacport/scorer/app';
import { makePackage, openPackage } from '@pacport/scorer/package';
import { splitAnswerKey, STOCK_MODULE } from '@pacport/scorer/stock';
import { createVendor } from '@pacport/vendor-sdk';
import { createConnector } from '../src/app.js';
import { importCodeKey } from '../src/codes.js';
import { createGrades } from '../src/grades.js';
import { fakeD1 } from './fake-d1.js';
import { testDb } from './test-db.js';
import { createOperator } from '../../dev-operator/src/app.js';
import { openStore } from '../../dev-operator/src/store.js';
import { createVendorApp } from '../../dev-vendor/src/app.js';
import { build, sign } from '../../publisher/src/index.js';

const LMS = 'https://lms.test', CONN = 'https://connector.test', OPS = 'https://operator.test', CLIENT = 'https://client.test', VENDOR = 'https://vendor.test', SCORER = 'https://scorer.test';
const ISS = 'https://canvas.instructure.com', CLIENT_ID = '1', DEPLOY = '1:abc', LTI = 'https://purl.imsglobal.org/spec/lti/claim/';
const AGS = 'https://purl.imsglobal.org/spec/lti-ags/scope/';
const ROLE = (r) => ({ [`${LTI}roles`]: [`http://purl.imsglobal.org/vocab/lis/v2/membership#${r}`], [`${LTI}context`]: { id: 'course-E' } });
const today = new Date().toISOString().slice(0, 10);
const [steward, opKey, vendorKey, quizKey, scorerKey, pubKey] = Array.from({ length: 6 }, () => core.newSigningKey());
const dir = mkdtempSync(join(tmpdir(), 'pac-embeds-'));
let lmsKeys, conn, operator, vendorApp, scorerApp, registryView, code, custom;
const scores = [], columns = [], outbound = new Set();

const route = async (req) => {
  const u = new URL(req.url);
  outbound.add(u.host);
  if (u.host === 'operator.test') return operator(req);
  if (u.host === 'vendor.test') return vendorApp(req);
  if (u.host === 'scorer.test') return scorerApp(req);
  if (u.host === 'client.test') return new Response('{}');
  if (u.pathname === '/jwks') return Response.json({ keys: [{ ...(await exportJWK(lmsKeys.publicKey)), kid: 'lms1', alg: 'RS256' }] });
  if (u.pathname === '/token') return Response.json({ access_token: new URLSearchParams(await req.text()).get('scope'), expires_in: 3600 });
  const token = req.headers.get('authorization');
  if (u.pathname === '/lineitems' && token === `Bearer ${AGS}lineitem`) {
    if (req.method === 'GET') return Response.json(columns.filter((c) => c.resourceId === u.searchParams.get('resource_id')));
    columns.push({ ...(await req.json()), id: `${LMS}/lineitems/${900 + columns.length}` });
    return Response.json(columns.at(-1), { status: 201 });
  }
  const m = u.pathname.match(/^\/lineitems\/(\d+)\/scores$/);
  if (m && token === `Bearer ${AGS}score`) { const { userId, scoreGiven } = await req.json(); scores.push([m[1], userId, scoreGiven]); return new Response(null, { status: 204 }); }
  return new Response('', { status: 404 });
};
const baseFetch = (url, init) => route(new Request(url, init));
const post = async (url, body) => (await baseFetch(url, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } })).json();

async function launch(claims) {
  const login = await conn.handle(new Request(`${CONN}/lti/login?iss=${encodeURIComponent(ISS)}&client_id=${CLIENT_ID}&login_hint=x&target_link_uri=${CONN}/lti/launch`));
  const auth = new URL(login.headers.get('location'));
  const token = await new SignJWT({ nonce: auth.searchParams.get('nonce'), [`${LTI}version`]: '1.3.0', [`${LTI}deployment_id`]: DEPLOY, ...claims })
    .setProtectedHeader({ alg: 'RS256', kid: 'lms1' }).setIssuer(ISS).setAudience(CLIENT_ID).setIssuedAt().setExpirationTime('5m').sign(lmsKeys.privateKey);
  return (await conn.handle(new Request(`${CONN}/lti/launch`, { method: 'POST', body: new URLSearchParams({ id_token: token, state: auth.searchParams.get('state') }) }))).text();
}
const open = (sub, role, over = {}) => launch({ sub, ...ROLE(role), [`${LTI}message_type`]: 'LtiResourceLinkRequest', [`${LTI}resource_link`]: { id: 'rl-1', title: 'Ponds' }, [`${LTI}custom`]: custom,
  'https://purl.imsglobal.org/spec/lti-ags/claim/endpoint': { scope: [`${AGS}score`, `${AGS}lineitem`], lineitem: `${LMS}/lineitems/7`, lineitems: `${LMS}/lineitems` }, ...over });
const picker = async () => (await launch({ sub: 'teacher', ...ROLE('Instructor'), [`${LTI}message_type`]: 'LtiDeepLinkingRequest',
  'https://purl.imsglobal.org/spec/lti-dl/claim/deep_linking_settings': { deep_link_return_url: `${LMS}/back`, accept_types: ['ltiResourceLink'] } })).match(/name="dl" value="([^"]+)"/)[1];
const submit = async (fields) => (await conn.handle(new Request(`${CONN}/lti/deeplink/submit`, { method: 'POST', body: new URLSearchParams(fields) }))).text();
const fragment = (html) => new URLSearchParams(html.match(/data-fragment="([^"]+)"/)[1].replace(/&amp;/g, '&'));

/** The student takes an assessment the way the client does. */
async function take(vendorId, assessmentId, at, answers) {
  const k = await core.deriveProfile(code), ak = await core.deriveAssessmentKeys(code, vendorId, assessmentId);
  const body = { lookup_id: k.lookupId, vendor_id: vendorId, assessment_id: assessmentId, assess_pub: core.toB64u(ak.pub) };
  const { authorization } = await post(`${OPS}/authorizations`, { ...body, signature: core.signCanonical({ action: 'authorize', ...body }, k.signSecret) });
  return post(`${at}/pac/v1/answers`, { authorization, answers });
}
async function edition(version, change) {
  const src = join(dir, `src-${version}`), out = join(dir, 'books', 'pond-life', version);
  cpSync(new URL('../../../examples/books/pond-life', import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1'), src, { recursive: true });
  writeFileSync(join(src, 'ch1.html'), change(readFileSync(join(src, 'ch1.html'), 'utf8')));
  await build(src, out, { publisherId: 'pub', bookId: 'pond-life', edition: version, published: '2026-12-22' });
  await sign(out, pubKey.secret);
}

beforeAll(async () => {
  lmsKeys = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
  await edition('1.0', (html) => html.replace('<p>Most ponds', '<h2 id="filling">Filling</h2><p>Most ponds').replace('<p>A pond has three', '<h2 id="zones">Zones</h2><p>A pond has three'));
  const { items, key } = splitAnswerKey([{ id: 'a', kind: 'choice', prompt: 'Two plus two?', choices: ['3', '4'], answer: 1 }]);
  const pkg = await makePackage({ manifest: { vendor_id: 'quiz-maker', assessment_id: 'zones-1', version: '1', title: 'Zones' }, items, data: core.utf8(core.canonicalJson(key)), module: new Uint8Array(STOCK_MODULE()), secret: quizKey.secret });
  const entry = async (type, k, f) => countersign(await makeEntry(type, k.secret, f, '2026-01-01'), steward.secret);
  const doc = await signList([
    await entry('operator', opKey, { operator_id: 'dev-operator', name: 'Dev', course_mode_origin: CLIENT, feed_endpoint: OPS }),
    await entry('publisher_key', pubKey, { publisher_id: 'pub', name: 'Pond Press' }),
    await entry('vendor_key', vendorKey, { vendor_id: 'sample-vendor', name: 'Sample Vendor', origin: VENDOR }),
    await entry('vendor_key', quizKey, { vendor_id: 'quiz-maker', name: 'Quiz Maker', origin: 'https://quiz.test' }),
    await entry('scorer', scorerKey, { scorer_id: 'test-scorer', name: 'Test scorer', origin: SCORER, kind: 'central' }),
    await entry('scoring_package', quizKey, { vendor_id: 'quiz-maker', assessment_id: 'zones-1', package: pkg.id, scorers: ['test-scorer'], services: [] }),
    await entry('assessment_approval', pubKey, { publisher_id: 'pub', book_id: 'pond-life', editions: ['1.0'], vendor_id: 'quiz-maker', assessment_id: 'zones-1', package: pkg.id, approved_by: ['author', 'publisher'] }),
  ], steward.secret, today);
  registryView = await openRegistry(doc, steward.pub);
  const registry = async () => registryView;
  operator = await createOperator({ db: openStore(':memory:'), operatorId: 'dev-operator', publicUrl: OPS, courseModeOrigin: CLIENT, authSecret: opKey.secret, bundlesDir: join(dir, 'books'), checks: {},
    assessments: [{ vendor_id: 'sample-vendor', assessment_id: 'pond-quiz-1', title: 'Pond Life Quiz' }, { vendor_id: 'quiz-maker', assessment_id: 'zones-1', title: 'Zones' }], registry, registryDoc: () => doc });
  vendorApp = createVendorApp({ vendor: await createVendor({ vendorId: 'sample-vendor', secret: vendorKey.secret, registry, fetch: baseFetch }),
    assessments: JSON.parse(readFileSync(new URL('../../dev-vendor/data/assessments.json', import.meta.url), 'utf8')), staticFiles: {} });
  const opened = await openPackage(pkg.files, () => quizKey.pub);
  scorerApp = createScorerApp({ scorer: await createScorer({ scorerId: 'test-scorer', secret: scorerKey.secret, registry, packages: new Map([[opened.id, opened]]), fetch: baseFetch }), staticFiles: {} });
  const { privateKey, publicKey } = await generateKeyPair('RS256', { modulusLength: 2048, extractable: true });
  conn = await createConnector({
    config: { public_url: CONN, platforms: [{ id: 'lms', issuer: ISS, client_id: CLIENT_ID, deployment_ids: [DEPLOY], auth_endpoint: `${LMS}/authorize`, token_endpoint: `${LMS}/token`, jwks_url: `${LMS}/jwks` }],
      operators: [{ id: 'dev-operator', registry_url: `${OPS}/operator.json` }], registry: { url: `${OPS}/registry/vendors`, steward_key: core.toB64u(steward.pub) } },
    db: process.env.PAC_TEST_DB ? await testDb() : fakeD1(), codeKey: await importCodeKey(core.toB64u(core.randomBytes(32))),
    toolKey: { privateJwk: { ...(await exportJWK(privateKey)), kid: 't1', alg: 'RS256' }, publicJwk: { ...(await exportJWK(publicKey)), kid: 't1', alg: 'RS256' } },
    adminPassword: 'pw', wordLists: loadWordLists('v1'), staticFiles: {}, baseFetch,
  });
});

it('the instructor puts two vendors\' assessments inside a chapter, the approved one listed first', async () => {
  const dl = await picker();
  expect(await submit({ dl, next: 'embeds', graded: '1', item: 'pond-life|1.0|' })).toContain('choose one chapter');
  const html = await submit({ dl, next: 'embeds', graded: '1', item: 'pond-life|1.0|1' });
  expect(html).toContain('<option value="zones">After Zones</option>');
  expect(html.match(/Approved by the author and Pond Press/g)).toHaveLength(1);
  expect(html.indexOf('(Quiz Maker)')).toBeLessThan(html.indexOf('(Sample Vendor)'));
  const back = await submit({ dl, embeds: '1', graded: '1', item: 'pond-life|1.0|1', 'at:sample-vendor/pond-quiz-1': 'filling', 'grade:sample-vendor/pond-quiz-1': 'reading', 'at:quiz-maker/zones-1': 'zones', 'grade:quiz-maker/zones-1': 'own' });
  const [item] = decodeJwt(back.match(/name="JWT" value="([^"]+)"/)[1])['https://purl.imsglobal.org/spec/lti-dl/claim/content_items'];
  custom = item.custom;
  expect(JSON.parse(custom.pac_embeds)).toEqual([{ vendor: 'sample-vendor', assessment: 'pond-quiz-1', at: 'filling', grade: 'reading' }, { vendor: 'quiz-maker', assessment: 'zones-1', at: 'zones', grade: 'own' }]);
});

it('the student\'s launch names the assessments and places, not how they are graded', async () => {
  const f = fragment(await open('student', 'Learner'));
  code = core.normalizeCode(f.get('c'));
  expect(core.decodeEmbeds(f.get('q'))).toEqual([{ vendor: 'sample-vendor', assessment: 'pond-quiz-1', at: 'filling' }, { vendor: 'quiz-maker', assessment: 'zones-1', at: 'zones' }]);
  const k = await core.deriveProfile(code);
  expect((await post(`${OPS}/profiles`, { lookup_id: k.lookupId, sign_pub: core.toB64u(k.signPub), enc_pub: core.toB64u(k.encPub) })).status).toBe('created');
});

it('results count toward the reading or go to a column of their own, made once', async () => {
  // 3 of 4 right on the vendor's quiz: with the chapter itself not done, (0 + 75) / 2.
  await take('sample-vendor', 'pond-quiz-1', VENDOR, [{ id: 'q1', value: 1 }, { id: 'q2', value: [0, 1, 3] }, { id: 'q3', value: 6 }, { id: 'q4', value: 'fish' }]);
  expect(await take('quiz-maker', 'zones-1', SCORER, [{ id: 'a', value: 1 }])).toMatchObject({ score: 1, max_score: 1 });
  outbound.clear();
  expect(await conn.syncAll()).toMatchObject({ 'dev-operator': { stored: 3, failed: 0 }, grades: { posted: 2, failed: 0 } });
  expect(outbound).toEqual(new Set(['operator.test', 'lms.test']));
  expect(columns).toEqual([expect.objectContaining({ label: 'Zones', resourceId: 'quiz-maker/zones-1', resourceLinkId: 'rl-1', scoreMaximum: 100 })]);
  expect(scores.sort()).toEqual([['7', 'student', 37.5], ['900', 'student', 100]]);

  const k = await core.deriveProfile(code);
  await post(`${OPS}/profiles/${k.lookupId}/events`, core.sealRecord({ v: 1, type: 'chapter_complete', book: 'pond-life', chapter: 1, date: today }, k.encPub, k.signSecret));
  await conn.syncAll();
  expect(scores.at(-1)).toEqual(['7', 'student', 87.5]);
  expect(columns).toHaveLength(1);
  expect((await conn.syncAll()).grades).toMatchObject({ posted: 0 });
});

it('the instructor is shown a place the new edition does not have, and can choose another', async () => {
  await edition('2.0', (html) => html.replace('<p>Most ponds', '<h2 id="water">Water</h2><p>Most ponds').replace('<p>A pond has three', '<h2 id="zones">Zones</h2><p>A pond has three'));
  const html = await open('teacher', 'Instructor');
  expect(html).toContain('Assessments to move');
  expect(html).toContain('<td>Filling</td>');
  expect(html).not.toMatch(/New place for zones-1/);
  const name = html.match(/name="(at:\d+:sample-vendor\/pond-quiz-1)"/)[1], session = html.match(/name="session" value="([^"]+)"/)[1];
  await conn.handle(new Request(`${CONN}/staff/edition`, { method: 'POST', body: new URLSearchParams({ session, book: 'pond-life', edition: '2.0', choice: 'move', [name]: 'water' }) }));
  const f = fragment(await open('student', 'Learner'));
  expect(f.get('e')).toBe('2.0');
  expect(core.decodeEmbeds(f.get('q')).map((e) => e.at)).toEqual(['water', 'zones']);
  expect(await open('teacher', 'Instructor')).toMatch(/zones-1.*1 result \(average 100%\); has its own column/);
});

it('an approval covers only the editions it names', async () => {
  const html = await submit({ dl: await picker(), next: 'embeds', item: 'pond-life|2.0|1' });
  expect(html).toContain('(Quiz Maker)');
  expect(html).not.toContain('Approved by');
});

it('a damaged list is left out and the reading still opens', async () => {
  const f = fragment(await open('student', 'Learner', { [`${LTI}resource_link`]: { id: 'rl-2' }, [`${LTI}custom`]: { ...custom, pac_embeds: '[{"vendor":"../x"}]' } }));
  expect([f.get('ch'), f.has('q')]).toEqual(['1', false]);
});

it('averages a reading with the assessments that count toward it', () => {
  const { scoreFor } = createGrades({ db: { prepare: () => ({}) }, lti: {}, platforms: [], audit: async () => {} });
  const p = { kind: 'reading', book: 'b', chapter: 1, embeds: JSON.stringify([{ vendor: 'v', assessment: 'x', at: 'end', grade: 'reading' }, { vendor: 'v', assessment: 'y', at: 'end', grade: 'reading' }, { vendor: 'v', assessment: 'z', at: 'end', grade: 'own' }]) };
  const row = (x) => ({ payload: JSON.stringify(x) }), result = (id, score, extra = {}) => row({ type: 'assessment_result', vendor_id: 'v', assessment_id: id, score, max_score: 10, ...extra });
  const done = row({ type: 'chapter_complete', book: 'b', chapter: 1 });
  expect(scoreFor(p, [])).toBe(null);
  expect(scoreFor(p, [result('z', 10)])).toBe(null);
  expect(scoreFor(p, [done, result('x', 4), result('x', 5), result('y', 10)])).toBe(83.33);
  expect(scoreFor(p, [done, result('x', 5), result('y', 10, { rerun: 'mismatch' })])).toBe(50);
  expect(scoreFor(p, [row({ type: 'check_result', book: 'b', chapter: 1, score: 1, max_score: 2 }), done, result('x', 10), result('y', 10)])).toBe(83.33);
});
