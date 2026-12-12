# GharJanaHai Codex evidence log

Working record for the GeeksforGeeks × OpenAI Build with Codex submission. Check the participant kit for the required submission format. [Official event page](https://www.geeksforgeeks.org/build-with-codex)

## 2026-12-07 · Pune MVP requirements review

**Prompt excerpt from the project chat**

> Explicitly note whether nearby `markets`, `clubs/pubs`, `cafés`, `gyms`, and `metro` are **display-only** in v1 or also **filter toggles** so there's zero ambiguity during implementation.

In the same message, the participant requested manual fallback for AI imports, a usable listing view during map tile failures, and limits on contact requests. Codex edited [requirement.md](requirement.md) and selected display-only amenities for v1.

| Requirement | Verified document change |
|---|---|
| F-004-FR2 | Extraction failure or a daily AI cap preserves the draft and opens manual entry. |
| NFR-005 | Visitors can browse cards and apply filters when basemap tiles fail. |
| F-005-FR2 | Each seeker can have one active request per listing. Tenants may decline. Only acceptance reveals the handle. |
| F-002-FR4 | Nearby amenities are display-only in v1. |

**Verification performed.** Codex read back all four requirements from the saved file. Reproduce from the project directory with the command below. This milestone verifies the written scope. Runtime verification belongs with each implemented feature.

```powershell
rg -n 'NFR-005|F-002-FR4|F-004-FR2|F-005-FR2' requirement.md
```

For each build milestone, append a dated prompt excerpt, the change Codex made, a commit or diff when available, and the observed test result or demo capture.

## 2026-12-07 · Pune MVP implementation spec

The participant replied “do it” to the proposed requirements approval and MVP implementation spec. Codex marked the requirements approved and drafted [the implementation spec](implementation-spec.md), including the schema, screens, access rules, eight ordered slices and acceptance checks.

Codex extracted the 22 functional requirement IDs and five project-wide NFR IDs from the approved requirements and checked for each in both the build slices and the verification matrix. All 27 matched. This verifies document traceability; the build and runtime checks are planned.

## 2026-12-07 · Pre-build design clarifications

Following the participant's five pre-build questions, Codex revised the spec for scheduled Storage API cleanup, waitlist throttling and deduplication, a stable discovery contract, owner-only source images and the local container preflight. A Windows check found no Docker/Podman CLI on PATH, running container desktop process or Docker/Podman named pipe. Local Supabase startup remains unverified.

## 2026-12-07 · Independent Codex design review

Participant instruction: “okay do codex review”. Two read-only Codex reviewers examined the approved requirements and implementation spec. One reviewed contracts, permissions, retention and verification; the other traced user journeys and data handling. Codex evaluated their reports and edited the spec. All review work used Codex.

Both reviewers traced a PG marker with no vacancy to a detail/save contract that required a listing ID. The revised design gives places and vacancies distinct references and tests saving a place through a vacancy appearing and expiring. Other accepted changes clarify tenant and seeker permissions, linkless sharing consent, screenshot access expiry versus physical deletion, extraction retry and edit recovery, curator reconfirmation, and pilot measurement. Existing MVP scope and eight slices were retained.

Verification performed: Codex checked all 27 approved requirement IDs against both the revised build slices and verification matrix. All matched. Stage status is Reviewed, pending participant approval. Runtime behavior and provider costs still require implementation and measurement.

## 2026-12-08 · Pre-Slice 1 contract revision

The participant identified three schema blockers and specified changes to discovery, access control, retention, quotas and local testing. Codex updated the implementation spec, including the two-month deposit example, bounded map queries, tenant contact lifecycle and planned acceptance checks. Frontend version pins were read from npm package metadata. This milestone is a design revision awaiting participant approval; its runtime checks belong to the build slices.

## 2026-12-08 · Slice 0 walking skeleton

After the participant confirmed Supabase sign-in, a single Codex coder scaffolded the React/Vite app, Vitest and Playwright, Wrangler and the Supabase CLI configuration. Codex linked the healthy hosted development project in Mumbai without Docker. Supabase CLI 3.5 generated `supabase/config.jsonc`, which the spec now names.

Observed checks: typecheck, lint and production build passed. Chromium passed both boot and direct-route reload tests. Wrangler served the home route and a direct SPA route with HTTP 200. The linked hosted Auth health endpoint returned HTTP 200; PostgREST returned its expected missing-table response on the empty catalog. Vitest ran with zero unit cases for the setup slice. Vite reported a 502 kB minified chunk above its default warning threshold.

## 2026-12-08 · Slice 1 anonymous Pune discovery

The participant said “do it” to the Slice 1 plan to write failing tests for anonymous map discovery, filters and move-in costs before implementing the feature. Codex ran four real hosted RPC tests, four Chromium journeys, the transaction-scoped pin-cap check and pure calculation cases before writing feature code. The checks reached the expected missing endpoints, controls, table and costs module.

Codex applied two reviewed migrations and a labeled synthetic catalog to the verified hosted dev project. The production smoke caught a MapLibre worker 404. Explicitly bundling the worker restored rendering with the real basemap. The acceptance checks remained intact. A canvas shim typing correction and additional cost-completeness assertions were recorded during review.

Observed results: typecheck, lint and production build passed, Vitest passed 4 hosted and 2 pure calculation tests, and Chromium passed all 6 tests. The hosted 2,000/2,001 pin boundary passed with zero leftover fixture rows. The production bundle loaded real OpenFreeMap tiles and rendered the selected pin. Scope is anonymous discovery with synthetic listings. The production build still warns about MapLibre and entry chunk sizes.

## 2026-12-08 · Acceptance test drafts for Slices 2–7

The participant asked to draft the remaining tests together. Codex mapped the approved slice requirements to [acceptance cases](ACCEPTANCE-TESTS.md) with fixtures, expected pre-build failures and pass conditions. These are planned checks. Executable tests and observed results will be recorded as each slice is built.

## 2026-12-08 · Slice 2 tests before feature code

The participant approved turning the Slice 2 cases into executable tests. Codex added [the hosted and Chromium suites](tests/hunt/README.md). Both synthetic users signed in successfully and the public catalog and isolated expiry fixture passed the setup checks. Four hosted tests then failed at the missing save RPCs (HTTP 404, `PGRST202`). Four Chromium tests failed at the missing Save to My Hunt control or My Hunt screen. Typecheck and lint passed. The tests establish the pre-implementation baseline.

Codex independently reran all four Slice 1 discovery browser tests, including actual pointer input on the map zoom control followed by a successful hosted query for the new viewport. All passed. Local checkpoint `6525c43` records that regression fix.

## 2026-12-08 · Slice 2 private hunt tracker

The participant said “ok do it” to implementing the Slice 2 feature code after the observed test failures. Codex built guest save-and-resume, private vacancy and place snapshots, manual leads and pins, status and visit tracking, and cost comparison.

The hosted run caught a permission issue with the managed Auth schema and an incomplete custom error payload. Corrective migrations preserved owner-only access and returned the expected status for unavailable leads. The browser tests caught map hit-testing and accessible label issues. One test was corrected to wait for a confirmed save before navigating or reloading, with the persistence assertions retained.

Observed results: typecheck, lint and build passed. Vitest passed all 10 tests, including two-account isolation, expired-source snapshot retention and idempotent retries. Chromium passed all 11 tests, including five Slice 2 journeys. Both temporary users and their records were removed. Google OAuth provider configuration and callback allowlisting remain unverified. The production build still has chunk size warnings.

## Discovery and hunt follow-up

The Discovery Playwright regression failed first on the missing posted date. It then passed with freshness dates, an incomplete-cost badge and an empty-results filter reset. S2-03 verified that the hosted Data API returned PGRST106 for direct private-schema reads and writes as both a guest and a second user.

Typecheck, lint, build, all 10 Vitest tests and all 12 Chromium tests passed. The build reported the existing chunk-size warning. Both synthetic users and their fixture rows were removed. The clean migration replay and real Google OAuth checks are tracked in the implementation spec.

## Slice 3 · Office commute and nearby amenities

Observed RED on hosted Dev. S3-02 through S3-04 returned PGRST202 for the missing office RPC after a healthy catalog precheck. Three Chromium journeys failed at the absent office or amenities controls. The Playwright locator needed an explicit office label after implementation. The stale-response regression waits for the earlier response to settle before checking the selected office.

Observed GREEN. Typecheck, lint and build passed with the existing bundle-size warning. All 13 Vitest and 15 Chromium tests passed. The follow-up distance migration reran all three commute integration tests successfully, and the strengthened stale-response browser test passed. The rollback SQL proved atomic publication, failed-refresh isolation, idempotent replay and denied browser-role writes. The import loaded 166 real OpenStreetMap amenities around Kharadi, Wakad and Baner in Dev. A rollback-only property probe confirmed that real points enrich a real-location record independently of demo POIs.

The operator verified mode mapping and partial response handling with synthetic provider data. Live route durations require a Geoapify key and a successful matrix refresh. Uncovered routes show straight-line distance. Peak estimates display as unavailable. Verify each representative office road approach before the live refresh.

## Slice 4 · Private imports and AI review

Observed RED. Four integration tests reached the missing import RPC on hosted Dev after the real Auth and tracker checks. Three browser journeys reached the absent import screen using a verified Dev session.

Observed GREEN. All 18 Vitest and 19 Chromium tests passed, along with typecheck, lint, Deno check and build. The rollback SQL verified Kolkata midnight, recovery before dispatch, ambiguous dispatch, single refunds, global and account limits, and expiry. Real Dev Storage denied unreserved uploads, overwrites, direct reads and signing. The owner-only handler used the verified canonical object key, and the wrong MIME content never reached the provider. Browser coverage verified paste, screenshot, camera input, denied GPS, manual editing, persistence, EXIF orientation and JPEG fallback. The paid provider boundary used deterministic responses.

Both Edge Functions were deployed to Dev. A separate smoke check through the deployed endpoints compared the owner's image bytes, checked guest and second-account denial, and confirmed that logical deletion blocked another read. The deployed extraction function preserved a private draft with the provider disabled. A live OpenAI run, physical removal by the Slice 6 cleanup job and the permissioned legibility pilot remain pending.

## Slice 5 · Tenant posting and contact

The three hosted integration and three Chromium checks were written before feature code. The first runs reached the real Dev database or authenticated UI and failed on the missing tenant RPC or post path. During green verification, the photo test used the deployed upload handler and retained its consent, ownership, public cache and deletion assertions. The browser inbox test waited for Accept to settle before selecting Decline so the action targeted the remaining pending request.

Two migrations and `tenant-media` were applied to `gharjanahai-dev`. The focused checks covered idempotent posting, competing contact requests, owner decisions, accepted-seeker-only reveal, daily cap and replay audit, takedown, and consented 480px/1200px variants. A hosted rollback check verified the Kolkata day boundary and private audit grants. The authenticated paste-to-publish journey took 1.84 seconds in the full browser run with a deterministic extraction response. The deployed photo handler and storage were real. Guest invocation returned 401, withdrawal hid photo references, and fresh requests verified origin removal.

The full regression ran once. All 21 Vitest tests passed. Chromium passed 21 of 22 on the first run. One existing hunt save test timed out while the UI showed `Saving…`; the same test passed in isolation with tracing enabled and no changes to the code, assertions or timeouts. Typecheck, lint, production build and Deno check passed. The build retained its existing large-chunk advisory.

## Slice 6 · Curated supply and attachment cleanup

Focused hosted and browser tests first reproduced the missing curation, reporting and cleanup paths. The independent cleanup SQL check failed on the missing claim RPC. The green hosted checks exercised curator permissions, explicit sharing, publication and contact revocation, source deduplication, and private Storage isolation. The rollback lifecycle check covered PG marker substitution on expiry, claim resolution without an ownership transfer, and a shared daily quota across both contact-reveal paths.

An attributed Pune OpenStreetMap extract yielded 128 valid, named hostel and student-accommodation candidates. Applying it twice left 128 distinct stable keys on Dev. Their availability is shown as unknown. [OpenStreetMap data and attribution](https://www.openstreetmap.org/copyright)

`cleanup-imports` was deployed to Dev and its `0 2 * * *` UTC job registered. The operator invoked the same Vault-backed `pg_net` path used by Cron. The deployed endpoint returned 200 and persisted the successful run timestamp. Separate real Storage tests verified physical removal, preservation of notes, reconciliation after a late object, and recovery from a lost response. A scheduled wall-clock execution was not observed during this run.

The participant applied `20261208165902_permission_visibility.sql` to hosted Dev (`gharjanahai-dev`, `cbrdkbgfgrricmimeaed`). The rollback check in `tests/curation/lifecycle.integration.sql` passed with exit 0. It verified `permission_path_verified`, exclusion of blank poster contacts, hiding after verifier deletion, and projection ownership by `gjh_catalog_reader`.

## Slice 7 · Waitlist and Pune release journey

The participant applied `20261208172000_waitlist.sql` to the same hosted Dev project and ran Wrangler, Vitest, and Playwright locally. Typecheck, lint, and build passed with exit 0. The build completed in 1.78 seconds and reported the existing large-chunk advisory.

- **Waitlist integration (2/2, 30.8 seconds).** With local Wrangler on port 8788, production-mode Wrangler on port 8789, and hosted Dev, S7-01 verified local fallback and HTTP 400 for missing or loopback visitor IPs in production mode. Spoofed forwarding and environment headers had no effect. Concurrent email and Indian phone variants each produced one normalized row. Invalid property types, missing contact, and both contact fields returned 400. Anonymous private-schema REST access and direct `join_waitlist` RPC calls were denied. S7-02 verified 30 concurrent successes despite rotating forwarding headers, a 31st submission returning 429 with `Retry-After` at most 900 seconds and no new row, and a successful submission after window rollover.
- **Waitlist browser journey (1/1, 5.5 seconds).** A signed-out visitor opened the landlord and PG owner waitlist, saw the alert for an invalid phone submission (400), and received confirmation after submitting a valid email (200).
- **Pune hunt smoke, S7-03 (2/2).** Desktop passed in 20.6 seconds and mobile in 10.5 seconds. Both runs browsed from EON IT Park, filtered for no smoking and an attached washroom, checked bike and car baselines, saved through sign-in, imported a screenshot, corrected its charge basis, and compared costs. A share with no usable contact stayed private. A second account could access neither the private hunt record nor its attachment.

The participant shared local failures with Codex. Codex fixed the draft-save remount and React Router hook shadowing, Miniflare loopback IP handling, and waitlist label associations. The test assertions were preserved.

### Live extraction follow-up

The participant ran typecheck and lint, deployed `extract` to hosted Dev, and verified a live request through `/functions/v1/extract` using `gpt-4.1-mini`. The synthetic Kharadi listing returned the room category and rent basis, the society name, and a matched Pune locality candidate. All five charges passed validation. The response preserved ₹14,500 monthly rent, included maintenance, a two-month room-rent deposit due at signing, a ₹3,000 setup charge due at signing, and zero brokerage. It also captured the expected dietary preference, gender preference, furnishing, vibe, smoking rule, and attached washroom. The participant removed the synthetic draft from Dev.

### 2026-12-10 · Pune ingestion hardening

- The participant applied `supabase/migrations/20261210120000_ingestion_hardening.sql`, adding Facebook `/permalink/` URL support and 20 Pune localities. They deployed the updated `extract` Edge Function to hosted Dev (`gharjanahai-dev`, `cbrdkbgfgrricmimeaed`) with `gpt-4.1-mini` at `temperature: 0`.
- The participant ran `npm run typecheck` and `npm run lint`. Both exited 0, with local `data/` excluded from lint.
- Against deployed `extract`, the participant evaluated 56 real Pune samples kept locally under gitignored `data/`. The set included 17 Reddit, 6 Facebook, 24 WhatsApp, 8 Telegram, and one compressed 75 KB listing screenshot. Completion rose from 42/56 (75%) to 56/56 (100%), with zero failures. All 6 seeker posts were classified as `wanted_seeker`, and stylized amounts such as `₹𝟯𝟳𝗞` and `₹𝟭 𝗟` were normalized accurately. Billed usage was 53,597 input and 19,319 output tokens, about US$0.0523 total (₹4.45, or roughly 8 paise per item).

**Pending before launch:** S7-04 street-board photo legibility pilot, clean empty-database migration replay, live Google OAuth through `/auth/callback`, live Geoapify commute refresh, real Pune curated listings rollout, and Cloudflare Pages production deploy.

## 2026-12-12 · Live launch, Geoapify refresh, Google OAuth, and browser QA polish

- **Real Pune supply and OSM cleanup.** The participant seeded 20 verified, fresh, URL-backed Pune vacancies across 13 neighborhoods (11 Reddit, 2 Facebook, and 7 Telegram with exact `t.me/pune_loksevak/<id>` message links). They mapped 65 nearby OpenStreetMap PGs within 5 km to named Pune localities, hid 44 duplicate or irrelevant college and non-PG entries, leaving 84 clean Pune PGs, and corrected a misleading Kharadi Facebook room title.
- **Cloudflare Pages deployment.** The participant deployed the frontend and `/api/waitlist` Pages Function with production secrets configured. Live smoke checks returned HTTP 200 for `GET /`, `/waitlist`, and `/auth/callback`. Invalid and valid waitlist POSTs returned 400 and 200 respectively. The participant removed the smoke row. [Live app](https://gharjanahai.pages.dev)
- **Google OAuth.** The participant configured the Supabase Auth `site_url`, the `/auth/callback` redirect allowlist, and the Google OAuth provider via `supabase config push`. In Chrome, live sign-in, guest save-and-resume, and idempotent re-save passed with zero console errors.
- **Live Geoapify commute refresh.** The participant ran `scripts/refresh-commutes.ts` for 24 Pune localities and nine IT hubs. All 432 motorbike and car free-flow baseline cells were populated with zero nulls in atomic version `ed703391-cd1b-4cba-abdd-6614c67e7709`. The live anonymous `commute_context` RPC returned real baselines for 20/20 real vacancies and nearby PGs.
- **Browser QA and Flow 5.** Codex, invoked through T3 Code orchestration and Codex Desktop, clarified approximate-area distances and displayed `Unknown` for totals when every charge was unknown. The pass enabled `cooperativeGestures: true` on maps, placed commute attribution in a single discovery-card footer, added a My Hunt link to detail headers, compacted the mobile header, centered the waitlist card, put latitude first in custom pin inputs, explained strict-filter exclusions, and persisted “Saved to My Hunt” across reloads. Codex also implemented owner-scoped lead deletion. [Delete migration](supabase/migrations/20261212160000_delete_hunt.sql)
- **Observed verification.** The participant pushed the delete migration to hosted Supabase, passed `npm run typecheck`, `npm run lint`, and `npm run build` (1.11s), and verified live `delete_hunt` guest denial (401), cross-account denial (`false`), and owner deletion (`true`). Playwright passed `commute.spec.ts` (3/3) and `hunt.spec.ts` (5/5). The participant then redeployed the live app. [Deployment](https://fd186c0a.gharjanahai.pages.dev)
- **Remaining work.** S7-04 still needs a permissioned street To-Let board photo compression pilot. The migration chain still needs a clean replay into an empty dedicated production Supabase project. The live site uses the hosted Mumbai Dev project and retains clearly badged demo fixtures for regression tests.
