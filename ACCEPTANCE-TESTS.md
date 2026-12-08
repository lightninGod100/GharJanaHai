# MVP acceptance tests for Slices 2–7

Status: Drafted. Each slice turns its cases into executable tests and records the expected failures before feature implementation. The [approved spec](implementation-spec.md) and [requirements](requirement.md) control expected behavior.

Run browser journeys in Playwright against the local app and verified hosted Supabase Dev. Use separate browser contexts and real Supabase sessions for two synthetic users, plus tenant and curator roles where required. Namespace fixtures, uploads and logs by run, remove only that run's test data and keep keys and private content out of evidence. Test authorization through REST, RPC, Storage and function endpoints as applicable. Use deterministic fixtures at the OpenAI and routing provider boundaries. A connection failure, missing test credential or broken test harness does not count as an expected feature failure. Replay earlier regression tests as each slice lands.

## Slice 2 · Private shortlist and manual tracker

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S2-01 Playwright | NFR-001, F-004-FR1 | Open a Pune vacancy as a guest, choose Save, cancel once, then complete dev sign-in and retry the same intent. Repeat with a PG place. | Browsing works as a guest. Cancellation leaves discovery usable. The intended record is saved exactly once and survives reload. |
| S2-02 Integration + Playwright | F-004-FR2, F-004-FR3 | Create a manual lead with no location. Add a pin outside Pune, a visit date and a private note, then reload. | Typed fields and pin persist. A missing pin is allowed. No public listing appears in either city. |
| S2-03 Integration | NFR-002, F-004-FR3 | User A owns two leads. User B and a guest use the IDs to attempt direct reads and writes through the supported REST/RPC surface. | Neither can read private fields or modify either row. A can still read, update and reload both leads. |
| S2-04 Integration | F-004-FR4 | Move a saved vacancy through each of the six statuses. Remove or expire the source and reopen the saved lead. | All valid statuses persist. Availability changes on the public map without removing the saved snapshot, note, visit date or status. A saved PG place retains its place identity. |
| S2-05 Integration + Playwright | F-003-FR3, F-004-FR3 | Compare a ₹12,000 room with first rent due at signing and a two-month deposit against a per-bed or whole-flat offer. Include zero, included, split/later charges and a cross-basis multiplier. | The complete room shows ₹12,000 monthly and ₹36,000 at signing. Later charges are excluded at signing, unresolved amounts are labeled as known subtotals and each rent basis stays visible. |

Expected before implementation: save cannot resume through sign-in, and private lead persistence and comparison contracts are absent.

## Slice 3 · Office commute and nearby amenities

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S3-01 Playwright | F-002-FR1 | Select each approved Pune preset, then drop a custom office pin. Change destinations while a request is pending. | One destination is active. Latest selections control visible results. Superseded responses cannot replace them. |
| S3-02 Integration | F-002-FR2, F-002-FR3, NFR-004 | Seed distinct car and motorbike morning home-to-office times plus a reverse-direction row, unreachable pair and peak evidence. Query by typed public references and try revoked/expired IDs. | Correct per-mode baseline and locality precision. An uncovered custom route shows labeled straight-line distance. Peak stays unavailable in MVP. Hidden vacancies yield no enrichment. |
| S3-03 Integration | F-002-FR2, NFR-004 | Load a complete matrix, then simulate a failed or incomplete refresh and try duplicate imports. Browse with the external routing provider unavailable. | Refresh leaves the last good matrix in service. Repeat imports do not duplicate entries. Pan, filter and detail still work without paid routing calls. |
| S3-04 Integration + Playwright | F-002-FR4 | Seed representative fixtures for every approved POI category and an out-of-range example. Open vacancy and place details. | Nearby display includes eligible POIs, labels metro distance as straight-line and offers no POI filter toggles. |

Expected before implementation: office selection, cached routing and POI enrichment are absent.

## Slice 4 · AI import review

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S4-01 Playwright | F-004-FR1, F-004-FR2 | Import paste, a screenshot and a street-board photo using deterministic extraction. Deny location permission, correct rent basis and position manually, then reload. | All three inputs open editable drafts. GPS denial preserves the photo workflow. Reviewed edits and corrected pin persist privately. |
| S4-02 Integration + Playwright | F-004-FR2 | Force confirmed provider errors, an ambiguous timeout and a reached cap. Edit each draft manually and save. | Draft and input survive. Manual entry is available and saves without charging another automated attempt. |
| S4-03 Integration | F-004-FR2 | Race quota reservations, replay a request across Kolkata midnight, switch roles, and exercise one definitive failure and one ambiguous timeout. Simulate interruption before and after dispatch, then deliver a late result after manual edits. | Per-account quota is shared across roles. User and global limits hold. A definitive 4xx/5xx refunds both original-day counters exactly once. An ambiguous timeout consumes quota and replay never dispatches again. Late output cannot overwrite a newer edit. |
| S4-04 Integration | NFR-002 | A uploads a synthetic image. Attempt direct reads/signing and handler access as owner, B, curator and guest, then expire or delete A's attachment. Observe authorization followed by privileged Storage fetch. | Only a current owner through the handler succeeds. The privileged fetch uses the authorized canonical key. Denials trigger zero privileged fetches. Expiry and logical deletion take effect before physical cleanup. |
| S4-05 Integration + Playwright | NFR-003 | Use rotated EXIF, dense digits and unavailable WebP encoding. Try a wrong MIME type and a 400,001-byte upload. Inspect outgoing provider request at the fixture boundary. | Orientation is correct, metadata is stripped, JPEG fallback works and digits remain readable. Bucket rejects disallowed uploads. Provider receives compressed inline bytes with `store: false`. |

Expected before implementation: ingestion, attachment authorization, compression and quota contracts are absent. Slice 2 manual entry remains usable.

## Slice 5 · Tenant posts and contact

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S5-01 Playwright | F-005-FR1, NFR-001 | Open Post as guest, sign in through the tenant path, paste a straightforward room offer, review price, deposit and pin, publish twice. Measure the authenticated posting journey. | Post intent survives login. Exactly one Pune room appears with zero brokerage and an active tenant-request path. Record elapsed time against the roughly 20-second target. |
| S5-02 Integration + Playwright | F-005-FR2, NFR-001 | Submit concurrent requests from a seeker, attempt a tenant decision from the wrong account, accept one seeker and decline another. Reopen detail as each seeker. | One active request per seeker per listing. Only the owner decides. Only the accepted seeker can reveal the chosen handle. Anonymous catalog payloads omit contact handles. |
| S5-03 Integration | F-005-FR2 | Exercise the daily unique listing/path reveal cap and retry an existing reveal. Race the last available slot. Unpublish or mark taken via My listings. | Audit each permitted reveal without storing the handle in the audit. Repeats reuse the slot after authorization. An over-limit new path returns 429. Takedown hides the vacancy and revokes future reveals. |
| S5-04 Integration + Playwright | F-005-FR1 | Upload an explicitly public tenant photo, inspect thumbnail and detail versions, then withdraw it. Attempt to use a private import as a public image. | Both authorized image variants render with the approved cache policy. Takedown removes catalog references and unreferenced objects. Private sources never enter the public bucket. |

Expected before implementation: tenant posting, contact decisions and owner listing controls are absent.

## Slice 6 · Curated supply and lifecycle

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S6-01 Integration + Playwright | F-006-FR1 | Repeat a seed with the same attributed PG/hostel source ID. Save a place, publish a linked vacancy, then expire it. | One persistent property with unknown availability before confirmation. The vacancy replaces its marker while active. The place returns afterward, and the saved place identity is unchanged. |
| S6-02 Integration | F-006-FR2, F-006-FR4 | Submit curator-owned text and image with duplicate candidates, ambiguous date and broker/scam signals. Try a group homepage, inaccessible URL and unverified contact, then supply verified evidence. | Provenance and flags reach review. An unusable source cannot publish. An approved specific contact path can publish. Loss of the only path hides the vacancy. |
| S6-03 Integration + Playwright | F-006-FR3, F-006-FR4, NFR-002 | Share a private WhatsApp lead with and without explicit reviewer-only consent. Double-submit and try reading the original as curator. Verify an eligible contact, then approve. Exercise third-party reveal caps. | Owner consents to reviewed fields. No publication occurs before approval. Reviewer-only contact stays confined to verification. Curator cannot read or sign the original. Published fields exclude private notes, state and images. Third-party handles use the same authorized reveal limit. |
| S6-04 Integration + Playwright | F-006-FR5 | Compare posted, bumped and confirmed dates. Bump before expiry, reconfirm an active vacancy and advance past its expiry. Submit Claim, Mark taken and Remove. | A bump alone leaves expiry unchanged. Confirmation renews an active offer. Expired/taken listings leave discovery. Unverified claims cannot transfer ownership. |
| S6-05 Integration | NFR-002 | Attempt upload without a live reservation and overwrite an existing key. Invoke cleanup without the trusted secret, then run an authorized batch with a failed deletion, an overdue missed run and a late upload. Repeat the job. | Invalid uploads and job invocations are denied. Logical cutoff starts immediately. The next successful run removes overdue files through Storage, retries transient failures and handles late uploads without duplicate side effects. Private notes and structured fields survive. |

Expected before implementation: curator intake, opt-in publication and scheduled cleanup are absent. Slice 1 visibility and Slice 4 owner-only image access still pass.

## Slice 7 · Waitlist and release journey

| Case | Requirements | Fixture and actions | Pass condition |
|---|---|---|---|
| S7-01 Playwright + integration | F-007-FR1 | Open Coming Soon from anonymous navigation. Submit city, Flat/PG and one normalized email or phone. Try invalid type, missing contact and both contact types. | Valid forms show a generic acknowledgment. Invalid submissions show validation errors. Anonymous users cannot read or write base waitlist rows directly. |
| S7-02 Integration | F-007-FR1 | Use local Wrangler to test the explicit local IP fallback and production-mode missing trusted IP. Race normalized duplicate submissions and hit the shared-IP window limit. | Local-only fallback works. Production rejects a missing trusted header. Duplicate contacts create one row with identical acknowledgment and cannot overwrite it. The 31st eligible submission in the window returns 429 and Retry-After. A new window permits requests again. |
| S7-03 Playwright | Release smoke | On desktop and mobile browse EON IT Park anonymously, filter for no smoking and attached washroom, compare both commute modes, save through login, import and correct a WhatsApp lead and compare costs. Check access as account B and attempt to share without contact evidence. | Core journey works with real app services. B cannot access the lead or attachment. The uncontactable share stays private. Keep redacted verification evidence. |
| S7-04 Live pilot | Release smoke, NFR-003 | Compare a permissioned screenshot and street-board photo with their compressed versions. Run the configured extraction provider with a small budget and record outputs in aggregate. | Verify rent and phone digits by hand and record errors, billed tokens and cost per usable extraction. Evidence omits the original personal material. |

Expected before implementation: the waitlist route and submit contract are absent. The release journey exercises features already built in earlier slices and should pass as a regression.
