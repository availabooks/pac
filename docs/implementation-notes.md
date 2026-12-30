# PacPort implementation notes

What exists, how it maps to the PAC Specification, and the choices made where the specification is silent. The
specification governs: where this code and [spec/spec.md](https://github.com/availabooks/pac/blob/main/spec/spec.md) differ, that is a bug in one of them.

## Status

| Piece | State |
| --- | --- |
| `@pacport/core` | Codes, HKDF derivation, code words, libsodium-compatible sealed boxes (noble), signed records, RFC 8785 canonical JSON, bundle manifest checks, Oblivious HTTP (RFC 9458 with HPKE base mode and known-length binary HTTP, checked against the RFC 9458 example) and the vendor's signed key configuration |
| Test vectors v1 | Draft: normalization, derivation, canonical JSON, records, vendor results (valid, revoked, tampered), code words with a blocklist retry and a wildcard entry. All reproduced by `spec/crosscheck/check_vectors.py` with PyNaCl |
| Word lists v1 | Draft: three disjoint lists of 1,024 words, reviewed once (one word per stem, no close look-alikes, no appearance, security, meat or race-readable words, basic colors added); a blocklist with `*` wildcards for size words with large animals and slang pairs |
| `@pacport/connector` | LTI 1.3 launch and Deep Linking (readings and vendor assessments), codes encrypted at rest (AES-GCM), code rotation, feed sync by prefix, operator entries and vendor and scorer results checked against the registry (a scorer's result counts only for a package registered with that scorer allowed; a vendor run by an operator counts only through a scorer), scored checks opened with the per-check keys of the chapters placed in the course, results from the university's own scorer (`POST /pac/v1/scorer-results`, the scorer named in the launch fragment as `s`), the re-run check (Node: packages in `RERUN_PACKAGES_DIR`; a result whose re-run differs is kept, held out of grades and shown to instructors), AGS grade posting, egress allowlist, client pinning, admin pages with an audit log, `pacport-csv`. Adapters for a Node container (SQLite, or Postgres with `DATABASE_URL`) and Cloudflare Workers (D1, Cron Trigger); CI runs the connector tests on SQLite, a D1-shaped database, PGlite and a real Postgres; the Workers adapter is tested with `wrangler dev`, not yet deployed |
| `@pacport/client` | Publisher and vendor keys from the registry log (through the operator's mirror, checked against the steward key built into the release, last checkpoint kept on the device). First-visit flow, code words, display name on device only, shared-device mode with idle timeout, course switcher, "Not you?", hash-checked chapters in a sandboxed frame, vendor assessments drawn by the client through the operator's Oblivious HTTP relay when the vendor scores them and has an item API (option C: the four item kinds, the Markdown subset, inline images and item audio), comprehension checks and other vendor assessments in a sandboxed frame (option A; checks from a scorer show their score at once; the university's own scorer, named in the launch fragment, framed when the package's registry entry allows it), progress and scores rebuilt from the feed, release manifest |
| `@pacport/registry` | Registry entries (vendor key, operator, publisher key, scorer, scoring package, revocation; a vendor key may name the operator that runs it) with subject and steward signatures; key validity by date; the registry as a C2SP `tlog-tiles` log with a signed-note checkpoint and witness cosignatures, RFC 9162 consistency proofs, `pacport-witness` (a C2SP tlog-witness) (checked against the RFC 6962 reference roots and the C2SP signed-note example), and as a signed list; `pacport-registry` CLI |
| `@pacport/vendor-sdk` | Verifies operator authorizations against the registry (kid, aud, expiry, replay), seals and signs results, returns them to the issuing operator; the item API's Oblivious HTTP gateway and its signed key configuration |
| `@pacport/scorer` | Phases A and B of the scorer role. Scoring packages (`pac-scoring-package/1`: canonical manifest signed by the vendor, items, `data.bin`, `module.wasm`; the package ID is the manifest's SHA-256), checked on load. The shared runner (`pac-score/1`: no imports, a declared memory maximum, a fresh instance per scoring, a worker thread stopped at the time limit). A stock fixed-answer module written in AssemblyScript, built reproducibly (CI rebuilds it and compares). The scorer service: option A frame, item and answer endpoints, the score shown in the frame, the result sealed with the package ID and the answers, signed with the scorer key and returned to the operator, or, for a university-hosted scorer, to its university's connector (`CONNECTOR_URL`); usage counts per package and month. `pacport-scorer pack` and `check` |
| JSON Schemas v1 | Draft, in `spec/schemas/v1`: record plaintexts, feed records, authorization claims, result returns, registry entries and list, snapshot index, client release and bundle manifests |
| `@pacport/conformance` | Draft suite v1: schema validation, 30 black-box checks of an operator API (`pacport-conformance operator <url>`, including that it takes no check answers) and 21 of an option A vendor, driven through a cooperating operator (`pacport-conformance vendor <operator-url>`: frame-ancestors, CORS for the opaque origin, no cookies, forged, altered and replayed authorizations, no answer key in items, the returned result sealed, signed by a registered key and anonymous), 25 of a scorer the same way (`pacport-conformance scorer <operator-url>`: also the package named in the authorization, the scorer and package in the registry, the score back to the frame, and the package ID and answers in the result), and 16 of an operator's client release (`pacport-conformance client <operator-url>`: signed canonical manifest naming its source commit, served files matching it, CSP limiting scripts to the origin, connections to the operator API and frames to registered vendors and scorers, no referrer, nothing from other hosts). and 17 outside checks of a university connector (`pacport-conformance connector <url>`: public tool key only, anonymous Canvas configuration, unregistered platforms and forged or unsigned launches refused, staff and admin guards, security headers, no cross-origin reads). Run in CI against the dev operator, sample vendor, scorer, a fresh client build and a fresh connector, and passing against the test deployment |
| `dev-vendor` | A sample vendor: the option A frame page, item and answer endpoints, the option C gateway (`/pac/v1/gateway`) and key configuration (`/pac/v1/ohttp-keys`), scoring in memory. For development only |
| `@pacport/publisher` | `build`, `keygen` (dev only), `sign`, `verify`, `diff`; accessibility checks before signing |
| `dev-operator` | Profiles, events, authorizations and return handles for assessments and comprehension checks (naming the package when a scorer runs it; nothing the operator wrote is offered without one), no scoring, `POST /results`, prefix feed, signed snapshots, catalog, registry mirror, bundle mirror, the Oblivious HTTP relay for item APIs. For development only |

Tested end to end against a real Canvas (LTI 1.3 Deep Linking from Modules, student launch, course mode in a
headless browser, a vendor quiz in its sandboxed frame, feed sync, grades in the gradebook) with the scripts in [deploy/canvas-e2e](https://github.com/availabooks/pac/tree/main/deploy/canvas-e2e).

## Choices written into the specification

These are the places where the draft specification was silent and PacPort had to choose. All of them were written
into the specification on December 23, 2026, together with four decisions: unlimited attempts with the best score
counting (10, 17, 21), `https` links in chapters (11), retention set by the university and profile expiry of at most
400 days (25, 26), and the witness quorum (27). The list stays as a record of where each rule came from.

1. **Launch fragment.** Besides `c` (code) and `t` (seat token), the fragment carries `e` (edition) and `ch`
   (chapter): `/book/<book-id>#c=…&e=1.0&ch=3`. Edition and chapter are not secret, but keeping them in the fragment
   keeps them out of operator logs.
2. **Who signs check results.** Superseded on December 23, 2026 by scorers: checks are scoring packages, and the
   scorer signs. Before that, the operator signed check results with its authorization key and the record carried
   `signer_key_id`; connectors and the client still read such records.
3. **Signed check submissions.** Superseded the same day: the operator has no check endpoint, and checks use the
   assessment flow.
4. **Signed profile deletion.** `DELETE /profiles/{lookup_id}` with `{ signature }` over canonical
   `{ action: "delete_profile", lookup_id }`.
5. **Prefix paging.** `GET /feed/prefix/{p}?since=YYYY-MM-DD&cursor=…`; the next cursor is in a `pac-next` response
   header. Bodies are JSON Lines with `Content-Encoding: gzip`.
6. **Snapshot index.** The response is `{ index, key_id, signature }`, where `index` is
   `{ format: "pac-snapshot/1", operator_id, date, parts: [{ url, records, sha256 }] }`.
7. **Progress on a new device.** The client downloads its own 3-character prefix bucket and decrypts its records
   locally, so the operator never sees a request for one lookup ID.
8. **Record fields.** `check_result` carries `check_id`, `book`, `chapter`, `score`, `max_score`, `item_results`,
   `date`. `assessment_result` carries `max_score` too. `section_complete` carries `book`, `chapter` and `section`
   (a string such as `"3.2"`). The draft JSON Schemas in `spec/schemas/v1` pin these down.
9. **Operator entries.** Each operator also publishes `operator.json` (`operator_id`, `course_mode_origin`,
   `feed_endpoint`, `catalog_url`, `client_manifest_url`, `auth_key`). A connector with the steward's registry takes
   the course-mode origin, feed endpoint and key from the registry's operator entry (and the catalog and manifest
   URLs when the entry has them), and refuses an operator the registry does not list; `operator.json` fills in the
   rest. `catalog_url` is not yet in the specification's operator entry.
10. **Grades for readings.** A graded chapter placement scores the best comprehension-check result as a percentage, or
    100 once the chapter is marked complete if it has no check. Only that score reaches the LMS. Attempts are
    unlimited in v1, and the connector tells instructors that the best score counts.
11. **Chapter rendering.** Chapter HTML goes into a sandboxed frame (no scripts; same-origin, for highlights). Stylesheets are
    inlined, CSS `url()` references dropped, images replaced by data URLs of hash-checked files. `https` links open in a new tab with no referrer and show
    their host (the frame also allows popups that escape the sandbox, nothing else); other links become plain text.
12. **Checks of the course-mode client.** The connector re-fetches the client release manifest every 15 minutes, and
    at once when a cached hash disagrees with the pin, and refuses to send students to a client that does not match.
13. **Asking for an authorization.** The client sends `POST /authorizations { lookup_id, vendor_id, assessment_id,
    assess_pub, signature }`, signed with the profile key over canonical `{ action: "authorize", lookup_id, vendor_id,
    assessment_id, assess_pub }`. The reply is `{ authorization, frame_url, exp }`. Authorizations last the full 4
    hours. The JWS header is `{ alg: "EdDSA", kid, typ: "pac-authz+jwt" }`.
14. **Where the vendor frame lives.** The registry gives only the vendor's `origin`; PacPort frames
    `<origin>/pac/v1/frame`. The specification should name the path or add a `frame_url` field.
15. **postMessage into an opaque origin.** The specification says to post the authorization to the vendor's
    registered origin, but a frame sandboxed without `allow-same-origin` has an opaque origin, so no named target
    can match it. PacPort waits for `{ type: "pac-frame-ready" }` from the frame it created (checked by
    `event.source`), then posts `{ type: "pac-authorization", authorization }` with target `*`. The frame accepts it
    only from a course-mode origin listed in the registry, sends `pac-frame-ready` only to those origins, and its CSP
    `frame-ancestors` lists the same origins. The specification needs to say this.
16. **Option A uses the item API shapes.** The sample vendor's frame calls `POST /pac/v1/items` and
    `POST /pac/v1/answers` on its own origin, the shapes defined for option C, with `Origin: null`.
17. **When an authorization counts as seen.** Fetching items does not use it up; submitting answers does. If the
    result cannot be returned to the operator, the vendor releases it so the student can retry.
18. **Assessment result fields.** The sealed plaintext is `{ v: 1, type: "assessment_result", vendor_id,
    assessment_id, score, max_score, item_results, date }`; the specification lists only `assessment_id`, `score`,
    `item_results` and `date`.
19. **Finding the per-assessment key.** A feed record names the vendor but not the assessment. The connector tries
    each assessment of that vendor placed in the student's course; only the right key opens it.
20. **Reading the registry log.** Leaves are the canonical JSON of `{ entry, subject_sig, steward_sig }`. The
    checkpoint's key name is the log's origin line. The registry is small, so verifiers download every entry bundle,
    recompute the root, and check that it extends the last checkpoint they accepted, instead of fetching proofs. Witness
    cosignatures are choice 27. The steward can also sign the same entries as one list,
    `{ list: { format: "pac-registry-list/1", issued, entries }, key_id, signature }`; verifiers refuse a list older
    than the last one they accepted. The operator mirrors the log at `GET /registry/log/…` and the list at
    `GET /registry/vendors`.
    A revocation entry uses `revoked_key_id` (the specification calls it `key_id`, which clashes with the common
    field) and is signed by the steward only. Entries also carry `catalog_url` where needed.
21. **Grades for assessments.** A graded assessment placement scores the best vendor result as a percentage.
22. **Failed feed records are retried.** A record that fails verification holds the prefix's `since` date back, so it
    is fetched again on the next sync (and logged again).
23. **Paying vendors.** The operator keeps only monthly counts of authorizations per vendor.
24. **Edition prompt.** The first time an instructor opens a reading placement in a course (a new course, or one
    copied from an earlier term), and the operator's catalog has a newer edition of that book, the connector lists
    every reading of that book in the course that would change and asks once: move or keep. Editions compare
    numerically (`1.10` is newer than `1.9`). A chapter missing from the new edition stays on its old edition.
25. **Retention in the connector** (the university chooses the values). `"retention": { results_days, rotated_codes_days, audit_days }` in the
    configuration; after each sync the connector deletes decrypted results, codes retired by rotation (with their
    results), and audit entries older than that. Nothing is deleted unless configured.
26. **Profile expiry.** At most 400 days after last activity (the specification's cap). The dev operator uses 180 by
    default (`PROFILE_EXPIRY_DAYS`, refused above 400) and publishes it as `profile_expiry_days` in `operator.json`;
    the operator conformance checks require it.
27. **Witnesses.** Cosignatures follow C2SP tlog-cosignature (`cosignature/v1`: key ID from SHA-256(name, newline,
    0x04, key); signature over `cosignature/v1\ntime <t>\n` and the checkpoint body; the line holds key ID,
    8-byte time and signature). They are checked against Go's implementations (below). A
    verifier (connector `registry.witnesses` and `witness_quorum`; client `WITNESSES` and `WITNESS_QUORUM` at
    build time; sample vendor `REGISTRY_WITNESSES`) refuses a checkpoint without the quorum: 2 when three or more
    witnesses are listed, 1 when one or two are. `pacport-witness` serves the C2SP tlog-witness API
    (`add-checkpoint` with an RFC 9162 consistency proof, 409 with the size it last cosigned, and the monitoring
    path `<sha256(origin)>/checkpoint`); it records each checkpoint, flushed to disk, before answering, and handles
    one request at a time. The steward sends each checkpoint to every witness in `EXTERNAL_WITNESSES` with
    `pacport-registry submit-witness` and stops the deploy if one refuses; with outside witnesses set, only they
    are published as the witnesses readers require. Consistency proofs are checked against the RFC 6962 reference
    vectors, and `interop/witness-go` checks PacPort against Go implementations (December 26, 2026, all
    passing): its consistency proofs equal `golang.org/x/mod/sumdb/tlog`'s for every pair of sizes up to 70;
    the published checkpoint and the witness's cosignature open with x/mod's `note` and transparency-dev's
    cosignature/v1 verifier; the entry bundles hash to the checkpoint's root; and a Go client drives
    `pacport-witness` through first contact, a 409, a proof from tlog, and a damaged proof (422). Since December 26, 2026 the
    test deployment's witness runs on its own machine (a Pine64 board), but it is still run by the same people as
    the steward, so it shows the protocol, not independence. `pacport-registry witness`, which reads the whole
    log instead, remains for single-machine setups.
28. **Changing a registered key's details.** A logged entry can't be changed, so a vendor that moves to a new
    origin registers a new key there and the steward revokes the old key from that day; results the old key
    signed before then stay valid. The connector caches the registry for an hour, and fetches it again (once a
    sync) when a record names a key it doesn't know, so a new key works at once. The test deployment's build
    does this when `VENDOR_URL` changes.

## Reader choices

- **Book files.** Follows the specification's Content hosts section. The client asks the publisher's `content_origin` for
  `/files/<sha256>` and never falls back to the operator, which would show the operator what is being read; if the host is
  down the client says the book can't be reached. When a publisher has more than one valid key entry, the newest decides
  where its files are. A manifest is refused if a registered key signed it but it names another publisher. Requests are
  made without the browser's cache, as before, so a shared device keeps no copy of what was read.
  `@pacport/publisher/content-host` is a small handler that follows the rules, and `pacport-conformance content-host`
  checks one from outside. Neither can show that nothing is logged in front of it; only the audit can.
- **Text size.** The specification does not mention one. The client offers 85% to 200% for chapter text, kept on the
  device like the display name (session storage on a shared device) and never sent. It scales the sandboxed frame from
  outside, so the frame keeps its restrictions and needs no script. Chrome, Edge and Firefox hold the reader's place when
  the text reflows; Safari does not, and the client cannot scroll the frame for it.
- **Narration.** Follows the specification's Narration and Narration clips sections. A chapter element's `data-audio` names a clip in the same
  bundle, relative to the chapter, and reading order is the order in the chapter, so the manifest format is unchanged
  and every clip is hash-checked like any other file. The publisher tool refuses a chapter that names a missing clip.
  Clips play in the client, not the frame, from `blob:` addresses, so the client's page needs `media-src blob:` in its
  Content Security Policy. The passage being read is marked by moving the frame to `about:srcdoc#<id>`, which the
  frame's `:target` style shows; no script runs in the frame. Not yet checked by the tools: that clips are MP3 or AAC,
  that narrated elements do not contain one another, and, in the conformance suite, the client's `media-src`.

- **Highlights and notes.** Follows the specification's Highlights and notes section. A note keeps the words it marks, their
  offset in the chapter's text and 32 characters on each side, so it can be found again when a new edition moves them. If
  the words were edited, it goes on the passage between the same surroundings, or on one that keeps at least two thirds
  of its words, and the list says they changed. If the words are gone, the note stays in the list without a place. Notes are in their own IndexedDB database (session
  storage on a shared device). The client looks at the selection four times a second, because Safari's engine reports no
  selection events from a frame without scripts. Not built: keeping notes in a student hub. Selecting text by keyboard
  depends on the browser's caret browsing; a note on the whole chapter needs no selection. The sandbox change should
  have an outside security review before a certified operator relies on it.

- **Notes file.** Follows the specification's Notes file section (`notes-file.js`, matching in `anchor.js`). Choices made
  here: a repeated phrase is told apart by the 8 characters on each side, without spaces, because two copies of a book
  may space their text differently; a note whose text was edited since is a different note, so both are kept; colour and
  set title don't count. Notes with no known chapter are kept under chapter 0 and listed on the course page. Students
  can't yet pick a colour in the course client; it keeps the ones a file brings.

- **A publisher's look.** The theme may bring fonts as `@font-face` rules for `/fonts/` files in the client's release. The
  chapter's frames load nothing, so the client fetches the fonts once a visit and gives them to each frame as `data:`
  addresses. That needs `font-src 'self' data:` and `connect-src 'self'` in the client's policy; without them the chapter
  shows in the reader's own fonts. The conformance suite does not yet check that a client with another name in `product`
  names its operator.

## Assessments inside a chapter

- **Once each.** A chapter may hold an assessment only once, and at most 20 in all: a result does not say where in the
  chapter it was taken. A list that is not well formed is left out (the connector records it) and the reading still opens.
- **Kept by the connector.** `pac_embeds` is read at a placement's first launch and kept, like the edition, because the
  instructor may choose new places at the edition prompt. The client follows the launch: a course already on the device
  takes the edition and assessments of the link it was opened with.
- **Points in the catalog.** `chapterPoints` in `@pacport/publisher/points` lists them as a browser would read the page
  (with parse5). They are the IDs in the signed file, though narration later gives passages IDs of their own.
- **One scroll.** The page scrolls, not the chapter: each part's frame is as tall as its text, with or without assessments
  between the parts. The parts run no scripts and some browsers send no events from them, so the client
  measures them four times a second. CSS counters start again in each part.
- **Notes.** A note's place counts the text of the whole chapter across its parts, so splitting a chapter, or changing
  where it is split, moves nothing. One highlight can't cross an assessment, because a selection can't.
- **Columns.** The connector makes an assessment's own column when an instructor opens the reading or at the next sync,
  after looking for one with the same `resourceId` on the same resource link. It needs the AGS `lineitem` scope and the
  launch's `lineitems` address. Tested against a mock LMS, not yet a real Canvas.
- **Real Canvas.** On December 29, 2026, an instructor placed two assessments in a chapter from Canvas, both counting
  toward the reading. A student took one, and the reading's combined grade reached the gradebook.
- **Moving to another registry.** The connector refuses a registry list older than the last it accepted, but only when both
  come from the same steward. A cached log and a list from another steward can't be compared by date.
- **Moving to another operator.** A student's code belongs to one operator. When the connector's default operator
  changes, a student who launches gets a new code there, and the old one stays for the results it already has; grades
  combine both. Before December 29, 2026 the old code was reused, so the new operator's results were never collected.
- **The vendor's name** comes from the registry, because the catalog may name the scorer that runs the package.

## Assessment approvals

- **When it shows.** The student sees it once the assessment is opened, because it covers the package in the authorization.
  The connector's picker shows it for the newest registered package, the one operators use.
- **Whose book.** The client and connector take the publisher from the registered key that signed the book's manifest, not
  from the operator's catalog. A key built into a client release but not in the registry shows no approvals.
- **Making one.** `pacport-registry approve`, which refuses without `--author-consents`; `revoke <approval id>` withdraws it.

## Item API (option C) choices

- **Suite and messages.** Only DHKEM(X25519, HKDF-SHA256), HKDF-SHA256 and AES-128-GCM, built from the noble
  primitives already in `@pacport/core`, so the browser needs no HPKE support of its own. Binary HTTP messages are
  known-length only. The code reproduces the RFC 9458 example byte for byte (`spec/vectors/v1/ohttp.json`).
- **Gateway key.** The sample vendor keeps one X25519 gateway key (`OHTTP_KEY_FILE`, key ID 1) and signs its key
  configuration afresh on each request, good for 7 days. The relay keeps a vendor's configuration for 10 minutes.
- **Size limits.** The relay forwards requests and replies up to 256 KiB. The client draws an inline image up to
  256 KiB and plays a recording up to 1 MiB (once decoded); a bigger image is shown as its alternative text, and a
  bigger recording is left out.
- **Location on Cloudflare.** A Worker that fetches another Worker while answering a student passes on that student's city,
  postal code and coordinates in `request.cf`, even with fresh headers and through a Durable Object elsewhere. A relay on
  Workers must send from something no student's request started, such as a Durable Object's alarm. The dev operator runs
  on Node, where this does not arise.
- **No fallback.** If the item API can't be reached, the client says so and does not fall back to the vendor's frame,
  which would show the vendor the student's network address.
- **Not built yet.** Conformance checks for an item API vendor and for the relay; practice sets, which will reuse the same
  item drawing.

## Scorers: phase A choices

- **Module interface.** `score(input, input_len, data, data_len) -> i64` with the answer key passed as separate
  bytes, so a module need not decode base64. The result is UTF-8 JSON at a pointer and length packed into the i64.
- **Memory and time.** The runner reads the module's own declared memory maximum (it must have one, within
  `limits.memory_mib`) instead of watching growth, and runs each scoring in a fresh worker thread, stopped 3
  seconds after `limits.time_ms`; a scoring that took longer than the limit is rejected.
- **Answers kept.** The scorer keeps only answers to the package's items, in the shapes their kinds allow, and
  puts them in the sealed result (always, per the decision of December 23, 2026).
- **Checks.** The dev operator's checks use vendor ID `pacport-dev-checks` (registered with `operator_id`), and its
  catalog lists `check_id` and `check_vendor_id` per chapter only when a scorer is registered for the check. The
  connector fetches the catalog once a sync to know which check IDs to try.
- **Choosing a scorer.** The operator uses the newest valid package entry and the first scorer it allows that is
  not university-hosted. The authorization names the package, never the scorer.
- **Withdrawing a package.** A revocation whose `revoked_key_id` is the package ID.
- **Billing.** The scorer counts usage per package and month (`GET /pac/v1/usage` with a bearer token). Item
  statistics (over at least 20 results) are not built.
- **Key changes and packages.** A package entry's ID (`scoring_package:<vendor>:<package>`) names the package but
  not the key that signs it, and the entry is valid only while that key is. So when a vendor's key changes, its
  packages need new versions to be registered again: the test deployment's checks went to version 2 when the
  operator moved, and to 3 when each party began making its own key. Whether the ID should include the key is
  an open question for the specification.
- **Revocation dates are whole days.** A key revoked from a date is refused for everything dated that day, so a
  key revoked on the day it was replaced would lose what it signed earlier that day. The test steward revokes a
  superseded key from the day after its replacement starts. (The first five keys replaced this way, on
  2026-12-24, were revoked from that day, before this was noticed.) A key revoked because it leaked should still
  be revoked at once; whether the specification should allow a time as well as a date is an open question.
- **A record is checked once.** The connector checks a feed record's signature when it first stores it and
  doesn't check it again when the feed is read again: a key revoked later would otherwise reject results it had
  already accepted.
- **Hosting.** The scorer runs as a Node container. A Workers scorer would deploy each package as its own Worker,
  because Workers cannot compile WebAssembly sent at run time; not built.

## Scorers: phase B choices

- **Results from the university's scorer are numbered below zero.** They are not feed records, so they take
  sequence numbers counting down from -1 for the student's lookup ID; feed records keep theirs. A table of the
  signatures already stored makes a repeated post harmless.
- **Finding the student.** The connector tries the per-assessment keys of every active enrollment in a course
  where the assessment, or any book, is placed, and keeps the first that opens the result and matches a
  placement. That costs one key derivation per enrollment tried, which is fine at a university's scale.
- **What is compared in a re-run.** The score, the maximum, and each item's ID and `correct` flag, in order.
- **A re-run that fails to run** (a package that will not load, or a module error) is logged and the result is
  kept unmarked: a broken re-run is not evidence against the scorer.
- **Item statistics.** The scorer keeps, per package and month, the number of results, the number with each
  score, and per item how often it was answered, answered correctly and each choice picked (`COUNTERS_FILE`
  keeps these and the usage counts across restarts; nothing per result is kept). A vendor asks with
  `pacport-scorer statistics`, which signs the request with its vendor key; the scorer answers with every
  ended month that has at least 20 results, signed with its scorer key. Monthly, closed periods are the choice
  that stops a vendor from learning one student's answers by asking just before and just after that student's
  result. Not yet: statistics on the Workers connector's re-runs, or for results the operator's feed holds.
- **The steward job starts from the log.** It rebuilds its working list from the logged entries
  (`pacport-registry list-from-log`), adds the new ones, writes the log, and only then publishes the list, so a
  refused log (a logged entry changed) leaves both as they were and stops the deploy. Before this, a refused log
  once left a published list that disagreed with the log.
- **A package that gains a scorer gets a new version.** Its registry ID does not change with its scorer list, and
  a logged entry cannot change, so the test checks went to version 5 to list the university scorer. Whether the
  spec should make this the rule or give scorer listings their own entries is open.
- **The client falls back** to the operator's frame when the course names no scorer, the registry cannot be read,
  or the package's entry does not list the named scorer. It keeps the named scorer with the course on that device
  and takes it from each launch, so a university that stops running one is followed at the next launch.

## Not done yet

- Scorers, phases C and D: enclave scorers; outside services (host functions with recorded responses) and the
  `long` item kind. Re-runs on the Workers connector (Workers cannot compile
  WebAssembly sent at run time, so it would need the packages deployed with it).
- A deployed Workers connector, and Queues for large feeds (the Cron Trigger runs one sync at a time).
- A final read of the word lists (22 less familiar words remain in `nouns1`), and freezing word lists v1 and the schemas.
- Inside checks for connectors (egress, retention, code storage) need an operator's cooperation or an audit; the suite checks only what is reachable from outside.
- Independent witnesses (run by other organizations), and proofs for verifiers that do not read the whole log.
- Conformance checks for option C, assessments placed inside a chapter and practice sets (spec 2026-12-29), independent verification of reproducible builds (CI checks only that two builds match), phase 2 blind tokens and enrollment licenses, the
  student hub extension.
