# PAC Specification

Draft of 2026-11-30.

PAC (Protocol for Accountless Coursework) lets universities assign textbooks, reading analytics and third-party assessments while no party outside the university can tell which person did the work. Only the university can connect a student to their reading record and scores.

## Status and scope

- **Status.** Draft. Availabooks is the protocol steward.
- **Scope.** This specification binds every PAC operator, university connector, assessment vendor, scorer and content publisher. An individual operator's prices, contracts and corporate governance are out of scope.
- **Operators.** PrivaCourse is the first certified operator. Its implementation and business terms are its own and outside this specification.
- **Neutral labels.** Derivation labels use the `pac/` prefix and never name an operator, so codes, derived keys and test vectors work the same with every certified operator.
- **Publication.** This specification, its word lists, test vectors and JSON schemas are published in this repository under CC BY 4.0, so anyone can implement or republish them.
- **Reference implementation.** The open-source core library, connector, client, vendor SDK, publisher tooling, registry and conformance suite are PacPort, the reference implementation. It is one implementation of this specification, not part of it.

## Overview

A university issues each student a secret course code. The student reads, takes comprehension checks and takes vendor assessments in an account-free course mode run by a certified operator. The book's files come from its publisher, and course mode puts graded assessments from one or more vendors into the chapters. Results flow back to the university as an encrypted public feed that only the university can read.

### Goals

- Students use course materials with no operator account, and no name, email or student ID is ever sent to the operator.
- The university is the only party that can link a course code to a student.
- Content publishers never learn who is enrolled in any course. A publisher that serves its own books to course mode can see, for a moment, that a network address loaded a course file; it keeps no record of it and gets nothing that names a student, course, university or operator account (Content hosts).
- Assessment vendors never learn who a student is, and cannot link one student's assessments to each other.
- No party outside the university sees both which profile did the work and how well it was done, even when an operator writes its own assessments.
- Results are tamper-evident: the university can verify that each score came from the named vendor or scorer, unchanged.
- Universities integrate once, through the university connector. Vendors integrate once, through the shared vendor key registry. Both then work with any certified operator, and a university can switch operators without changing its connector, its content placements or its vendors.

### Non-goals

- Identity-based proctoring. It defeats the design and is not supported.
- Account recovery by the operator. The LMS link is the only way back in.
- Instructor dashboards at the operator. Reporting lives in the LMS.
- Full anonymity. The system is pseudonymous: the university can identify students, and the operator briefly sees network addresses.

### Design principles

1. **Knowledge is split by party.** No single party outside the university holds both identity and activity. The student's browser joins what each party sends: the book from its publisher, the coursework from the operator, and each assessment from its vendor or scorer.
2. **The code is the account.** A secret course code, issued by the university, stands in for login, keys and identity.
3. **Secrets stay in the browser.** The code travels in the URL fragment and is never sent to a server.
4. **Stored data is unreadable to its host.** The operator stores events and results encrypted to keys only code holders can derive.
5. **Trust is made checkable.** Open specifications, open-source client code, published test vectors and independent audits replace promises.

## Roles

The university is the only party that ever holds identity and activity together.

| Role | Responsibilities | Knows | Never knows |
| --- | --- | --- | --- |
| Student | Reads, takes checks and assessments | Their code, code words, progress, scores | Nothing withheld |
| University (with university connector) | Buys seats; through its connector, issues codes, launches course mode, pulls and decrypts the feed, writes grades | Code-to-student mapping; decrypted analytics and results | Nothing withheld |
| Operator | Runs course mode, sells seats (unless the publisher sells them), verifies tokens, issues vendor authorizations, relays vendor traffic, publishes the feed; never scores | Anonymous profiles (lookup ID and public keys); event timing; transient network addresses; which institutions bought seats | Student identity; which university a profile belongs to; stored event and result contents; answers and scores, including for its own assessments and comprehension checks |
| Assessment vendor | Delivers and scores its own assessments, or writes scoring packages for a scorer to run | Scoring its own: per-assessment public key, answers, scores; network address only if loaded directly. Using a scorer: usage counts, and item statistics over at least 20 results | Student identity; lookup ID; links between one student's assessments |
| Scorer | Runs vendors' and operators' scoring packages, shows their items, seals and signs the results | Per-assessment public key, answers, scores; network address | Student identity; lookup ID; which university a profile belongs to; links between one student's assessments |
| Content publisher | Publishes books as signed release bundles and serves their files to course mode; licenses content to operators; may approve assessment packages for its own books; in phase 2, may sign and sell enrollment licenses | Its own readers; which operators it licenses, and how many enrollments; transient network addresses of course readers, with the file each request asks for | Who is enrolled in any course; which of its own reader accounts belong to students in a course; codes; assessments taken; results |
| Payment company | Takes students' payments for enrollment licenses and passes the money to the publisher | Who bought a license, and when | Course; university; codes; profiles; reading; assessments; results |
| Steward | Maintains this specification, certifies operators and connectors, runs the shared registries | Certified operators, connectors and vendors | Codes, profiles and results |

Availabooks is both the steward and the first content publisher. The roles are kept separate in this specification. An operator may also be a vendor, writing assessments and comprehension checks for its own courses, but then a scorer that is not the operator scores them (P8). Every flow outside the university carries only codes, public keys or ciphertext.

Identity stays inside the university, where the LMS hands launches to the connector over LTI 1.3. Every flow that leaves the university carries only a code in a URL fragment, public keys, ciphertext or signed bundles. The steward's registries hold the public keys every party checks.

## Privacy model

The protocol guarantees that identity and course activity are never held together outside the university, provided the parties do not collude and the published client code is the code that runs.

### Properties

- **P1 Unlinkable identity.** Operators, vendors and content publishers receive no name, email, student ID, LMS user ID or course name.
- **P2 Unreadable storage.** Events and results at rest at the operator are encrypted to keys derived from the course code.
- **P3 Non-revealing retrieval.** University queries do not reveal which profiles belong to the university.
- **P4 Cross-assessment unlinkability.** A vendor or scorer cannot tell that two assessments were taken by the same student.
- **P5 Payment unlinkability.** Seat tokens are blind-signed, so the operator cannot tell which purchase a profile came from.
- **P6 Result integrity.** Every result is signed by its vendor or its scorer and verified by the university.
- **P7 Organizational separation.** Content publishers and operators are separate organizations on separate infrastructure with no shared logs. A publisher's content host is also separate from its own reading site.
- **P8 Scoring separation.** No organization scores work for profiles it operates. An operator never scores anything, and work an operator writes (its own assessments and its comprehension checks) is scored only by a scorer. A central scorer is a separate organization from every operator whose students it scores, on separate infrastructure with no shared logs, and is audited like an operator. Vendors that are not operators may score their own assessments. Practice marked in the student's own browser is not scoring (Practice).

### Threat model

| Threat | Mitigation |
| --- | --- |
| Public reads the open feed | Ciphertext only, under unguessable lookup IDs |
| Operator reads stored data | Data encrypted to public keys; the operator holds no private keys |
| Operator links traffic to publisher reader accounts | Separate organization, domain and infrastructure; no shared logs or analytics |
| Publisher links course reading to its reader accounts, or to records in the public feed | Content host on its own registrable domain, with no cookies, accounts or request logs, apart from the reading site; yearly independent audit. This rests on the publisher keeping the rules, not on the design (Residual trust) |
| Publisher that sells licenses links a buyer to coursework | Licenses are blind-signed; students pay a separate payment company, which passes on no buyer details; the license stays with the university's connector |
| Someone claims an approval an assessment does not have | Approvals are signed by the publisher, name one exact package, and are checked by the client and connector in the registry |
| Publisher or its content host alters a chapter | The client checks every file against the signed manifest, which it gets from the operator |
| Vendor links assessments to one student | Fresh per-assessment keys; no lookup ID sent to the vendor |
| Operator forges or alters scores | Vendor or scorer signatures verified by the university against the public key registry |
| Operator writes its own assessments and links scores to profiles | Scored only by a separate scorer (P8); the operator never sees answers or scores; connectors reject results for an operator's own vendor IDs that a scorer did not sign |
| Scorer links one student's assessments | Fresh per-assessment keys; no lookup ID sent to the scorer; no network addresses in its logs |
| Scorer alters a score | Scorer signature; the sealed result carries the answers, so the package can be run again on them (Re-run check) |
| Leaked or shared code | The university rotates the code and ignores events under the old lookup ID |
| Shared computer | Session-only storage option; "Not you?" removal |
| A book's HTML tries to run code as the client | The chapter's frame never allows scripts; scripts and event handlers are removed; signed bundles; strict CSP |
| Malicious client update exfiltrates the code | Open-source client, reproducible builds, published hashes, client pinning by the connector, strict CSP, audits |
| Collusion between an operator and a vendor | Neither holds identity; contractual no-re-identification terms |
| LMS provider combines its data with an operator's | Connector conformance profile keeps codes out of LMS analytics; contractual terms |

### Residual trust

- The operator sees event timing at the moment events happen, and stores only their ciphertext.
- A scorer sees answers and scores in plaintext at the moment of scoring, and the student's network address, but does not retain them. A scorer used for many assessments sees many students' addresses, so its logs follow the operator logging rules.
- A scorer holds vendors' scoring packages, including answer keys. Scorer terms and audits protect them.
- The operator sees network addresses transiently for rate limiting.
- Whoever serves book files (the publisher's content host or, for a publisher without one, the operator) can see, at the moment of each request, which chapter and which narration clip went to a network address. Clips are fetched one at a time, so they show the pace of listening, not just that a chapter was opened. The requests name no profile, and the logging rules forbid keeping them with an address.
- A publisher's content host serves only course mode, so a request to it shows that someone at that address is reading in a course. The browser also names the operator in the request's `Origin` header, which the page cannot suppress. Matching those addresses with the visitors to the publisher's own site would link reader accounts to courses. Only the content host rules and their audit prevent this. When the steward is also a publisher, the audit matters most, because the steward would be checking itself.
- Where students buy their own licenses, the payment company and its payment processor know that a named person bought course access. The time and network address of the purchase could be matched with reading or coursework if they pooled records with the publisher or operator. The separation, no-logs and audit rules prevent this, not the design.
- The university must trust that the deployed client matches the published source. Client integrity measures and client pinning make this checkable.
- A content publisher must trust that universities run connectors that check enrollment licenses. A university that colludes with its operator, or runs an altered connector, could skip the check; the operator's license audit covers this (Paying content publishers).

### FERPA position

- Education records exist at the university once the connector decrypts the feed.
- The operator acts for the institution but holds no personally identifiable information, so it relies on de-identification under 34 CFR 99.31(b)(1).
- Whether coded records held for an institution that holds the key count as education records is unsettled. The risk is low because nothing identifiable sits outside the university.
- Universities obtain a short written no-re-identification commitment from their operator, and operators flow the same terms down to vendors.
- Content publishers and the steward handle no education records. Whether the network addresses a content host briefly sees change this needs a lawyer's view (Open questions).

## Course codes and key derivation

Each student gets one random 130-bit code per course enrollment, and every identifier and key is derived from it in the browser or the university connector.

### Code format

- 26 characters of RFC 4648 base32 (A–Z, 2–7), 130 bits from a cryptographically secure generator.
- Displayed in groups of four with hyphens, e.g. `K7QM-4XRT-9WPL-…`.
- No institution prefix, course marker, checksum or other structure.
- Generated by the university connector or another university-run service. Operators never generate course codes, and codes never reach operator servers.

### Delivery

The university shows the student a link with the code in the URL fragment:

```
https://<operator-origin>/book/<book-id>#c=<code>&t=<seat-token>
```

Browsers do not send the fragment to servers, so the code never reaches the operator's servers, CDN or logs. The book ID identifies content only. The seat token is present only when seats are gated (see Seats and blind tokens).

### Normalization

Before any derivation, the code is uppercased and every character outside A–Z and 2–7 is removed. All implementations must apply exactly this rule.

### Derivation

All values use HKDF-SHA256 (RFC 5869) with the normalized code's 26 ASCII bytes as input keying material, an empty salt, the info label below as ASCII bytes, and an output length of 32 bytes unless stated otherwise.

| Value | HKDF info label | Sent to the operator |
| --- | --- | --- |
| Lookup ID (32 bytes, hex) | `pac/lookup/v1` | Yes |
| Signing keypair (Ed25519 seed) | `pac/sign/v1` | Public key only |
| Encryption keypair (X25519 seed) | `pac/enc/v1` | Public key only |
| Per-assessment keypair (X25519 seed) | `pac/assess/v1/<vendor-id>/<assessment-id>` | Never; the vendor receives its public key |
| Code words | `pac/codewords/v1` | Never |

The raw code and all private keys never leave the browser or the university connector.

### Key construction

Every implementation turns HKDF output into keys exactly this way, so that independent implementations derive identical keys from the same code.

- **Lookup ID.** The 32-byte output, written as 64 lowercase hex characters.
- **Ed25519 signing keys.** The 32-byte output is the RFC 8032 private key seed. In libsodium this is `crypto_sign_seed_keypair`.
- **X25519 encryption keys** (profile and per-assessment). The 32-byte output is used directly as the RFC 7748 private key; the X25519 function applies clamping. The public key is X25519(private key, 9). Implementations must not hash the output first. In libsodium, derive the public key with `crypto_scalarmult_base`, not `crypto_box_seed_keypair`, which hashes the seed with SHA-512 and produces different keys.
- **Code words.** HKDF with an output length of 4 bytes.
- **Sealed records.** The libsodium sealed box (`crypto_box_seal`): an ephemeral X25519 key, XSalsa20-Poly1305, and a nonce of BLAKE2b-192 over the ephemeral public key followed by the recipient public key.
- **Signatures.** Ed25519 (RFC 8032, pure mode) over the raw ciphertext bytes.

## Code words

A three-word phrase such as "Blue Otter Lantern," derived from the code, lets a student confirm that the course-mode client and the university are using the same code.

### Derivation

1. Derive 4 bytes with HKDF-SHA256, info `pac/codewords/v1`; read them as a big-endian 32-bit integer `n`.
2. Word 1 = `adjectives[(n >> 22) & 1023]`; word 2 = `nouns1[(n >> 12) & 1023]`; word 3 = `nouns2[(n >> 2) & 1023]`.
3. If the phrase matches a blocklist entry, repeat with info `pac/codewords/v1/1`, then `/2`, and so on; use the first phrase not blocked. An entry is three tokens, one for each word; a token is a word, or `*`, which matches any word. So `big hippo *` blocks every phrase that starts "Big Hippo".

### Word lists

- Three lists of exactly 1,024 words each, so each word comes from an exact 10-bit slice with no bias.
- Concrete, friendly, easy to picture: colors, animals, everyday objects.
- No word that sounds like another word that could fill the same place in a phrase: another adjective for the first word, another animal, plant or food for the second, another object or place for the third. Homophones of other kinds of word are allowed, because the slot makes them clear: "bear" is fine as an animal although "bare" sounds the same.
- No near-identical spellings of words of the same kind, no hard spellings, and no offensive, sad or medical words.
- A published blocklist of combinations that read badly together. An entry can use `*` for any word, so one entry blocks a bad pair with every third word.

### Versioning and test vectors

- Word lists and the blocklist are published in this specification, versioned, and never edited once published. Changes ship as `v2`.
- The specification publishes test vectors: sample codes with their expected lookup IDs, public keys and phrases.
- Every implementation (university connectors, LMS plugins and every operator's client) must pass the test vectors.

### Rules

- The phrase is a visual check only. With 30 bits, collisions are expected after roughly 30,000 codes, which is acceptable.
- The phrase is never a login, recovery method or lookup key.
- The connector shows the phrase next to the launch link; the client shows it in the header.
- An optional color and icon may be derived from the same output, always shown alongside the words.

## Course-mode client

Each operator serves an open-source course-mode web app that has no login, keeps secrets in browser storage on the operator's own origin, and never sends the code or the student's chosen name to any server.

### Origin and isolation

- Served only from the operator's course-mode origin, a registrable domain separate from any content publisher's, so cookies and storage are isolated by the browser.
- No login, no account features, no links that pass a session to or from a publisher's site.
- No third-party scripts, analytics, tag managers, ad pixels, error reporters or session-replay tools.
- Strict Content Security Policy: `connect-src` limited to the operator's API (and the OHTTP relay, if used) and the registered content hosts of the publishers whose books it offers; vendor content only in cross-origin iframes. A client that plays narration also needs `media-src blob:`, and allows no other media source.
- `Referrer-Policy: no-referrer` on every page.
- Book files come from the publisher's content host (Content hosts) or, for a publisher without one, from the operator's mirror. They never come from the publisher's reading site. The client gets each book's signed manifest from the operator, checks the signature, and checks every file's hash against the manifest before displaying it.
- Requests to a content host are plain `GET` requests for a file named by its hash. They carry no cookies, credentials, referrer, query or added headers, and nothing derived from the code, the profile or the student's use of the book. The client sends the content host nothing else.

**Top-level only.** Course mode always runs as a top-level page. Connectors open it in a new tab or window, and the client sends `Content-Security-Policy: frame-ancestors 'none'` so no LMS or other site can frame it. Browsers partition storage in embedded frames, so a framed client would also lose its codes and display name between visits.

### First visit

1. Read the code (and seat token, if present) from the fragment, then remove the fragment from the address bar.
2. Normalize the code, derive the lookup ID, keys and code words.
3. Ask whether this is the student's own device. If not, keep everything in session storage only.
4. Show the code words and ask the student to confirm they match the LMS.
5. Ask, optionally, "What should we call you?"
6. Register the profile if the lookup ID is new (see Profiles and event recording).

### Publisher's look

With the publisher's written permission, a client may carry the publisher's name, logo and look instead of the operator's, so that a book in a course reads like the same book on the publisher's own site.

- **The operator is always named.** The client says in words who runs the course service: on the first screen a new student sees, in the menu and in Settings. The words stay on the screen or one step away, and are not in smaller or fainter type than the text around them.
- **Only with that publisher's books.** A client that offers books from several publishers shows each publisher's name and logo only with its own books.
- **A look, not a link.** The client copies the publisher's design. It loads nothing from the publisher's reading site and offers no publisher sign-in. The separation rules (P7, Separation from course activity) are unchanged.
- **Same terms for all.** A publisher that is also the steward offers its look to every certified operator that licenses its books, on the same terms.
- **Fonts.** Fonts ship in the client's signed release and load only from the course-mode origin (`font-src 'self' data:`). A client fetches them once for a visit, not once for a chapter, so font requests do not show the operator when chapters are opened.

### Display name rules

- Stored in local storage (or session storage on shared devices) on the operator's course-mode origin only. Never in a cookie.
- Never included in any network request, form, vendor launch, export file name, page title or URL.
- Never supplied by the LMS. The student types it.
- Scoped per device; the student enters it again on a new device, unless they link a personal hub (see Student hubs).

### Returning, devices and courses

- The client keeps a local list of codes entered on that device, with a course switcher showing each profile's code words and the student's label for it.
- The same code on another device derives the same profile. The client shows progress by downloading the profile's whole 3-character prefix bucket from the feed and decrypting its own records locally, so the operator never sees a request for one lookup ID.
- Requests for different codes carry no shared identifier, and no request ever carries two lookup IDs.
- A "Not you? Remove from this device" control clears the name, codes and cached data. An optional idle timeout applies on shared devices.
- Lost code or cleared browser: the student clicks the LMS link again. The operator cannot recover a code.

### Chapter display

- Chapter HTML is shown in a sandboxed frame in which no script can run, built only from files checked against the signed manifest.
- The frame may have same-origin access (`allow-same-origin`), so that the client can read what the student selects and mark highlights. It never has `allow-scripts`: the two together would let a book run code as the client. The client also removes scripts and event handlers from the chapter before showing it.
- Stylesheets from the bundle are inlined, and CSS `url()` references are dropped. Images are replaced by data URLs of hash-checked files; any image not in the bundle is removed.
- **Links.** `https` links open in a new tab with no referrer (`target="_blank"`, `rel="noopener noreferrer"`) and show the destination's host. Every other link (relative, `mailto:`, `javascript:` and so on) is shown as plain text. The frame allows popups that escape the sandbox, and nothing else besides same-origin access, so a click opens an ordinary tab. Links are part of the signed bundle; a click tells the destination only that someone reading the book followed it.

### Narration

A book may include recorded narration: audio clips that read a chapter's passages aloud. Narration is optional for publishers, and a chapter reads the same without it. When a book has narration, every certified operator's client offers it.

- **Finding clips.** An element with a `data-audio` attribute is a narrated passage (see Narration clips). Passages play in the order they appear in the chapter. The client ignores a `data-audio` that does not name an audio file in the manifest.
- **Checked before playing.** The client checks each clip's hash against the signed manifest and refuses to play one that fails, as it does for text.
- **Played outside the chapter.** The client plays clips from memory (`blob:` addresses), outside the chapter's frame. The frame gains no scripts and no permissions.
- **Following along.** The client may show which passage is being read by giving each passage an ID and moving the frame to `about:srcdoc#<id>`, where a `:target` style marks it. This needs no script in the frame.
- **Only when asked.** Narration never starts by itself, and the client fetches no clip until the student starts it. It may then fetch the next passage ahead of time.
- **Not recorded.** Listening is not an event. Requests for clips carry no code, lookup ID or other identifier, and the client reports nothing about what was played.

### Highlights and notes

A client may let students highlight passages and write notes. They belong to the student, and no one else receives them.

- **Never sent.** The client never sends a highlight or note, or the fact that one exists, to the operator, the university, the publisher or a vendor. Making one is not an event.
- **Kept on the device.** They are stored in the browser, on the operator's course-mode origin. On a shared device they last only until the tab closes, and the client says so. "Remove from this device" deletes them, with a warning first.
- **Or in the student's hub.** A student who has linked a hub may keep them there, encrypted (see Student hubs). They may also let course mode read their notes from the publisher's free reader there (Notes link). Highlights and notes work without a hub.
- **The student can take them.** The client offers them as a file a person can read, made in the browser, and as a notes file (below).

#### Notes file

A notes file lets a student carry their own notes between sites that show the same book: from the publisher's free reader into a course, from a course to the free reader, or from one operator to another. These are copies. Nothing keeps two sites in step. A student with a hub can also let course mode read their free-reader notes directly (Notes link).

- **The student does it.** The student saves the file on one site and chooses it on the other. No site suggests a file it has found, sends one to another site, or passes the student along with one.
- **Made and read in the browser.** Saving or adding a file sends no request to the operator, the publisher or anyone else. Added notes are then kept as any other note is: on the device or in the student's own store. The free reader keeps them in the student's own store, never on the publisher's servers.
- **No identity.** The file holds the fields below and nothing more: no name, email, account, hub address, device, course, university, operator or note ID, and nothing that says which site made it. The student's own words are copied as they are, so a site says what is in the file before saving it.
- **Only known fields.** A site reads the fields below and ignores the rest, so a file can't carry a hidden identifier in. It gives each added note a new ID, and keeps no record that a note came from a file or when.
- **Checked.** A site refuses a file that isn't valid JSON in this format, or is for another book, and adds nothing from it. It skips a note whose fields are not valid and tells the student how many it skipped. Everything in a file is shown as text, never as HTML.
- **No duplicates, nothing lost.** Adding the same file twice adds nothing the second time: a note with the same words, text and surroundings is skipped. A note whose passage or chapter can't be found is listed without a place, never dropped.
- **Never required, never paid for.** No course may require or ask for one, and no operator or publisher charges for it or reports its use. Vendors never receive notes.

The file is JSON (schema `notes-file`):

```
{ format: "pac-notes/1", book_id, edition?,
  notes: [ { chapter?, quote, prefix, suffix, text, color, set?, created } ] }
```

- `book_id` is the book's ID in its bundle manifest. A publisher's reader uses the same ID, or maps its own to it. `edition` is for information.
- `chapter` is the chapter's number in the manifest. A publisher's reader that names chapters another way maps them to these numbers. It is left out when the site can't tell.
- `quote` is the marked words, and `prefix` and `suffix` up to 32 characters on each side. Each run of whitespace, and each break between paragraphs, is one space. An empty `quote` means a note on the whole chapter.
- `text` is the student's note, empty for a highlight. `color` is `yellow`, `green`, `blue`, `pink` or `purple`. `set` is the title of the student's note set. `created` is a date (`YYYY-MM-DD`), with no time.
- A file holds at most 10,000 notes and 10 MB.

## Profiles and event recording

A profile is a lookup ID plus two public keys; every event is encrypted in the browser and signed before the operator stores it.

### Registration

```
POST /profiles
{ lookup_id, sign_pub, enc_pub, seat_token? }
```

- The operator stores only `lookup_id`, `sign_pub`, `enc_pub` and a creation date.
- If seats are gated, the operator verifies the blind-signed token, checks it is unspent, and marks it spent.
- Registration is rate-limited; storage per profile is capped.

### Events

1. The client builds an event, e.g. `{ type: "chapter_complete", book, chapter: 3, date: "2026-11-21" }`.
2. It encrypts the event to `enc_pub` (libsodium sealed box) and signs the ciphertext with the signing private key.
3. It sends `POST /profiles/{lookup_id}/events { ciphertext, signature }`.
4. The operator verifies the signature against `sign_pub` and appends the ciphertext. It cannot decrypt it.

### Record encoding

- **Canonical JSON.** The plaintext of every event and result is canonical JSON (RFC 8785), encoded as UTF-8, before it is sealed.
- **Types.** Every plaintext has `v` (schema version, an integer) and `type`. Protocol v1 defines `section_complete`, `chapter_complete`, `check_result` and `assessment_result`. The specification repository publishes a JSON Schema for each, and receivers reject unknown types.
- **Fields.** `section_complete`: `book`, `chapter`, `section` (a string such as `"3.2"`), `date`. `chapter_complete`: `book`, `chapter`, `date`. `check_result`: `vendor_id`, `check_id`, `package`, `book`, `chapter`, `score`, `max_score`, `item_results`, `answers`, `date`. `assessment_result`: `vendor_id`, `assessment_id`, `score`, `max_score`, `item_results`, `date`, plus `package` and `answers` when a scorer made it. `answers` is the list the student submitted (`[{ id, value }]`), so a result can be checked by running its package again.
- **Dates.** Day-level ISO 8601 strings (`YYYY-MM-DD`), never times.
- **Transport encoding.** In JSON messages, keys, ciphertexts and signatures are base64url without padding, and lookup IDs are lowercase hex.
- **Example.** `{"book":"intro-bio","chapter":3,"date":"2026-11-21","type":"chapter_complete","v":1}`, with keys sorted as RFC 8785 requires.

### Granularity

- Record section or chapter completion and day-level dates by default.
- Do not record per-page timestamps, scroll depth, dwell time, or time of day.
- Do not record whether, when or how far a student listened to narration. Listening can suggest a disability.
- Do not record highlights or notes, or how many there are.
- Any new event type requires a published specification change.

### Deletion and expiry

- `DELETE /profiles/{lookup_id}` with `{ signature }`, made with the signing key over canonical `{ "action": "delete_profile", "lookup_id": … }`, removes the profile and all its data.
- Profiles expire a published number of days after last activity, `profile_expiry_days` in the operator's `operator.json`, and never more than 400 days after it, so a student can be away for a year without losing their history and no idle profile is kept longer. Expiry removes the profile and its records.

## Comprehension checks

Comprehension checks are optional graded quizzes at the end of a chapter. They are scoring packages, written by the operator (or by anyone it chooses) and run by a scorer, so the operator never sees a check's answers or score. An operator need not offer any: a chapter without a check is graded by completion (University connector, Grades), and ungraded self-tests belong in Practice, which needs no scorer.

1. The operator registers a vendor ID for its checks (a `vendor_key` entry with its `operator_id`, so connectors know the vendor is the operator) and registers each check as a scoring package (Scoring packages) with `kind: "check"` and the check's `book`, `edition` and `chapter`.
2. The catalog lists the check for its chapter as `check_id` and `check_vendor_id`.
3. The student takes the check through the assessment flow, with the check ID as the assessment ID: the client derives the per-check key pair with info `pac/assess/v1/<check-vendor-id>/<check-id>`, the operator issues an authorization naming the package, and the scorer's frame shows the items in the chapter page.
4. The scorer seals a `check_result` to the per-check public key, signs it, shows the score to the student at once, and returns it to the operator, which stores it as a `check` record.
5. The connector, which knows the check IDs of the chapters placed in each course from the operator's catalog, tries each one's per-check key; only the right one opens the record.

Requirements:

- Item types limited to multiple choice, numeric and short fixed responses, so answers do not invite identifying text.
- No plaintext answers or scores in databases, logs, caches or analytics, at the scorer or anywhere else. Audits confirm this.
- Item-level results are included in the encrypted record so the university can handle inspection requests and grade appeals.

## Practice

A book may include practice problems that the student's own browser marks. Practice is for learning: it never counts toward a grade, so it needs no vendor, scorer or authorization.

- **In the bundle.** A practice set is an ordinary bundle file, listed in `files` with `media_type` `application/json`: `{ format: "pac-practice/1", items }`. Its items follow the item API's kinds and content rules (Item API), and each also carries its `answer` (the choice index or indexes, the number, or the accepted text), `tolerance` for a numeric item if needed, and optionally an `explanation` in the same Markdown subset. The publisher signs it with the rest of the bundle, so the client checks its hash like any other file.
- **In the chapter.** An element with a `data-practice` attribute, the set's path relative to the chapter file, marks where the set appears: `<div data-practice="practice/ch3-1.json"></div>`. The client splits the chapter there, as for an assessment in a reading, and draws the items itself in the reading's type and layout. It ignores a `data-practice` that does not name a practice file in the manifest.
- **Marked in the browser.** The client compares each answer with the set's own and shows the result and any explanation at once. Anyone who reads the bundle can read the answers, which is why practice never counts.
- **Nothing leaves the browser.** Practice answers and marks are not events. The client sends them to no operator, vendor, scorer, publisher or connector, and its requests for practice files carry no code or lookup ID. A student with a hub may keep them there, encrypted and labelled as practice, and get feedback on them with their own AI allowance (Student hubs).
- **Not scoring.** Because practice leaves no record outside the student's own browser and hub and never reaches a grade, marking it is not scoring under P8, whoever wrote it.

## Assessment vendor integration

Vendors integrate once through the shared registries, receive no identity or lookup ID, and return signed results that the operator stores but cannot read. A vendor either scores its own assessments or gives a scoring package to a scorer, which then plays the vendor's part in the flow below (Scorers).

### Assessment flow

1. The student, in course mode, selects an assessment (e.g. "Quiz 3, Vendor V").
2. The client derives a per-assessment keypair from the code with info `pac/assess/v1/<vendor-id>/<assessment-id>`.
3. The operator issues to the vendor a signed authorization ("paid seat, assessment Q3", with no lookup ID and no seat-token data), a one-time return handle, and the per-assessment public key. The authorization is signed with the operator's key from the operator registry.
4. The student takes the assessment through one of the transports below.
5. The vendor scores it, encrypts `{ v: 1, type: "assessment_result", vendor_id, assessment_id, score, max_score, item_results, date }` to the per-assessment public key, signs the ciphertext with its vendor key, and sends it to the operator with the return handle.
6. The operator maps the return handle to the lookup ID, attaches the ciphertext to the profile, and retires the handle. It cannot read or alter the result without breaking the signature.
7. The university connector retrieves the profile, derives the per-assessment private key, decrypts, and verifies the vendor signature.

### Authorization and return handle

- **Requesting.** The client sends `POST /authorizations { lookup_id, vendor_id, assessment_id, assess_pub, signature }`, the signature made with the profile signing key over canonical `{ action: "authorize", lookup_id, vendor_id, assessment_id, assess_pub }`. The reply is `{ authorization, frame_url, exp }`.
- **Format.** The authorization is a compact JWS signed with EdDSA (Ed25519) by the operator's registered authorization key, with header `{ alg: "EdDSA", kid, typ: "pac-authz+jwt" }`, `kid` naming that key.
- **Claims.** `iss` (operator ID), `aud` (vendor ID), `assessment_id`, `assess_pub` (the per-assessment X25519 public key, base64url), `handle`, `jti`, `iat` and `exp`, and `package` (the package ID, lowercase hex) when a scorer scores the assessment. The lifetime is at most 4 hours. It carries no lookup ID, seat token, course or university data, and it names the package, not the scorer.
- **Return handle.** 16 random bytes, base64url, single use, expiring with the authorization.
- **Returning a result.** The vendor sends `POST /results` to the operator's API with `{ handle, assessment_id, ciphertext, signature, vendor_key_id }`. The signature is Ed25519 over the ciphertext bytes, made with the vendor's registered result-signing key. A scorer sends `scorer_key_id` instead of `vendor_key_id`, and the operator accepts it only if that scorer is registered and the package in the handle's authorization is registered for the assessment with that scorer allowed.
- **Vendor checks.** Vendors reject an authorization whose `kid` is not a current operator key in the registry, whose `aud` is not the vendor, or that has expired or been used before.
- **When an authorization is used.** Fetching items does not use it up; submitting answers does. If the vendor cannot return the result to the operator, it releases the authorization so the student can try again.
- **Attempts.** In protocol v1 a student may ask for a new authorization for the same assessment at any time, so attempts are unlimited and connectors grade the best result (University connector, Grades). Attempt limits are planned for a later version: a limit set at placement, signed by the connector, and enforced by the operator per lookup ID.

### Transport options

| Option | Vendor sees | Operator sees | Status |
| --- | --- | --- | --- |
| A. Vendor iframe from the vendor's own domain | Network address, answers | Neither | Required baseline |
| B. Reverse proxy through the operator | Answers | Network address and answers in transit | Not recommended; vendor scripts must never run on the operator's course-mode origin |
| C. Oblivious HTTP relay (RFC 9458); client renders items from the vendor API | Answers | Network address only | Preferred for vendors that build to the item API |

**Option A framing.** The client loads `<origin>/pac/v1/frame`, where `origin` is the vendor's registered origin. Vendor frames use `sandbox="allow-scripts allow-forms"` and never `allow-same-origin`, so the vendor runs in an opaque origin with no cookies or storage. The browser itself enforces the no-persistent-cookie obligation.

**Passing the authorization.** The authorization never goes in the frame URL. Because the frame's origin is opaque, no named target origin can match it, so:

1. The frame posts `{ type: "pac-frame-ready" }` to its parent, addressed only to course-mode origins listed in the operator registry.
2. The client accepts that message only from the frame it created (checked by `event.source`), then posts `{ type: "pac-authorization", authorization }` to that frame with target `*`.
3. The frame accepts the authorization only from a course-mode origin listed in the registry, and its `frame-ancestors` lists the same origins.

**Item endpoints.** Option A frames use the same two endpoints as the item API (option C), `POST /pac/v1/items` and `POST /pac/v1/answers` on the vendor's own origin, called from the frame with `Origin: null`.

### Item API (option C)

- **Transport.** Two endpoints on the vendor, reached only through the operator's Oblivious HTTP relay (RFC 9458). The vendor's registry entry lists its item API URL (its OHTTP gateway) and OHTTP key configuration URL. The suite is DHKEM(X25519, HKDF-SHA256) with HKDF-SHA256 and AES-128-GCM, and each encapsulated request is a known-length binary HTTP message (RFC 9292): a `POST` with a JSON body to `/pac/v1/items` or `/pac/v1/answers` on the item API URL's origin. The gateway serves those two paths and nothing else, and passes nothing of the relay's request on to them.
- **Keys.** The key configuration URL returns `{ config: { format: "pac-ohttp-keys/1", vendor_id, keys, expires }, key_id, signature }`: `keys` is the `application/ohttp-keys` content, base64url; `expires` is a date at most 30 days ahead; and `signature` is Ed25519 over canonical `config` by the vendor key `key_id`. The client fetches it through the relay and uses it only if `key_id` is a vendor key the registry lists as valid today for that `vendor_id`, the signature verifies and `expires` has not passed. Otherwise the operator, which knows which profile asked for the authorization, could hand out a key of its own and read that profile's answers.
- **Relay.** On the operator's API: `GET /relay/<vendor-id>/keys` returns the vendor's signed key configuration, and `POST /relay/<vendor-id>` (`message/ohttp-req`) forwards an encapsulated request to the item API URL the registry lists for that vendor and returns the `message/ohttp-res` reply. The relay forwards to no other address, passes on only the content type and body (no network address, location, cookies or other headers), keeps nothing it relays, and refuses bodies over a published size limit. Nothing the vendor receives may depend on where the student is, and this includes data the operator's hosting platform attaches to a request outside its headers, such as a city, postal code or coordinates. An operator checks this from the receiving side, on each platform it relays from.
- **Which transport.** A client uses option C for an assessment the vendor scores itself when the vendor's registry entry lists an item API, and option A otherwise. A scorer is reached through its frame.
- **Items.** `POST /pac/v1/items` with `{ authorization }` returns `{ items: [...] }`. Each item has `id`, `kind` (`choice`, `multi_choice`, `numeric` or `short`), `prompt`, and either `choices` (for choice kinds) or `max_length` (for `short`, at most 40 characters).
- **Answers.** `POST /pac/v1/answers` with `{ authorization, answers: [{ id, value }] }` returns `{ status: "received" }`. Scores never come back on this path; they arrive only as a sealed result in the feed.
- **Content.** Prompts and choices are plain text or a published Markdown subset with no links, scripts or remote images. Images are inline data URLs up to a published size limit, so rendering an item never contacts another host.
- **Audio.** An item may carry `audio`, a recording of its prompt, and a choice item may carry `choice_audio`, an array the length of `choices` with a recording or `null` for each. A recording is `{ media_type, data }`, with `media_type` `audio/mpeg` or `audio/mp4` and the clip inline as base64, up to a published size limit, so playing it contacts no other host. The client plays recordings as it plays narration (Narration): from memory, outside any frame, only when the student asks, and without recording that they were played. Audio is optional, and a client never reads an item aloud with the browser's own speech engine, which may send the text to an outside service.

### Assessments in a reading

An instructor may place graded assessments from one or more vendors at points inside a chapter, so the student meets them while reading instead of as separate items. Course mode, not the publisher, joins the two: it takes the chapter from the publisher's files and each assessment from its vendor or scorer, and shows them as one reading, in the book's own look where the vendor allows.

- **Kept apart.** The publisher is never told that a chapter has assessments, which ones, or whether a student opened one. The client fetches the whole chapter when it opens, so opening an assessment sends the content host no request. Vendors are not told which book or chapter their assessment appears in, beyond what the assessment itself makes plain.
- **Marked as the vendor's.** Each assessment shows its vendor's name and is visibly separate from the book's text, which stays exactly as signed.
- **Approved or not.** An assessment with a valid approval for the book and edition shows "Approved by the author and <publisher>" (Assessment approvals). Others are shown without one.
- **Placing.** A reading placement for one chapter may carry embedded assessments (`pac_embeds`, Placement parameters). Each names a vendor, an assessment, a point in the chapter, and how it is graded. Like any placement, it holds no code, student data or operator address.
- **Points.** A point is the `id` of an element that is a child of the chapter's `body` in the signed bundle, and the assessment appears after that element or, when the element is a heading, after the section it starts: before the next heading of the same or a higher level among the body's children. `end` means after the chapter's last element. The operator's catalog lists the points each chapter offers as `{ id, label }`, the label taken from the element's text (such as a section heading), so the Deep Linking picker can offer "after 3.2 Pond edges". Publishers should give headings and sections IDs that stay the same from edition to edition.
- **Showing.** The client splits the chapter after each point used and shows the parts in consecutive frames under the same rules (Chapter display), with each assessment between them. Narration plays across the parts in order. A point the edition shown does not have puts its assessment at the end of the chapter.
- **One look.** For a vendor with an item API (option C), the client draws the items itself, in the reading's type and layout, with no vendor code on the page. A vendor or scorer that uses option A appears as its frame in the same place, sized to its content: once it has the authorization, the frame may post `{ type: "pac-frame-height", height }` (in CSS pixels) to its parent whenever its height changes, and the client keeps the frame within limits it chooses.
- **Starting.** An embedded assessment appears closed, showing its name and vendor. The client requests the authorization only when the student opens it, so reading past it asks the operator for nothing. From there the assessment flow is unchanged: the same per-assessment key, authorization, transport and sealed result, and unlimited attempts.
- **Grading.** Each embedded assessment either counts toward the reading's grade or has its own gradebook column (University connector, Grades).
- **Editions.** At the edition prompt, the connector checks each embedded assessment's point against the new edition in the catalog and lists any it cannot find, so the instructor can move them. Until then, those assessments show at the end of the chapter.
- **The chapter's own check**, if it has one, stays at the end of the chapter (Comprehension checks).

### Assessment approvals

A publisher may approve an assessment for use with one of its books. An approval says that the book's author and its publisher both reviewed the assessment and think it suits the book. It is optional: an assessment without one may still be placed anywhere.

- **One exact package.** An approval covers one scoring package, by package ID, for one book and the editions it names. A changed package has a new ID and needs a new approval, and so does a new edition. An assessment its vendor scores itself cannot be approved, because its questions could change afterwards.
- **In the registry.** An approval is an `assessment_approval` entry, signed by the publisher and countersigned by the steward, who checks only that the entry is well formed and the key is the publisher's. A publisher approves packages for its own books only.
- **Checked, not claimed.** The client shows an approval only when it finds a valid entry in the registry whose publisher signed the book being shown and whose package is the one in the authorization. Connectors check the same way in the Deep Linking picker and list approved assessments first. No operator or vendor may claim or imply an approval the registry does not show.
- **Withdrawing.** The publisher may withdraw an approval at any time (Registry log format). The assessment keeps working; only the mark goes away.
- **Fair review.** The publisher publishes its criteria, uses the same process for every vendor, charges any fee for the review and not for the outcome, and lets no one with a stake in the vendor decide. It keeps the author's consent on file. Reviewers see answer keys under the same confidentiality terms as a scorer.
- **Not certification.** An approval is a publisher's view of one assessment. It is separate from the steward's certification of operators, connectors and scorers, and has no effect on scoring or privacy.

### Registries

- Each vendor publishes an Ed25519 result-signing key once, in the shared vendor key registry. The steward runs this registry, not any operator.
- The steward publishes the registry as an append-only, publicly auditable log so keys cannot be swapped silently. Operators and universities may run mirrors.
- University connectors pin or monitor the log and reject results signed by unknown or revoked keys.
- The same log holds an operator registry. Each entry lists a certified operator's authorization-signing key, course-mode origin and feed endpoint. Vendors accept authorizations only from operators listed there, so a vendor integrates once and works with every certified operator.
- When certification lapses or is withdrawn, the steward records a revocation in the log.
- **Changing a registered key's details.** A logged entry is never changed. A party that changes a detail (such as a vendor moving to a new origin) registers a new key with the new details, and the steward revokes the old key from that day; results the old key signed before then stay valid. Verifiers that meet a record signed by a key they do not know fetch the registry again before rejecting it.

### Registry log format

- **Log.** The registry is a C2SP `tlog-tiles` log. Leaves are the canonical JSON of `{ entry, subject_sig, steward_sig }`. Checkpoints are C2SP signed notes signed by the steward, whose key name is the log's origin line.
- **Witnesses.** Independent witnesses cosign checkpoints in the C2SP `tlog-cosignature` format (`cosignature/v1`). A witness cosigns a checkpoint only after checking that it extends the last one it cosigned. Witnesses SHOULD accept checkpoints through the C2SP `tlog-witness` protocol (`add-checkpoint`, with a consistency proof from the last checkpoint the witness cosigned), and the steward submits each new checkpoint to every listed witness before publishing it. The steward publishes the list of witnesses. Verifiers require cosignatures from 2 listed witnesses once at least 3 independent witnesses are listed, and from 1 until then; a verifier that cannot get enough keeps using the last checkpoint it accepted. Protocol v1 is not final until at least 2 witnesses independent of the steward are listed.
- **Entries.** Each entry is canonical JSON `{ entry, subject_sig, steward_sig }`. The `entry` has `type`, `id`, `public_key`, `key_id` and `valid_from`, plus fields for its type:
  - `vendor_key`: `vendor_id`, `name`, `origin` (option A frames load `<origin>/pac/v1/frame`), and optionally `item_api_url` and `ohttp_config_url`.
  - `operator`: `operator_id`, `name`, `course_mode_origin`, `feed_endpoint`, `client_manifest_url`, optionally `catalog_url`, and in phase 2 `token_issuer_key`.
  - `publisher_key`: `publisher_id`, `name`, and optionally `content_origin`, the HTTPS origin of the publisher's content host. Clients load that publisher's files from no other publisher address.
  - `license_key` (phase 2): `publisher_id`, `license_public_key` (the publisher's RSA key for blind-signing enrollment licenses), `license_key_id` (its SHA-256, in hex) and `valid_until`. Its `public_key` and `key_id` are the publisher's registered key, which makes `subject_sig`. A revocation names its `license_key_id`.
  - `scorer`: `scorer_id`, `name`, `origin` (scorer frames load `<origin>/pac/v1/frame`) and `kind` (`central`, `enclave` or `university`); `public_key` is its result-signing key. An enclave scorer adds `measurement`, the hash of its attested build.
  - `scoring_package`: `vendor_id`, `assessment_id`, `package` (the package ID), `scorers` (the scorer IDs allowed to run it) and `services` (outside services it uses; empty in protocol v1). Its `public_key` and `key_id` are the vendor's registered key, which makes `subject_sig`; its `id` is `scoring_package:<vendor-id>:<first 16 characters of the package ID>`. It is valid while that vendor key is valid.
  - `assessment_approval`: `publisher_id`, `book_id`, `editions`, `vendor_id`, `assessment_id`, `package` and `approved_by`, which is exactly `["author", "publisher"]`. Its `public_key` and `key_id` are the publisher's registered key, which makes `subject_sig`; its `id` is `assessment_approval:<publisher-id>:<book-id>:<first 16 characters of the package ID>:<valid_from>`. It is valid while that publisher key and the scoring package are.
  - `vendor_key` entries may add `operator_id`, naming the operator that runs the vendor. Results for such a vendor count only if a scorer signed them (P8).
  - `revocation`: `revoked_key_id`, `revoked_from` and `reason`. To withdraw one scoring package, `revoked_key_id` is its package ID; to withdraw one approval, it is the approval's `id`. A revocation is the steward's statement: its `public_key` and `key_id` are the steward's, both signatures are made with the steward's key, and verifiers check only `steward_sig`.
- **Signatures.** `subject_sig` is made with the key being registered, proving its holder controls it. `steward_sig` is made with the steward's registry key. Both are Ed25519 over the canonical bytes of `entry`.
- **Verification.** Verifiers keep the last checkpoint they accepted and accept a newer one only if it extends it: either by a consistency proof, or, since the registry is small, by downloading every entry bundle and recomputing the root. A key is valid for a record when the record's date falls on or after the key's `valid_from` and before any `revoked_from`.
- **Mirrors and the list form.** The operator mirrors the log at `GET /registry/log/…`. The steward may also sign the same entries as one list, `{ list: { format: "pac-registry-list/1", issued, entries }, key_id, signature }`, served at `GET /registry/vendors`; verifiers refuse a list whose `issued` date is older than the last they accepted.

### Vendor obligations

Each operator flows these obligations down to its vendors by contract:

- No accounts, persistent cookies, fingerprinting or cross-session linking.
- No attempt to re-identify students; no sharing of per-session data with content publishers or anyone else.
- Item types that do not invite identifying text; no identity-based proctoring.
- Delete assessment data on a published schedule after results are returned.
- Accessibility conformance (WCAG) for all delivered content.

### Vendor payment

Operators pay vendors from aggregate counts of authorizations issued per period. An operator keeps only monthly counts per vendor, nothing per authorization once it has expired. Vendors never see or verify university seat tokens.

## Scorers

A scorer runs scoring packages for vendors and operators, so the party that wrote an assessment need not be the party that scores it. It is required where the operator wrote the work (P8), and any vendor may use one instead of running its own scoring servers.

### Scoring packages

A scoring package is what a vendor (or an operator, for its comprehension checks) gives a scorer. It holds five files:

- `manifest.json`: canonical JSON `{ format: "pac-scoring-package/1", vendor_id, assessment_id, version, title, kind, abi, items_sha256, data_sha256, module_sha256, services, limits }`. `kind` is `assessment` or `check`; a check adds `book`, `edition` and `chapter`. `abi` is `pac-score/1`. `services` is empty in protocol v1. `limits` is `{ memory_mib, time_ms }`, at most 64 and 2000.
- `manifest.sig`: `{ key_id, signature }`, Ed25519 over the canonical bytes of the manifest, made with a key registered for `vendor_id` and valid on the day it is checked.
- `items.json`: `{ items }`, the items as the item API returns them (same kinds and content rules).
- `data.bin`: the answer key and any other scoring data, in a form the module reads. It is the vendor's secret.
- `module.wasm`: the scoring module, WebAssembly.

The **package ID** is the lowercase hex SHA-256 of the manifest's canonical bytes. Because the manifest holds the hashes of the other files, it names the whole package, in the authorization, in the sealed result and in the registry.

**Module interface (`pac-score/1`).** The module has no imports in protocol v1, so it cannot reach the network, a clock or any other state. It exports `memory`, `alloc(len: i32) -> i32` and `score(input: i32, input_len: i32, data: i32, data_len: i32) -> i64`. The runner instantiates a fresh module for each scoring, writes the canonical JSON `{ answers, items }` and the bytes of `data.bin` into memory obtained from `alloc`, and calls `score`. The result is a pointer in the high 32 bits and a length in the low 32 bits, naming UTF-8 JSON `{ score, max_score, item_results: [{ id, correct }] }`. The runner rejects a result unless `0 <= score <= max_score` and every `item_results` ID is an item ID, and stops a module that goes over its limits. Given the same answers, a package always gives the same result.

**Checks before use.** A scorer accepts a package only if the signature verifies, every file matches its hash, the module has no imports and has the exports above, the items follow the item rules, and the registry has a `scoring_package` entry for that package ID that lists the scorer.

**What the scorer receives.** The compiled module, not its source, and the scoring data, which for most assessments is the real secret: hashed answers would not protect it, because answers with few choices are easy to guess from their hashes. Scorer terms forbid extracting, copying or reusing packages and keep them only while licensed; audits check this. An enclave scorer also keeps them from its own operator.

### Scoring flow

The flow is the assessment flow, with the scorer in the vendor's place:

1. The operator learns from the registry that a scorer scores the assessment (a `scoring_package` entry for its vendor and assessment ID) and puts the package ID in the authorization. The `frame_url` it returns is the frame of a central scorer that the entry allows.
2. The client frames `<scorer origin>/pac/v1/frame` with the option A rules (sandbox, `pac-frame-ready`, the authorization passed by `postMessage`).
3. The scorer accepts the authorization as a vendor does (a current operator key, not expired, not used before), and also requires that `aud` and `assessment_id` match a package it holds whose ID is the `package` claim.
4. It shows the package's items, takes the answers on `POST /pac/v1/answers`, and runs the module.
5. It seals the `assessment_result` (or `check_result`) with `package` and `answers` to `assess_pub`, signs the ciphertext with its registered key, and returns it to the operator with `scorer_key_id`. If returning fails, it releases the authorization so the student can try again.
6. It shows the score to the student in the frame at once. The score goes to the frame only, never through the operator.

### Scorer kinds

- **Central.** One scorer serves the students of many universities, for the vendors that choose it. It must be a separate organization from every operator whose students it scores (P8).
- **Enclave.** A central scorer running inside a hardware-protected enclave, so that the company running the machine cannot read packages, answers or scores. The steward registers the enclave's key with the measurement of the published, reproducible build it attests to.
- **University-hosted.** A university runs a scorer for its own students, so no party outside it sees answers or scores (below).

### Scorer obligations

- The vendor obligations (Assessment vendor integration) apply to scorers.
- No plaintext answers or scores in databases, logs, caches or analytics; they exist only while a result is being scored and sealed.
- Network addresses follow the operator logging rules.
- Packages are used only to score the assessments they were registered for, kept only while licensed, and never extracted, copied or shared.
- **Usage and statistics.** A scorer reports to each vendor only usage counts per package and month, and, if the vendor asks, item statistics aggregated over at least 20 results for that package. Nothing per student or per result. Statistics cover one calendar month and are given only after the month has ended, so comparing two reports cannot isolate one result. They may give, per item, how often it was answered, answered correctly, and how often each choice was picked, and the number of results with each score; never text or numeric answers. The vendor asks with a request signed by its registered vendor key (`pac-statistics-request/1`: the scorer ID, vendor ID, package and the time), which the scorer accepts only within five minutes of that time and only for the package's own vendor; the scorer signs its answer with its scorer key.
- **Certification.** The steward certifies scorers, with an independent audit every year against these obligations and P8.

### University-hosted scorers

A university may run a scorer for its own students, so no party outside the university sees their answers or scores. Its `scorer` entry has `kind` `university`.

- **Choosing it without telling the operator.** The connector names its university's scorer in the launch fragment, `s=<scorer-id>`, and the client keeps it with the course on that device. When the registry's `scoring_package` entry for the package named in the authorization lists that scorer, the client frames `<its origin>/pac/v1/frame` instead of the `frame_url` the operator returned, and otherwise the operator's. The operator issues the authorization as usual and never learns which scorer was used. The course-mode client's content security policy must allow frames from the scorer's origin.
- **Return.** The scorer returns the sealed result to its own university's connector, never to the operator: `POST <connector>/pac/v1/scorer-results` with `{ vendor_id, assessment_id, ciphertext, signature, scorer_key_id }`. It does not use the return handle. If returning fails, it releases the authorization so the student can try again.
- **Acceptance.** The connector accepts such a result only from the scorer it is configured with, registered with kind `university` and valid on the result's date. It checks the signature and the package's registration as for results in the feed, and finds the student by trying the per-assessment keys of the enrollments in courses where that assessment, or the book of that check, is placed. A result it has already stored is ignored.
- **What the student sees.** Results from a university scorer are not in the operator's feed, so a student on another device sees them only where the university shows them. The frame still shows the score at once.
- **Licence.** Listing a university scorer in a `scoring_package` entry is the vendor's licence for that university to hold the package. A vendor that does not list it leaves the university's students with the central scorers the entry lists.

### Re-run check

A sealed scorer result carries the student's answers, so a connector that holds the package can run it again with the shared runner (`pac-score/1`) and compare it with the result: the score, the maximum and each item's result must be equal. A connector may re-run every result, a sample, or none. When a re-run differs, the connector keeps the result, marks it, leaves it out of grades and reports it to the university for review. A connector holds a package only under the vendor's licence, on the same terms as a scorer; a vendor may instead allow re-runs only by an auditor bound by confidentiality, or none.

### Planned for later versions

- **Outside services.** Host functions (starting with AI model calls) that a scorer offers to packages that declare them, calling only steward-approved providers that keep no data, never an address a vendor or operator controls, with every request and response recorded in the sealed result. A `long` item kind for written answers, allowed only with such services and only where the university permits it.

## Results feed and retrieval

Each operator publishes all profile data as ciphertext through an open API, and universities retrieve it in bulk or by prefix so their queries reveal nothing.

### Open API

| Endpoint | Returns |
| --- | --- |
| `GET /feed/snapshots/{date}` | Daily snapshot of all records: `lookup_id`, ciphertexts, signatures, vendor key IDs |
| `GET /feed/prefix/{hex-prefix}?since={date}` | All records whose lookup ID starts with the prefix (minimum 3 hex characters) |
| `GET /registry/vendors` | The operator's mirror of the steward's registry log |

- No authentication is required; the API serves only ciphertext under unguessable lookup IDs.
- There is no endpoint that returns a single lookup ID's record.
- Prefix length is fixed by the specification so each response covers many profiles.

### Feed formats

- **Record.** One JSON object per record with `lookup_id`, `seq` (a per-profile sequence number), `kind` (`profile`, `event`, `check` or `assessment`), `date` (the day received), `ciphertext` and `signature`. Assessment and check records add `vendor_id` and the key that signed them: `vendor_key_id` for a vendor, `scorer_key_id` for a scorer. A `profile` record carries `sign_pub` and `enc_pub` instead of a ciphertext.
- **Snapshot.** `GET /feed/snapshots/{date}` returns `{ index, key_id, signature }`, where `index` is canonical JSON `{ format: "pac-snapshot/1", operator_id, date, parts: [{ url, records, sha256 }] }` and the signature is made with the operator's authorization key. Each part is gzip-compressed JSON Lines, sorted by lookup ID, with at most 100,000 records.
- **Prefix query.** In protocol v1 the prefix is exactly 3 lowercase hex characters (4,096 buckets). Other lengths are rejected. The request is `GET /feed/prefix/{p}?since=YYYY-MM-DD&cursor=…`. Responses are JSON Lines with `Content-Encoding: gzip`; when more records remain, the opaque cursor for the next page is in the `pac-next` response header.
- **Retention.** Each snapshot stays available until every profile it contains has expired.

### Retrieval

1. On a schedule (e.g. nightly), the connector downloads the snapshot or the prefixes covering its lookup IDs.
2. It keeps only records whose lookup IDs it issued and discards the rest.
3. It derives private keys from each code, decrypts events and results, and verifies vendor and scorer signatures. An assessment record names the vendor but not the assessment, so the connector tries the per-assessment key of each of that vendor's assessments placed in the student's course; only the right one opens it. Check records are opened the same way with the per-check keys of the chapters placed in the course. A result signed by a scorer counts only if the scorer's key was valid on the record's date and the result's `package` is registered for that assessment with that scorer allowed; a result signed by a vendor whose registry entry has `operator_id` does not count.
4. It attaches the data to the student. From this point it is an education record held by the university.
5. It ignores events under any lookup ID whose code it has rotated, from the rotation date.
6. A record that fails verification is logged and fetched again on the next run: the connector does not move its `since` date past it.

## Seats and blind tokens

Universities prepay per seat. Operators never bill by usage, because usage billing would link profiles to institutions. Prices are set by whoever sells the seats: the operator, or a publisher that sells access itself (Access sold by the publisher).

### Phase 1: ungated course mode

- Course mode is open to any self-generated code; no seat token is required.
- Seat prices include an average share of course-mode costs.
- Abuse is limited by rate limits, per-profile storage caps and expiry of inactive profiles.

### Phase 2: gated course mode

1. University X buys N seats from an operator.
2. The university's token service creates N random tokens, blinds them, and sends them to the operator.
3. The operator signs the blinded tokens (RSA Blind Signatures, RFC 9474; Privacy Pass, RFCs 9576–9578) and records "University X: N issued."
4. The university unblinds the signatures and gives each student one token in the launch link.
5. At profile registration the operator verifies the signature and marks the token spent. It learns that a paid token was used, not which university bought it.

Requirements:

- Each operator uses one issuing key for all its customers, rotated per term or year, never per customer.
- Tokens are pure random values with no embedded metadata.
- Seat tokens are used only for course-mode registration; vendors receive operator authorizations instead.

### Enrollment licenses (phase 2)

A publisher that charges per student can require an enrollment license: a blind-signed token that the publisher signs and the university's connector checks. The operator cannot make one, so it cannot enroll students the publisher was not paid for, and no one learns anything about a student. A publisher requires licenses by registering a `license_key`.

1. When a university buys seats, its token service creates a random license token for each expected enrollment and blinds it under the publisher's license key (RFC 9474). License tokens are separate from seat tokens.
2. It sends the blinded tokens to the operator with the seat purchase. The operator passes them to the publisher without naming the university.
3. The publisher signs them and charges the operator for the number signed.
4. The operator returns the signatures. The token service unblinds them and verifies each one against the publisher's `license_key` in the registry, never against a key the operator supplies.
5. Before the first launch of a new enrollment, the connector assigns it one unused license from each license-requiring publisher whose books are placed in the course. Without one, it does not launch that enrollment and tells the university's administrator why.

Requirements:

- **One license, one enrollment.** A license covers one student in one course for one term, however many of that publisher's books the course uses. The connector never assigns a license twice. A replaced code keeps the enrollment's license; a new enrollment, including a retake, needs a new one.
- **Licenses stay in the university.** An unblinded license is never sent to the operator, the publisher, a vendor or the student's browser. The publisher and operator only ever see blinded tokens, which cannot be matched to it.
- **The publisher is read from the signed manifest.** The connector takes `publisher_id` from the book's signed release manifest, whose signature it checks, never from the operator's catalog alone. Otherwise an operator could hide that a book needs a license.
- **One key for everyone.** A publisher uses one license key at a time for all operators, never one per operator or university, and replaces it each term or year.
- **Batches hide the buyer.** Operators combine purchases before passing them on, at most once a day, and never tell the publisher which universities or how many purchases a batch holds.
- **Running enrollments are never cut off.** An enrollment that has its license keeps working through the term, whatever happens later between operator and publisher.
- **Topping up.** License fees are not refundable, because checking a refund would show the publisher unused licenses university by university. Universities buy for the enrollment they are sure of and top up as students arrive. The connector warns when few licenses are left.

### Access sold by the publisher

A publisher may sell its enrollment licenses itself, to universities and to students, instead of charging the operator for them. A license sold this way is called an access pass. It is the same blind-signed token, checked the same way.

- **Not a course code.** A pass proves payment. It is made by the university's connector and signed by the publisher. A course code opens a student's record, and only the university ever issues one. No seller makes, asks for, stores or sees a course code.
- **Pays for coursework, not the book.** A pass covers assessments and course tools. Where a publisher offers a book free, the sales page says so.
- **Universities.** The connector blinds a batch of passes and sends them to the publisher's signing endpoint; the publisher invoices the university for the number it signed. The publisher knows which universities bought how many, and cannot recognize a pass or a student.
- **Students.** When an enrollment has no pass, the connector offers the student a "Buy access" page. The connector opens it with the blinded pass and nothing else: no name, course, university, course code or referrer. After payment the signed pass returns to the connector, which unblinds it, checks it and assigns it. Neither the finished pass nor its number is shown to the seller, the operator or a vendor.
- **Separate payment company.** A publisher never takes a student's payment itself, because a payment account shows its owner who paid. A payment company takes the payment on its own account and sends the publisher only totals. It shares no staff, systems or logs with the publisher or any operator, gives no one buyer details except as the law requires, and handles receipts, refunds, disputes and sales tax. It learns that a person bought access, and nothing about their course.
- **What a purchase can prove.** Anyone can make a purchase and see what the page asks for and sends. A purchase cannot show what the publisher sees in its own account, so the yearly audit covers the payment company's and the publisher's payment accounts too.
- **Paying for coursework.** The publisher pays operators and vendors from totals, never per student.
- **Schools can always pay.** A university may buy passes for any or all of its students, so no student has to give a payment company their name.

Student sales wait for blind signing (phase 2). In phase 1, a publisher may sell to universities by invoice only.

### Refunds and reporting

- Unused seats are refunded when the university presents the unused tokens for cancellation. Enrollment license fees are not part of the refund.
- Public reporting is aggregate only, e.g. total profiles registered per term across all customers.

## University integration requirements

The university side issues codes, shows launch links, retrieves and decrypts the feed, and is the only place codes are linked to students. In most deployments, all of this is done by the university connector. The requirements after the connector subsection apply however the university side is built.

### University connector

The university connector is open-source software that the university deploys and operates on its own infrastructure. It connects to the LMS using standard LTI 1.3. It is the only component that holds both student identity and codes, and it works with any certified operator. Operators and assessment vendors never register as LTI tools, so no LMS provider needs to change anything and no outside party receives an LTI launch.

**Trust boundary.**

| Connection | Parties | Personal data |
| --- | --- | --- |
| LMS → connector (LTI 1.3) | Both operated by the university | Yes, but it stays within the university |
| Connector → operator's course-mode origin | Browser redirect with the code in the URL fragment | None. The code is random, and the fragment is never sent to a server |
| Connector ← results feed | Bulk download of public ciphertext | None. The connector sends nothing out except requests for public data and, in phase 2, blinded tokens |
| Student ↔ vendor or scorer | The operator's transport options | None. Only the anonymous authorization and the student's answers |
| University scorer → connector | Sealed results, inside the university | None beyond what the university holds anyway |

Because the connector runs under the university's control, it acts for the institution. FERPA sees the code-to-student mapping as held by the school. The university reviews the connector's code instead of negotiating a data agreement with a vendor.

**Functions.**

- **Launch.** It receives LTI 1.3 resource-link launches. It issues or looks up the student's code for that course and term. It then opens the configured operator's course-mode origin in a new tab, with the code (and seat token, in phase 2) in the URL fragment, showing the code words first.
- **Content placement.** It supports LTI Deep Linking. Instructors use it to place readings (book, pinned edition, chapter) and assessments (vendor ID, assessment ID) in their course. A placement holds no code, student data or operator address, so it stays valid if the university changes operators.
- **Copy-forward.** Placements survive the LMS's own course copy. A copied course gets fresh codes and seats when students first launch it, so a returning student cannot be linked to an earlier attempt.
- **Edition prompt.** The first time an instructor opens a reading placement in a course (a new course, or one copied from an earlier term) and the operator's catalog has a newer edition of that book, the connector lists every reading of that book in the course that would change and asks once whether to move or keep. Editions compare numerically by dot-separated parts (`1.10` is newer than `1.9`). A chapter missing from the new edition stays on its old edition.
- **Retrieval and grades.** It pulls the results feed by snapshot or prefix and decrypts and verifies results, and accepts results from its university's own scorer, if it has one (University-hosted scorers). It may re-run scorer results (Re-run check). It writes scores to the gradebook through LTI Assignment and Grade Services.
- **Grades.** A graded reading placement scores the best comprehension-check result for its chapter as a percentage, or 100 once the chapter is marked complete if it has no check. When a reading has embedded assessments that count toward it, its grade is the average of that score and each one's best result as a percentage, weighted equally; a part not done yet counts as zero once any part is done. An embedded assessment with its own column is graded like an assessment placement, in a line item the connector creates through Assignment and Grade Services on the reading's resource link, with `<vendor-id>/<assessment-id>` as its `resourceId`. A graded assessment placement scores the best result as a percentage. Attempts are unlimited in protocol v1, and the connector says so ("students may retake; the best score counts") when an instructor places a graded item.
- **Seat tokens and licenses.** In phase 2, it runs the blind-token service, and launches a new enrollment only with the enrollment licenses its books require (Enrollment licenses).
- **Student rights.** It supports inspection and amendment requests from decrypted data.

**Operator profile.** The connector is not tied to any operator. It holds one profile for each certified operator, taken from the steward's operator registry. The university picks an operator for the whole institution or for each course. A profile contains:

- The course-mode origin (e.g. `https://privacourse.com`).
- The results feed endpoint.
- The client release manifest and the pinned client hash.
- The operator's authorization-signing key, checked against the operator registry.
- In phase 2, the seat-token issuer key and seat-purchase endpoint.
- A catalog URL listing the books, editions and vendors the operator offers, and for each chapter the points where an assessment may be placed (Assessments in a reading).

Each operator also publishes `operator.json` on its API (`operator_id`, `course_mode_origin`, `feed_endpoint`, `catalog_url`, `client_manifest_url`, `auth_key` with `key_id` and `public_key`, and `profile_expiry_days`). The connector takes the course-mode origin, feed endpoint and key from the registry's operator entry (and the catalog and manifest URLs when the entry has them), refuses an operator the registry does not list, and uses `operator.json` only for the rest.

Adding an operator means adding a profile. No connector code changes.

**Switching operators.**

- **Term boundaries.** A university switches operators only between terms. Codes already issued stay with their original operator until the term ends.
- **Placements carry over.** Placements name only books, editions and assessments, so they carry over unchanged. The connector flags any placement the new operator's catalog does not offer.
- **Feed availability.** The outgoing operator keeps serving its feed until its published profile expiry date, so the university can pull final data. This is a certification requirement.
- **Multiple operators.** A university may use different operators for different courses at the same time.

**Verifiable properties.**

- **No uploads outside the university.** Apart from calls to the university's own LMS (signing keys, access tokens and grade posting), the connector's only outbound traffic is downloading public data: the configured operators' feeds and client manifests, the signed release manifests of the books placed in courses, and the steward's registry. In phase 2 it also sends blinded tokens, which carry no student or course data, to the operator's seat-purchase endpoint or, where the publisher sells access itself, to the publisher's signing endpoint. That is the only time it contacts a publisher. Universities can enforce this with egress rules and confirm it in network logs.
- **Reproducible builds.** Releases are open source with published hashes, so a deployment can be matched to the reviewed source.
- **Client pinning.** The connector can pin a hash of the course-mode client release. It refuses to redirect students to a client version that does not match the published reproducible build. It fetches the client release manifest again at least every 15 minutes, and at once when its cached copy disagrees with the pin.
- **Data minimization.** It requests no LTI scopes beyond launch, Deep Linking and grade services. It does not request roster access (NRPS) or personal fields it does not need.

**Deployment.**

- **Cloudflare.** Deployed from a published release into the university's own Cloudflare account (Worker and D1). No outside service holds access to that account.
- **Container.** A container image for the university's AWS, Azure, Google Cloud or on-premises servers.
- **Hosting stays on the university's side.** The connector runs on infrastructure the university controls, on a hosting provider the university already uses as its own processor, or as a module bundled by its LMS provider (see below). No operator ever hosts the connector for a university. Doing so would make the operator a trusted third party holding the code-to-student mapping.

**LMS compatibility.** The connector relies only on LTI 1.3 Core, Deep Linking and Assignment and Grade Services. Canvas, Moodle, Brightspace, Blackboard, Schoology and Sakai all support these. Registration differs by platform (for example, Canvas developer keys, LTI Dynamic Registration, and Anthology's developer portal for Blackboard). The project maintains a tested setup guide for each LMS.

**LMS-bundled connectors.** An LMS provider may ship a conforming connector as a first-party LTI tool alongside its product. Instructure already ships features such as New Quizzes this way. The university turns the module on, so there is no software to deploy and no new party to approve.

- **No new party.** The provider already acts as a school official under the university's existing contract, so no new party receives student data. Core LMS behavior is unchanged, and the module uses only standard LTI.
- **Verification becomes contractual.** The university cannot set egress rules on the provider's infrastructure, so the no-uploads property is backed by contract and independent audit rather than enforced by the university's network.
- **Analytics separation.** The remaining way to re-identify students would be the LMS provider combining its data with an operator's. A bundled connector must keep codes, lookup IDs and item-level results out of the provider's analytics, data-export and AI-training products. The provider's contract with the university must forbid sharing them with operators or vendors.
- **Optional path.** Bundling needs each LMS provider's agreement. The self-hosted connector remains the baseline, so any university can adopt PAC without a provider's permission. Providers may adopt the open-source reference connector or build their own.

**Connector conformance profile.** Every connector, however it is hosted, must meet this profile to be certified. Universities then approve a conformance claim rather than a specific product.

- **Test vectors.** Passes the specification's test vectors for code generation, key derivation, code words, feed decryption and signature verification.
- **Limited outbound traffic.** Apart from the university's own LMS, outbound traffic is limited to operators' results feeds, client release manifests and book release manifests, in phase 2 their seat-purchase endpoints and publishers' signing endpoints, and the steward's registry. Telemetry and error reports contain no codes, lookup IDs, keys or results.
- **No identity to operators or vendors.** Launch, identity and course data never go to any operator or vendor. The redirect carries the code only in the URL fragment, with `Referrer-Policy: no-referrer`.
- **Minimal LTI scopes.** Requests only launch, Deep Linking and Assignment and Grade Services. Requests no roster access (NRPS) and no optional personal claims.
- **Analytics exclusion.** Codes, lookup IDs, derived keys and item-level results stay out of analytics, data warehouses, export products and AI training. Only final scores written to the gradebook join the LMS's normal data.
- **Records handling.** The code-to-student mapping is stored as an education record, with access logging and deletion on the university's retention schedule. The connector offers retention settings for decrypted results, codes retired by rotation (with their results) and its audit log; the university chooses the values, and nothing is deleted unless it sets them.
- **Required behaviors.** Enforces client hash pinning, code rotation, copy-forward with fresh codes, in phase 2 the enrollment license check, and support for inspection and amendment requests.
- **Operator neutrality.** Supports operator profiles for any certified operator, and never hard-codes or prefers a particular operator.
- **Evidence.** A self-hosted deployment shows a reproducible build matching a certified release. A bundled or hosted connector passes an annual independent audit against this profile.

**Without the connector.** A university that will not deploy software can distribute codes through the registrar or bookstore and import grades from a CSV export that a university-run script decrypts. The privacy properties are the same, but the process is manual.

**Trade-off.** With a self-hosted connector, the university operates software instead of trusting a vendor, and someone must deploy it, apply updates and review each release. An LMS-bundled connector removes that work. In exchange, the no-uploads property becomes a contractual commitment instead of something the university can verify.

### Code issuance

- Generate one code per student per course enrollment with a cryptographically secure generator.
- Store the code-to-student mapping only in the university connector, the LMS or another university-run service, protected as an education record.
- Support rotation: issue a new code, record the rotation date, ignore old-code events after it.

### Placement parameters

Connectors store placements as LTI resource links with these custom parameters, so placements keep working if a university changes to another connector implementation:

- `pac_kind`: `reading` or `assessment`.
- Readings: `pac_book`, `pac_edition`, and optionally `pac_chapter`.
- Embedded assessments, on a reading with `pac_chapter`: optionally `pac_embeds`, a JSON array of `{ vendor, assessment, at, grade }`, where `at` is a point (Assessments in a reading) and `grade` is `reading` (counts toward the reading) or `own` (its own column).
- Assessments: `pac_vendor` and `pac_assessment`.

No other PAC data goes in custom parameters, and never a code, lookup ID or operator address.

### Launch

- Show the launch link with the code (and seat token, in phase 2) in the URL fragment: `c` (code), `t` (seat token), `s` (the university's own scorer, if it has one), and for readings `e` (edition), `ch` (chapter) and, when the placement has embedded assessments, `q` (the `pac_embeds` list without `grade`, as base64url canonical JSON), as in `/book/<book-id>#c=…&e=1.0&ch=3`; assessments open `/assessment/<vendor-id>/<assessment-id>#c=…`. Edition and chapter are not secret, but the fragment keeps them out of operator logs.
- Show the code words beside the link.
- Any LTI launch ends at the university connector, which then sends the browser to the operator with a plain link. Operators are never LTI tools, so no course context or user ID reaches them.
- Never put the student's name or any other LMS data in the link.

### Retrieval

- Pull the feed by snapshot or prefix on a schedule; never query single lookup IDs.
- Decrypt and verify locally; reject results with unknown or revoked vendor keys.
- Pull final data before the published profile expiry date.

### Phase 2 token service

- Generate, blind, submit and unblind seat tokens; store unblinded tokens until distributed.
- Present unused seat tokens for refund at term end.
- Generate, blind, submit, unblind and verify enrollment licenses, and record which enrollment each is assigned to. The standalone token service does the same, so universities without the connector also refuse unlicensed enrollments. Where the publisher sells access itself, send the blinded licenses to it, or open its "Buy access" page for the student.

### Student rights and policy

- Handle inspection and amendment requests (34 CFR 99.10, 99.20) from decrypted data, including item-level results.
- Offer an alternative assignment path where institutional policy requires one.
- Obtain the operator's written no-re-identification commitment before use.

### Reference implementation

The university connector is the open-source reference implementation of every requirement in this section, and it passes the specification's test vectors. The project also publishes a standalone token service and the CSV decryption script for universities that do not deploy the connector.

## Student hubs (optional extension)

A student who runs a UseMyCloud personal hub can link it to course mode. A hub is a Worker and database, with an optional file store. It runs either in the student's own Cloudflare account (a self-run hub) or in UseMyCloud's account as a paid managed hub. Both work the same way, but a managed hub can be linked to course mode only if its host is a separate organization (Who may host a hub). It holds the student's own copies and preferences. It adds no anonymity and takes no part in delivering or grading assessments. Course mode works fully without one. Operators may support this extension but are not required to.

**Relationship to the user-held store specification.** How a site reads and writes a person's store is being defined in a separate, general-purpose open specification that Availabooks starts and later hands to a neutral steward (the User-Held Store Specification, in draft). It stays outside PAC so that PAC stays accountless, a PAC operator need not implement a store, and a store provider need not be PAC-certified. Once it reaches 1.0, this section becomes the PAC profile of it, kept here under PAC's stewardship: the store follows the specification's core with its encryption part required, and PAC adds the rules below (isolated origin, the address never leaving the browser, no pushes, the display rule, and stores staying optional).

> **In short:** Availabooks is drafting a small, open protocol for user-held storage. useMyCloud, Teather and other providers can implement it, and it's designed to map onto the W3C Linked Web Storage standard. Once LWS is mature, the general core moves there, and Availabooks keeps only the education profiles, with the PAC profile kept here in PAC.

### What the hub holds

- The display name, synced across devices.
- Notes, highlights and reading progress.
- Decrypted copies of the student's own results. The client pulls these from the results feed and writes them to the hub, giving the student a portfolio that outlasts the term and the operator itself.
- Practice answers and marks (Practice), and feedback on them generated with the student's own Workers AI allowance, labeled as ungraded.

Course codes are not stored in the hub. Each device still receives the code from the LMS link.

### Connection rules

- **Browser only.** The hub is reached only from the operator's browser code, through the hub's `/connect` consent flow. The grant is bound to the operator's origin and limited to the `data` scope, plus `files` only if the student exports a portfolio.
- **The hub address never leaves the browser.** The hub address and token are kept in local storage. They are never sent to operator servers, vendors or the LMS, and never put in a URL, log or error report. A hub address is a stable identifier that often contains the student's name, so a leak would link a profile to a person.
- **No directory lookups.** The student types their hub name. The operator never uses the usemycloud.org email directory.
- **Isolated origin.** Hub calls run in a separate origin under the operator's control (e.g. `hub.<operator-domain>`), loaded in a hidden frame that exchanges messages with the course-mode client. Only that origin's CSP allows `connect-src https://*.workers.dev`, so the main client keeps its strict CSP and cannot send data to arbitrary endpoints.
- **Client-side encryption.** Everything written to the hub is encrypted in the browser with a hub data key. The client generates this key and wraps it with the student's passkey (WebAuthn PRF extension) or a recovery phrase. The hub, whoever hosts it and Cloudflare hold only ciphertext.

### Who may host a hub

A managed hub's host knows whose hub it is, and can see which sites that student has approved and when they write. If the host were also the operator, or the publisher, one organization could put a student's name beside their courses.

- **Self-run hubs** may always be linked.
- **Managed hubs** may be linked only when the host is a separate organization from both the operator and the publisher of the course's book. This covers every use of a hub in course mode, not only the notes link.
- **The check happens in the browser.** A hub's page tells the hub client whether the hub is managed and, if so, who hosts it. The hub client compares that with the organizations named in its signed release that may not host. If the host is one of them, or the hub doesn't say, the hub client does not link it, and tells the student why. Neither the hub's address nor the result is sent to the operator.
- **It costs the student nothing in the course.** Course mode works fully without a hub, and notes can still be carried in a notes file. The student may go on using the managed hub on sites outside course mode, or move it to their own Cloudflare account and link it then.

*Decided December 31, 2026.*

### Notes link

A student with a hub may let course mode show the notes they made in the publisher's free reader, without saving a file each time. It works in one direction: course mode reads, and the publisher never learns that a course exists. It is optional for operators, for publishers and for students. The notes file does the same job by hand and needs no hub.

**How it works.** A publisher's reader keeps its own area in the student's hub. It may offer one collection there, `pac-notes`, for other sites to read. The student gives the operator's hub origin permission to read that one collection, on a switch of its own. The hub client reads it when a chapter opens and passes the notes to the course-mode client, which shows them beside the course's own.

**What is shared.** The collection holds copies of the notes in the fields of a notes file (Notes file), one value for each chapter, and nothing else: no account, note or note set IDs, times or reading history. Its keys are the book ID and chapter number.

**Rules for the hub**

- **Read only, one collection.** The permission covers reading `pac-notes` in one named site's area. Writing to it, and reading anything else there, is refused. The operator's own area stays closed to the publisher.
- **Off until the student turns it on.** The hub asks separately from the rest of the connection, naming both sites by address. An operator may not make the link a condition of connecting a hub or of anything else. The student can turn it off in the hub, and the next request is refused.
- **The publisher isn't told.** The hub gives the publisher's reader no sign that another site asked to read its notes, was allowed to or did, including in its capabilities, usage figures, errors and connection list. Only the owner's own dashboard shows it.
- **The hub doesn't contact the operator.** It makes no request to any operator address, from its servers or from its pages: not for the site's name or permissions file, and not to check that it is up. Such a request can carry the hub's address. The operator's page tells the hub what it asks for in the browser, by `postMessage`, and the hub checks the message's origin.

**Rules for the publisher**

- **The same for every reader.** A reader that offers `pac-notes` keeps it for every reader who has connected a hub with encryption, whether or not they take a course, so its presence says nothing. It never asks whether a reader takes a course.
- **Open to any site the student allows.** The publisher does not choose, list or learn which operators may read it, and charges no one for it.

**Rules for the operator**

- **Stays in the browser.** Linked notes, the hub address and the fact that a link exists are never sent to the operator, the university, the publisher or a vendor. Using the link is not an event.
- **Known fields only.** The hub client passes on only the fields of a notes file, checked as a file is. It never passes the hub address, the token or a key to the course-mode client.
- **Not kept.** Linked notes are held in memory while the chapter is open and are not saved. If the student edits one, the client saves a course copy with a new ID in the course's own notes, and hides the original in the course. The publisher's copy never changes. Course notes go back only in a notes file the student saves.
- **Never waited for.** If the hub is slow, off or refuses, the chapter opens without linked notes.
- **Shared devices.** On a shared device the link lasts only until the tab closes. "Remove from this device" removes it.
- **Part of the release.** The hub client's files are listed in the signed client manifest, so connectors pin them with the rest. Its server keeps no record of requests for them, because only students with a hub load them.

**Keys.** The offered collection is encrypted under a key of its own, derived from the publisher's site key. The hub's page gives the operator's hub origin that key only, in the browser, when the student allows the link. It opens nothing else in the publisher's area, and the publisher's site key can't be worked out from it. This is the one key the client takes from the hub's page. Everything the client writes still uses the hub data key it makes itself (Connection rules).

**Who may host the hub.** The rule for every linked hub applies (Who may host a hub). It matters most here, because the host would see the publisher's reader and an operator side by side under one student's name. So a managed hub whose host isn't separate also does not offer the link itself. It says so in its settings, and offers the notes file instead.

### Display rule

Personal data from the hub is rendered only by the operator's page code, outside any vendor iframe. With transport option A, it appears around the vendor frame and never inside it. With option C, the client merges vendor items and personal data in one view. Vendor code never runs in a context that can read hub data.

### Not used for

- **Receiving pushes.** Vendors and operators never send data to a hub, because that would require knowing its address. The client pulls instead.
- **Anonymity routing.** Hubs do not relay other students' payloads. Codes and encryption already keep identity from vendors, and the OHTTP relay hides network addresses.
- **Grading.** Anything computed on infrastructure the student controls can be altered by the student. Graded results come only from vendor-signed results in the feed.
- **Requirements.** No course may require a hub. Requiring one would force students to accept Cloudflare's terms or pay UseMyCloud to take a course.

### Decision: hubs stay optional

No operator may require a hub, for any course or any graded work. This was weighed against what a universal hub would offer and kept.

**What requiring one would gain.** Every student would keep a portfolio after the operator's data expires; student-held, verifiable scores would cover everyone; operators could delete their own copies sooner; and AI study features could run on each student's hub allowance rather than the operator's.

**Why it is still not allowed.**

- **It breaks accountless coursework.** Every student would need a Cloudflare account or a paid UseMyCloud account before doing graded work.
- **It gives UseMyCloud enrollment data.** A managed hub's host sees which operator a student approved and when they write, even when it is a separate organization (Who may host a hub). With every student on a hub, UseMyCloud would learn who takes which operator's courses, which undermines P7 if the same people run a publisher and UseMyCloud.
- **It ties an open protocol to one company.** A nonprofit-stewarded protocol requiring one company's product raises private-benefit and competition concerns and works against operator portability.
- **It adds a hidden cost or terms barrier.** Students would accept Cloudflare's terms or pay UseMyCloud on top of a seat. Younger students and school-managed accounts may be unable to do either.
- **It changes the FERPA analysis.** Once coursework depends on the hub, its host starts to look like a party acting for the operator, not a store the student chose.
- **It adds failure points.** A hub outage or a lost passkey and recovery phrase would block coursework, not just personal copies.

**How the gains are pursued instead.**

- Operators make hubs worth having (portfolio, AI study help) without requiring them.
- An operator may delete a student's data early once the university has pulled the feed and the client confirms a hub holds a copy.
- If a future version lets courses require anything, it will be a store that conforms to the PAC profile of the user-held store specification, which UseMyCloud, Teather and others can each implement, with an operator-run fallback for students who can't open an account. Universal student-held scores wait for that interface.

### Records and separation

- **Student-held copies.** Copies in a student's hub belong to the student. They are not records maintained by the institution or a party acting for it. The student may keep, export or delete them, and the operator's expiry schedule does not reach them. The client tells students this when they link a hub.
- **No shared infrastructure.** UseMyCloud and operators share no accounts, logs, analytics or infrastructure, and usemycloud.org receives nothing about course-mode use. A managed hub, whose host must be a separate organization (Who may host a hub), is the one exception, and only to the extent of what any hub host sees: the operator origins the student approved, and when and how much is written, never the content.

## Content publishers

A content publisher licenses books to operators and serves the books' files to course mode. It may not record course reading, or link it to anything.

### Signed release bundles

Publishers deliver content only as signed release bundles. The operator serves the small signed manifest, and the student's browser loads the files it lists from the publisher's content host. A publisher that runs no content host lets operators mirror its bundles and serve the files instead.

- **Content-addressed.** Every file is named by its SHA-256 hash. A manifest lists the book ID, edition, each file's path and hash, and the license terms.
- **Signed.** The publisher signs each manifest with an Ed25519 release key. The public key is published on the publisher's site and in the steward's registry, and key rotations go in an append-only log.
- **Releases to operators.** Operators pull each release's manifest and signature, and any files they need to build their catalog (such as the points where an assessment may be placed), through an authenticated feed or object-storage sync. Where the operator mirrors, it pulls whole releases, and per-reader requests never reach the publisher.
- **Immutable editions.** A published release never changes. Corrections ship as a new point release. Courses pin an edition for the term, and LMS placements name that edition. An operator may tell students a newer edition exists but never switches editions in the middle of a term.
- **Stable identifiers.** Publishers keep a stable book ID and edition scheme so placements and assessments point to the right edition.
- **Verified in the client.** The course-mode client checks each file against the signed manifest and refuses to display anything that fails. This stops the publisher's host, the operator, a CDN or an attacker from altering the text of a published edition.
- **Costs.** A publisher that runs a content host pays to run it and may recover the cost in what it charges operators, so a nonprofit publisher does not subsidize a for-profit operator. Charges never depend on counting requests. An operator that mirrors pays its own hosting.

**Manifest format.**

- `manifest.json` is canonical JSON with `format` (`pac-bundle/1`), `publisher_id`, `book_id`, `edition`, `published` (a date), `license`, `files` (each with `path`, `sha256`, `size` and `media_type`) and `toc` (each with `chapter`, `title` and `path`).
- `manifest.json` also carries `attribution`, the credit line the publisher requires, and `free_url`, the HTTPS address of the title's free version on the publisher's site. `free_url` is required when the publisher offers the title free and omitted otherwise. Both are covered by the signature. Operators show them wherever the book appears: before purchase, on the course's first screen and in the reader's book menu. They open `free_url` in a new tab with `rel="noreferrer noopener"` and add no parameters, so the publisher cannot tell a course reader from any other visitor.
- Files are stored at `files/<sha256>`, with the hash in lowercase hex.
- `manifest.sig` holds the Ed25519 signature over the manifest's canonical bytes, base64url, together with the signing key's `key_id` (the SHA-256 of the public key, in hex). The key must be a current `publisher_key` entry in the registry.

**Narration clips.** Narration needs no new manifest fields.

- Each clip is an ordinary bundle file, listed in `files` with `media_type` `audio/mpeg` (MP3) or `audio/mp4` (AAC).
- The element a clip reads carries `data-audio`, the clip's path relative to the chapter file: `<p data-audio="audio/flbc3s.mp3">`. A long paragraph may be split into several `span` elements, each with its own clip. A narrated element never contains another.
- Every `data-audio` names an audio file in the bundle. Publisher tooling refuses to build a release where one does not.
- A clip reads the text of its element. It may also speak a label the page adds with CSS (such as "Note:") or describe an image, but it never carries course content that is missing from the text.
- Changing a clip changes the release, so a corrected recording ships as a new edition, like any other correction.

### Content hosts

A content host serves a publisher's files to course mode and does nothing else.

- **Its own domain.** It runs on a registrable domain separate from the publisher's reading site and accounts, such as `<publisher>-content.org`, so no cookie of the publisher's can reach it. The publisher registers it as `content_origin`.
- **Files only.** It answers `GET /files/<sha256>` with the file's exact bytes and its `media_type`, and nothing else. It has no pages, scripts, accounts or other endpoints.
- **Same answer for everyone.** Files are public. The host does not vary its answer by the request's origin, address, cookies or other headers, and sends `Access-Control-Allow-Origin: *`. It cannot limit files to licensed operators; the license and the operator registry do that.
- **No cookies, no logs.** It sets and reads no cookies. It writes no record of any request: no address, `Origin`, file, time or browser, including in its CDN, firewall and load balancer. Rate limiting uses addresses in memory only. It may keep one daily total of bytes and errors for the whole host, never by book, chapter, clip or operator, because a total for a little-used book could describe one class.
- **Separate systems.** It shares no logs, analytics or monitoring with the publisher's reading site. No one combines what it sees with reader accounts or with an operator's feed.
- **Not a count.** Requests are never used to bill, to check a royalty or to report on use.
- **Availability.** Course reading depends on it, so the publisher publishes a service-level commitment. It keeps serving every file of an edition until the end of any term in which a course may be using it, even if the operator's license ends or the title is withdrawn, unless a court order or rights claim prevents it.
- **Audit.** An independent auditor checks these rules before a content host is registered and every year after, and publishes a summary. When the steward is the publisher, it may not choose an auditor that depends on it for other work. A failed audit removes `content_origin` from the registry.

### Separation from course activity

- Publishers do not accept, store or look up course codes, seat tokens, lookup IDs or code words anywhere on their sites or content hosts.
- Publishers do not offer "take the quiz" buttons, embedded assessments or course features inside their own readers. Graded assessments appear in a book only in an operator's course mode (Assessments in a reading).
- No shared cookies, analytics, tag managers, CDN logging pipelines or ad pixels between publishers and operators.
- Publishers receive no per-profile, per-code or per-redemption data from operators; royalty reports are aggregate. A publisher may count new profiles in an operator's public feed only as Paying content publishers allows, and may sign blinded enrollment licenses, which it cannot link to a university, code or student.
- Publisher reader accounts are never linked to an operator in any way, including "import my notes" or "continue in course mode" features that pass a session. Two things may pass, both the student's own notes and both started by the student: a notes file (Notes file), and a one-way link through the student's hub that lets course mode read them (Notes link). Neither passes a session, account or identifier. The publisher's site does not say in the file, or record, that it is for a course, and is never told that a link exists.
- Links from a publisher's site to an operator (e.g. "Using this book in a course?") use `rel="noreferrer"` and carry no account data.
- Reading on the publisher's own site stays possible without an account. Its reader analytics stay coarse and short-lived, with no institutional affiliation collected.

### Paying content publishers

How much a publisher charges is between it and the operator. This section covers how a publisher can check the count without learning who is enrolled.

- **Phase 1: reports, feed count and audit.** The operator reports aggregate counts. The publisher compares them with the number of `profile` records in the operator's public feed, and an independent auditor checks them against the operator's sales records.
- **Phase 2: enrollment licenses.** The publisher signs, and charges the operator for, one license per enrollment (Enrollment licenses), or sells the licenses itself (Access sold by the publisher). The number signed is the bill. The feed count and audit continue as a backstop.

**Feed count.**

- Each day's new `profile` records are counted from the signed snapshot, by their `date`, so later deletion or expiry does not lower the count.
- Whoever counts keeps only the daily totals and the signed snapshot index. Lookup IDs are not stored, compared across days or matched with anything else. This is the only use a publisher makes of an operator's feed.
- The count is a signal, not a bill. It can run high because of replaced codes, test profiles, self-generated codes and courses that use none of the publisher's books.
- Leaving profiles out is hard to hide: a university cannot retrieve results for a profile missing from its feed. To catch an operator that shows different feeds to different parties, the auditor compares the snapshot hashes and prefix responses that sample universities received with those the publisher counted.

**Audit.** The auditor works under confidentiality, sees institution-level sales records but no codes or lookup IDs, and tells the publisher only the total enrollments, the total owed and any shortfall, never which universities bought seats.

### Rejected alternatives

- **Serving directly from the publisher's reading site.** Browsers send the operator's `Origin` header on cross-origin fetches, and the page cannot suppress it. Together with IP addresses and request timing, that would let the publisher tell course-mode reading apart from ordinary reading. It could then link reader accounts to course enrollment, or line up fetch timing with events in the results feed. The only protection would be a promise not to log.

- **Relaying book files through the operator.** The operator would pass each request to the content host without the student's address. The publisher would then never see a course reader, but the operator would see chapter requests and coursework activity together, which splitting them avoids. Every file would also cross the operator's servers.

### Reconsidered: a separate content host

Until December 2026 this specification also rejected a cookie-free content domain, because readers' network addresses still reach the publisher or its CDN, and privacy then rests on a logging policy rather than on the architecture. That is still true. It is now the way publishers serve course mode, for these reasons:

- The publisher controls its own text: one copy, always the edition it signed.
- Operators do not need the right, or the hosting, to republish whole books. What they add is assessments and course tools.
- It splits what each server can see. The content host sees an address asking for book files, and no profile, coursework or score. The operator sees a profile and when it is active, and not which chapter files its address loads. The two meet only in the student's browser.

What is given up: before, a publisher could not see course reading at all. Now it could, and must be trusted and audited not to record it. The rules in Content hosts, stricter than the earlier idea, narrow that risk without removing it.


## Operator requirements

Every certified operator keeps network data out of durable logs and makes its client code verifiable, because those are the remaining ways the privacy model could fail.

### Logging

- Course-mode endpoints do not write IP addresses to logs; rate limiting uses addresses in memory only.
- Where a log needs an address (e.g. abuse investigation), truncate it (/24 for IPv4, /48 for IPv6) and keep it no longer than 7 days.
- Configure CDN, WAF and load-balancer logging to the same rules.
- Where the operator serves book files, requests for narration clips are not logged one by one, even without an address. An operator may keep daily totals for each book.
- Course-mode logs are a separate pipeline with separate retention, never joined with any other dataset.
- No browser fingerprinting or device-ID libraries anywhere.

### Client integrity

- The course-mode client is open source.
- Builds are reproducible; each release publishes its version and hash in a client release manifest.
- Strict Content Security Policy and no external scripts; any unavoidable external asset uses Subresource Integrity.
- Independent security and privacy audits at least annually, with published summaries.

**Client release manifest.** Each client release publishes `/.well-known/pac/client-release.json` on the course-mode origin. It is canonical JSON with `format` (`pac-client-release/1`), `version`, `released`, `source` (repository URL and commit) and `files` (each with `path` and `sha256`). A detached signature, `client-release.json.sig`, is made with the operator's authorization key. The operator's registry entry points to the manifest, and connectors pin its SHA-256. The client loads only files the manifest lists.

### Data handling

- No plaintext event or score storage; verified by audit.
- No scoring. Assessments and comprehension checks the operator writes are scored by a scorer (P8), and the operator offers no endpoint that receives answers. Practice is marked in the student's browser and never reaches the operator (Practice).
- Encrypted backups follow the same expiry schedule as live data.
- A published list of subprocessors (hosting, CDN, relay).
- No monetization of course-mode data in any form.

### Availability and portability

- A published service-level commitment, since course mode and all assessments depend on the operator. Reading also depends on each publisher's content host.
- Feed and vendor API formats follow this specification exactly, so another certified operator can take over.
- After a university leaves, the operator keeps serving its feed until the published profile expiry date.

### Accessibility

- WCAG conformance for the client and all vendor content; a VPAT available to universities.
- Narration does not replace support for screen readers. Its controls work from the keyboard and have accessible names, and moving to the next passage does not move keyboard focus or make a screen reader speak over the clip.

### Commitments to universities and vendors

- A short written commitment to each university: no re-identification, separate logs, retention limits, subprocessor list, audit summaries.
- Vendor obligations (see Assessment vendor integration) flowed down by contract.
- Privacy claims describe the service as private by design and pseudonymous, never "anonymous".

## Stewardship and certification

The steward keeps PAC open and independent of any one operator. Availabooks is the steward.

### Protocol stewardship

- Publish and version this specification, test vectors and word lists under an open license, with a public change process.
- Operate the shared vendor key registry and operator registry as append-only, publicly auditable logs, publish how to run mirrors, and publish the list of witnesses (Registry log format), recruiting at least two independent of the steward before protocol v1 is final.
- Keep the protocol independent of any one operator. No operator has a veto or exclusive say, and proposed changes are open for public comment.
- Fund stewardship from certification fees and grants, so it does not depend on any single operator's royalties.
- Hold the "PAC" name and allow its use only for conforming implementations.

### Certification

- Own and operate a certification mark for conforming operators, currently "Availabooks Certified Course Platform".
- Publish the certification requirements: conformance to this specification, the operator requirements above, separate infrastructure from any publisher, and an annual independent privacy audit.
- Certify university connector implementations (self-hosted releases, LMS-bundled modules and consortium-run services) against the connector conformance profile.
- Register a publisher's content host only after its independent audit, and remove it when an audit fails (Content hosts).
- Certify scorers against the scorer obligations and P8, with an independent audit every year, and register their keys and the scoring packages vendors submit.
- Grant, review and withdraw certification; any qualifying operator may apply. Withdrawals are recorded as revocations in the registry log.
- Set certification fees to cover audit and administration costs.

## Open questions

- Which transport option will the first assessment vendors support, and is there demand for the OHTTP relay at launch?
- Is a fixed 3-character prefix (4,096 buckets) right for both small and large universities, and what snapshot cadence keeps downloads affordable?
- Should student-hub support ship at launch, and is WebAuthn PRF support broad enough to wrap hub data keys with passkeys, or is a recovery phrase needed as the default?
- Does Blackboard's developer-portal registration work for many separately hosted connector instances, or is a registration needed for each institution?
- Who maintains the connector long term (the steward, a foundation, or a university consortium), and how are security fixes delivered to university-run deployments?
- Will LMS providers bundle a conforming connector, given that PAC routes assessments to outside vendors that may compete with their own marketplaces? Which provider should be approached first?
- Do "PAC" and "PacPort" clear trademark review, and which domain should the specification live at?
- Enrollment licenses: how should unassigned licenses be treated when a publisher replaces its license key, and how large must a batch be to hide which university bought it?
- Settled December 29, 2026: book files go straight from the publisher's content host to the student's browser, not through the operator as a relay, so no server sees both the reading and the coursework (Reconsidered: a separate content host).
- Settled December 29, 2026: publishers may approve assessment packages for their books. Approval is optional and shown as a mark; it is not required to place an assessment (Assessment approvals).
- Settled December 29, 2026: a publisher may sell access to universities and to students. Students pay a separate payment company, so the publisher never receives their details (Access sold by the publisher).
- Who may be the payment company, how is its independence checked, and does the payment processor's account setup really show the publisher totals only? Test this before relying on it.
- How are students refunded, when a refund must not reveal which pass was used, and a used pass should not be refundable?
- How long may a new edition wait for its approvals to be reviewed again?
- May an operator keep a checked copy of a book and use it only while the content host is down, so an outage does not stop a class before a deadline?
- Do the network addresses a content host briefly sees change a publisher's position under FERPA or state student-privacy laws?
- Can a book whose publisher does not offer it free use a content host, given that its files are public to anyone who knows their hashes? Until settled, such publishers let operators mirror.
- Should the certification mark carry the PAC name instead of the Availabooks name?
- Who runs registry mirrors at launch, before a second operator exists?
- Settled December 29, 2026: vendors may record audio for their own items, and clients play it as they play narration; no client reads items aloud with the browser's speech engine (Item API).
- Should publishers be able to suggest points for assessments, or ship assessments in a bundle, as well as instructors placing them?
- Settled December 28, 2026: every certified client plays narration when a book has it, so students who rely on listening don't lose it because of which operator their school chose.
- Settled December 28, 2026: the client fetches narration one passage at a time, not a chapter at once. Fetching it all would hide the pace of listening from whoever serves the files (at the time the operator, now the content host), but the first narrated book averages 26 MB of audio a chapter, a lot on a phone plan, and the logging rules cover most of the risk.
- Settled December 30, 2026: a client may add a file of notes that the student saved from the publisher's own site, and the other way round. The file is made and read only in the browser and holds nothing that identifies the student or the course (Notes file).

- Who may host a hub that a student links to course mode? *Settled December 31, 2026:* the student, or a host that is a separate organization from the operator and the publisher, for every use in course mode (Who may host a hub).

This specification is not legal advice. An education-privacy lawyer should review it before adoption.
