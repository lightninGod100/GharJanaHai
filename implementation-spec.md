# GharJanaHai implementation spec

**Source:** [Approved requirements](requirement.md)  
**Active stage:** MVP  
**Review state:** Codex-only review completed at the participant's request. Human sign-off pending.

## 1. Stack and decisions

Build a mobile-first React/TypeScript SPA with Vite and MapLibre GL JS. Deploy static assets and SPA history fallback on Cloudflare Pages. Use Supabase Auth (Google OAuth in production, local test sessions), Postgres/PostGIS, private Storage, SQL RPCs and Edge Functions for extraction and attachment cleanup, and a Cloudflare Pages Function for anonymous waitlist intake. Use OpenFreeMap with visible map attribution. Use Geoapify for a scheduled or operator-run Pune route matrix. The browser never calls a routing or AI provider. Keep secrets in server/operator environment variables. Only the Supabase URL and publishable key belong in the browser.

Use npm with a lockfile, strict TypeScript, ESLint, Vitest, local Supabase migrations/SQL tests and Playwright. Planned scripts from the project directory: `npm ci`, `npx supabase start`, `npx supabase db reset`, `npm run dev`, `npm run build`, `npm run typecheck`, `npm run lint`, `npm test`, `npx supabase test db`, `npm run test:e2e`. Before Slice 0, start Docker Desktop or a compatible Linux-container engine and confirm the local Docker-compatible API responds with server information (e.g., `docker info`). A CLI version alone cannot establish readiness. After scaffolding, run `npx supabase start` and `npx supabase status` against that engine. For local extraction serve the function with `npx supabase functions serve extract`. Use deterministic provider fixtures in tests. Production checks use a consented example and an explicit small budget.

**Proposed operating defaults for approval.** Expire vacancies 14 days after confirmation. End user access to uploaded source images at seven days, or immediately when the owner deletes an attachment. Physical deletion is due at the next daily cleanup run; monitor overdue retries separately. Preserve reviewed structured fields and notes. Peak estimates require dated traffic-aware provider evidence for the same origin, destination, direction, mode and weekday time band; suppress evidence older than 30 days. Launch with baseline only until that evidence exists. Start with 10 AI attempts per signed-in user per India calendar day and a configurable project-wide limit of 100/day. Manual entry remains available. Benchmark actual token costs and extraction errors on permissioned samples before setting production budgets.

## 2. Architecture and data flow

`src/{discover,auth,hunt,commute,import,post,connect,curation,waitlist}` own their screens. Shared types and price arithmetic live in `src/domain`. Use Supabase-generated DB types and validate external JSON at runtime. Keep migrations ordered under `supabase/migrations`, provider adapters and credentials in server/operator code, and fixtures free of personal data. Deploy one static frontend and one Supabase project per environment. Failed data refreshes retain the last successful snapshot.

- Discovery reads a bounded public catalog projection. Cards render independently of the map. Both consume the same filters, extent and stable IDs. Use the Pune extent on startup or when WebGL fails. Debounce viewport changes, discard superseded responses, cluster client-side for pilot volume, and use stable ID pagination. Return all pin summaries in the extent through paged fetches; show a loading indicator until complete. Card selection outside the loaded card page loads that listing by ID.
- Private saves/imports write owner-only snapshots. Sharing copies an allowlisted structured preview into moderation. For a linkless lead the hunter may separately authorize sending a poster-supplied contact to the assigned curator solely to ask permission. Store it in a restricted review field, excluded from the public snapshot. Sharing it with the reviewer never grants publication permission. With no way to reach the poster, keep the lead private and explain why. Curators see only the approved structured fields of a hunter's submission. Direct tenant posts use a separate, explicit publish action.
- Scheduled expiry is housekeeping; public reads themselves enforce expiry, contactability and moderation state. Cache basemap assets independently. Do not cache private responses or stale public contact data on a CDN.

## 3. Data model and contracts

UUID keys unless a source key is specified. Use timestamptz for events, date for move-in, integer INR for amounts, nullable fields for unknowns, PostGIS points in EPSG:4326 (longitude first). Use GiST indexes for viewport intersection and geography distance queries, B-tree indexes for owner/status, expiry, locality and hub. Enable RLS and explicitly grant only required operations. Keep privileged tables outside anonymous API access.

| Entities | Minimum contract and invariants |
|---|---|
| cities, localities, hubs, pois | City public-enabled flag (Pune only), aliases, representative road point, validated hub entrance and POI category. Uniqueness on OSM element type + ID. Seed Hinjewadi phases 1–3, EON, WTC, Magarpatta Cybercity, Commerzone, Baner/Balewadi and SP Infocity individually. |
| properties, listings | Property persists across vacancies. A listing stores property link, category, owner/source kind, public point/precision, rent/basis, maintenance, deposit, setup, brokerage, charge timing, BHK/sharing, gender, furnishing, available date, four nullable household booleans and nullable vibe, publication state, dates and contact path reference. PG places without known vacancy get a distinct marker and unknown availability. |
| commute_estimates, listing_pois | Unique matrix version + locality/hub/direction/mode; seconds, metres, provider, fetched time and optional peak evidence with time band. Distinct car/motorcycle rows. Materialize nearest POIs per category after ingestion or pin edit. |
| hunt_items, imports | Owner FK, source listing link ON DELETE SET NULL, immutable-at-save public snapshot plus editable private fields, city text/optional pin, notes, status and visit date. Store source kind plus stable ID in each snapshot, with an optional property FK as well as the nullable listing FK. Deduplicate saves by owner + source kind + original source ID. Imports hold draft ID, input type, private object key or pasted text, extraction state/version and quota reservation. |
| share_requests, contact_paths, reports | Owner opt-in timestamp and field snapshot, review decision, reason, actor, duplicate candidates; verified post URL + access label or permission record + specific contact. Track active/revoked path independently of listing. Reports record claim/taken/remove, reason, timestamps and outcome. |
| contact_methods, connection_requests | Private tenant handles, selected method, listing, seeker, state, timestamps. Unique listing/seeker pair in v1; a declined request is terminal. Tenant decisions check listing ownership. |
| curator_roles, usage_daily, waitlist | Administrator-assigned curator IDs; transactional user/global daily counters; restricted waitlist with city, Flat/PG and normalized phone or email. Only the waitlist intake service can execute the database write RPC. Enforce a unique (contact type, normalized contact) key. |

**Read and mutation contracts.** Responses use stable IDs, UTC timestamps and nullable unknown fields. Client-facing errors distinguish authentication, validation, unavailable item, forbidden operation, quota and retryable provider failure. Never echo prompts, raw contacts or object paths into public errors.

| Operation | Input, result and behavior |
|---|---|
| discover / listing_detail | Accept viewport, category, typed filters, cursor or typed catalog reference. Use a separate batched `commute_context(catalog_refs, destination)` RPC for office enrichment in Slice 3; scope it to visible public records and return values keyed by the same stable IDs. Return public summaries/detail including pin precision, cost completeness, dates and contact action kind. No tenant handle or copied phone in anonymous payloads. Reject invalid bounds and unknown filter keys. |
| save_listing / save_hunt | Authenticated owner; typed catalog reference or reviewed draft fields, status, notes and visit date. Return private item ID. Derive owner from session, preserve snapshot and dedupe retries. |
| extract | Authenticated draft ID + idempotency key. Verify draft ownership, atomically reserve both quotas once, read compressed private object or text, call Responses API with a configured image-capable model (initial pilot gpt-6.1-terra) and strict schema. Return nullable extracted fields, supporting snippets, location candidates and uncertainty flags. Use bounded timeouts, one active attempt per draft and no automatic paid retry after an ambiguous timeout. Persist result/status before responding. Manual entry works even with AI disabled. |
| publish_room / submit_share / review_share | Verify actor; accept reviewed fields or approved field snapshot. Tenant explicitly publishes own zero-brokerage Pune room with a selected contact method. Submitted third-party leads require curator approval, an active permitted path and a Pune pin. Apply publish mutations transactionally with idempotency keys. Return listing ID or pending review status. |
| request_contact / decide_contact / reveal_contact | For request_contact, require an active listing and a signed-in seeker other than its owner; create or return that seeker's request. For decide_contact, require the current listing owner and a pending request on that listing. For reveal_contact on tenant listings, require the authenticated seeker named in the accepted request. Reveal selected handle to accepted seeker while listing and permission are active. For a curator-authorized third-party handle require authenticated reveal, active permission and active listing. View source opens the verified original post as public navigation and labels group-access conditions. Request contact and Reveal contact trigger the sign-in/resume flow. |
| report_listing / resolve_report / join_waitlist | Create report acknowledgement; verified owner or curator can resolve. Unverified claims never transfer listing ownership. Validate waitlist property type and one usable contact, return generic success for new and existing contacts. See waitlist protocol below. |

**Catalog identity.** A catalog reference is `{kind: 'place' | 'vacancy', id: UUID}`. Use the composite key for pins, cards, detail, saves and batched enrichment. A place-only PG has a detail route and can be privately saved with unknown rent and availability. Offer a contact action only on a qualifying vacancy. Suppress the place marker while that property has a visible vacancy; if all vacancies expire, restore the place marker. A saved place always reopens as that place.

**Extraction payload and retries.** Use one versioned schema for import, tenant and curator editors. Return nullable category, rent amount and basis, separate charge entries (type, amount, included/unknown, timing and evidence excerpt), household fields, locality/society text and location candidates. Keep a whole-flat price and an explicit room share as distinct candidates; require confirmation for ambiguous multiples or basis. Model confidence never grants exact pin precision. Persist attempt ID, draft revision, lease expiry, dispatch state and result. Record dispatch intent before the network call. On crash, retry safely before dispatch; after an ambiguous dispatch, expire the lease to unknown outcome and require an explicit new attempt before incurring another charge. Same-key replay returns existing state/result. Manual edits always win over a late result for an older draft revision.

**Prices and filters.** Positive filters use confirmed matches; missing values never satisfy a required criterion. Hide confirmed brokers by default and label unknown brokerage. Rent range applies to the displayed basis; show basis on every result. Monthly cost sums recurring rent and separate maintenance. Upfront sums each charge payable at signing once, including first rent/maintenance only when due then. Track included, unknown and zero distinctly. Keep ambiguous multiples such as “two months” unresolved until the rent basis is confirmed. Label incomplete sums as known subtotals.

**Spatial and import details.** Seed Pune localities and OSM POIs from an attributed extract. Upsert by stable external key. Use a representative road point and hub entrance for commute baselines; show area-level precision and quantize display to minutes. Custom pin or uncovered route uses labelled straight-line distance. No fabricated peak multiplier. Nearby market/supermarket, pharmacy, café, club/pub, gym and metro/transit badges are display-only. For the pilot show nearest known POI per category within a configurable 2 km straight-line radius. For imports: compress before upload, strip metadata, aim for 1,200 px and 150–250 KB, allow review/recrop of illegible digits. Send only the compressed image to vision. Obtain optional device GPS separately. Match extracted locality/society to known candidates; require user confirmation before selecting exact precision. Private leads may remain unlocated or use a manual pin in any city.

**Supply lifecycle.** Classify OSM hostels as candidate properties with unknown monthly availability. Preserve original post date separately from ingestion and bump. Calculate initial expiry from a known original posting date unless more recently confirmed; an undated third-party vacancy needs dated confirmation before publication. Detect exact source duplicates, suggest fuzzy matches by society, price, room type and date. Curator resolves candidates and broker/scam flags. Third-party sharing requires an actual post with a way to reach the poster, or recorded poster permission for a specific handle. A group homepage fails verification. Recheck on reports and in curator maintenance; revoke/hide immediately when the last usable path is lost. Public DTOs omit original screenshots, private notes, pipeline status and raw copied contacts. Use a private bucket. Expose owner-scoped listing and download through authenticated handlers; direct client Storage SELECT and signing are denied even to the uploader. Validate session, manifest ownership, expiry and deletion before fetching the exact object server-side. Curator status grants no storage override, signed URL, image copy or source-object key. Extraction applies the same manifest check under the validated owner's authorization. Curators submitting their own intake images use the same owner policy.

**Slice 6 attachment cleanup.** Supabase Cron (`pg_cron` + `pg_net`) invokes the `cleanup-imports` Edge Function daily at 02:00 UTC. Record expires_at and deleted_at on the attachment manifest. Require both owner identity and an unexpired, undeleted manifest for authenticated reads, including extraction. Disable client creation of bearer download URLs; serve owner downloads through an authenticated handler that checks the manifest on each request with no shared caching. This cutoff governs future downloads. Use the Storage API for physical removal. Store the invocation secret in Vault and validate it server-side. Slice 4 registers an immutable owner/key reservation and expiry before upload. Storage INSERT requires that exact live reservation; forbid overwrite or key reuse. Mark deletion/expiry first to close uploads. Retain tombstones and reconcile late/in-flight uploads against them on cleanup reruns so a late upload after an absent-object response is still removed. Keep a durable cleanup record independent of the hunt row so owner deletion can enqueue immediate removal. The worker claims bounded batches of due keys using a recoverable lease, calls the Supabase Storage API (`remove`), and clears the application reference only on confirmed deletion or confirmed absence. Retry transient or ambiguous outcomes. Never issue SQL deletes against `storage.objects`. Cleanup needs no image download. Log counts and oldest overdue age. [Supabase scheduled functions](https://supabase.com/docs/guides/functions/schedule-functions) · [Storage deletion](https://supabase.com/docs/guides/storage/management/delete-objects)

**Slice 7 waitlist protocol.** Browser posts to same-origin `/api/waitlist` on Cloudflare Pages. Read the edge-supplied `CF-Connecting-IP` on direct visitor requests; reject a missing trusted address in production and ignore client-supplied forwarding chains. HMAC the canonical IP with a server secret. Use the digest in an atomic database counter (pilot default five submissions per 15-minute fixed window, including duplicates). Enforce at the intake boundary before contact insertion; return 429 with Retry-After when limited, and fail closed if the limiter is unavailable. Expire counters after their window. Restrict RPC execution to the server role and revoke table writes and RPC execution from PUBLIC, anon and authenticated roles. Trim and lowercase email or normalize a valid phone to E.164 (default country India); require exactly one. INSERT ON CONFLICT DO NOTHING on the normalized contact key; never overwrite a previous submission anonymously. Return the same success for a duplicate. [Cloudflare visitor IP header](https://developers.cloudflare.com/fundamentals/reference/http-headers/)

## 4. Screens and UX

| Route | Main action and states |
|---|---|
| / | Office selector, category tabs, cost and deal-breaker filters, synchronized cards/price pins. Desktop split screen, mobile map with bottom sheet. On tile failure keep cards and filters, show retry. Empty results offer clear filters. |
| /listing/:id, /place/:id | Costs and basis, availability, provenance/freshness, commute and local POIs, Save, contact action and report menu. Removed/expired detail offers return to search. |
| /choose, /auth/callback | Card paths for seeker or tenant; save whitelisted pending action and internal return route in session storage. After login execute idempotently; cancellation leaves browsing available. |
| /hunt, /hunt/:id, /import | Private status list and map, comparison, notes, date; editor accepts paste, upload or camera. Save draft before extraction. Display unknowns and editable pin. Offer Share from a saved item with a public-field preview, explicit consent, optional reviewer-only contact and clear private/pending/approved/needs-changes states. Resubmission targets the existing review request. |
| /post, /requests | Tenant reviews autofill and contact method then publishes. The tenant inbox offers accept/decline. A seeker reopening detail sees their request state and can reveal the chosen handle after acceptance. |
| /curator | Start curator-owned intake from text or a screenshot via the import editor; retain provenance, screen the draft and send it through the same publication gate. For existing vacancies, an owner or authorized curator can bump visibility without renewing expiry, or reconfirm availability with a dated record and refresh expiry. Submitted public preview, provenance, duplicates, flags, permissions, takedowns and expiry. Restricted role, audited decisions. |
| /owners | Top-nav Coming Soon form, accessible errors and generic success state. |

## 5. Guardrails

Build only F-001 through F-007. No public solo-hunter profiles, compatibility scoring, other public cities, monetization, owner dashboard, advanced POI filters or social scraping. Keep public reads independent of sign-in and the basemap. Preserve data-source attribution. Disable provider calls in CI. Check operating limits before the demo, including a live sign-in and a permissioned import after Supabase idle periods. Evidence entries must distinguish planned tests from observed results.

## Stage: MVP

**Stage status:** Reviewed  
**Scope:** F-001 through F-007 and NFR-001 through NFR-005.

### Build slices

#### Slice 0 — Walking skeleton

- **Covers:** Foundational harness for NFR-005; behavior delivered in Slice 1.
- **Parallelizable:** No. Run first.
- **Files:** `package.json`, `package-lock.json`, `vite.config.ts`, `src/main.tsx`, `src/App.tsx`, `supabase/config.toml`, `.env.example`, `tests/smoke/boot.spec.ts`.
- **Logic and exit checks:** Require a reachable local container engine first; verify Supabase starts and reports healthy local services. Boot the empty shell with local configuration. Supply env validation, history fallback and test runners. Exercise build, types, lint, one unit test and a browser reload.
- **Tests to write:** Boot, reload and toolchain checks above.

#### Slice 1 — Anonymous map and costs

- **Covers:** F-001-FR1, F-001-FR2, F-001-FR3, F-003-FR1, F-003-FR2, F-003-FR3, NFR-001, NFR-005
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/discover/`, `src/domain/costs.ts`, `supabase/migrations/001_catalog.sql`, `supabase/seed.sql`, `tests/discover/`.
- **Logic and exit checks:** Create cities, localities, property/listing relationships and minimal contact_paths (listing FK, kind, active/verified state and revocation). The stable public projection requires an active verified path for a vacancy and handles OSM property-only markers separately. Freeze discover arguments and response keys with contract fixtures for an active, revoked, uncontactable and property-only record. Deliver the public catalog RPC, demo fixtures, filters, selection, map fallback and cost breakdown. Test out-of-order requests, unknown values, pagination and tile failures.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 2 — Private shortlist and manual tracker

- **Covers:** F-003-FR3, F-004-FR1, F-004-FR2, F-004-FR3, F-004-FR4, NFR-001, NFR-002
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/auth/`, `src/hunt/`, `supabase/migrations/002_hunt.sql`, `tests/hunt/`.
- **Logic and exit checks:** Sign in, resume save intent, create private leads with manual pins anywhere, update status, notes and visits, compare snapshots. Test owner isolation and snapshot survival for both vacancy and property saves.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 3 — Office and POI context

- **Covers:** F-002-FR1, F-002-FR2, F-002-FR3, F-002-FR4, NFR-004
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `scripts/refresh-commutes.ts`, `scripts/import-pois.ts`, `src/commute/`, `supabase/migrations/003_geo.sql`, `tests/commute/`.
- **Logic and exit checks:** Seed office entrances and locality aliases, load Pune POIs, publish complete versioned matrices and load commute/POI enrichment separately by visible IDs; reuse Slice 1 cities/localities and the discovery contract. Test unreachable cells, custom pin and unsupported peak estimates.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 4 — AI import review

- **Covers:** F-004-FR1, F-004-FR2, NFR-002, NFR-003
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/import/`, `supabase/functions/extract/index.ts`, `supabase/functions/attachment/index.ts`,  `supabase/migrations/004_import.sql`, `tests/import/`.
- **Logic and exit checks:** Implement private uploads, quotas, extraction and correction. Register the attachment cleanup manifest before upload. Exercise failure/manual recovery, board GPS denial, repeated submissions and extraction attempts after another user guesses a draft ID.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 5 — Tenant posts and contact

- **Covers:** F-005-FR1, F-005-FR2, NFR-001
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/post/`, `src/connect/`, `supabase/migrations/005_tenant.sql`, `tests/connect/`.
- **Logic and exit checks:** Reuse import review. Deliver own-room publication, authenticated inbox and transactional contact decisions. Test owner-only decisions, seeker-only reveals, actor mismatch and concurrent duplicate taps.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 6 — Curated supply and lifecycle

- **Covers:** F-006-FR1, F-006-FR2, F-006-FR3, F-006-FR4, F-006-FR5, NFR-002
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/curation/`, `scripts/import-pgs.ts`, `supabase/migrations/006_supply.sql`, `supabase/functions/cleanup-imports/index.ts`, `tests/cleanup/`, `tests/curation/`.
- **Logic and exit checks:** Seed real attributed PG places, moderate opt-in snapshots, verify contact paths, handle takedowns, expiry and attachment cleanup. Install and verify the scheduled cleanup trigger. Test unreserved writes, overwrite rejection, logical expiry before physical removal and a late upload racing cleanup. Extend contact_paths with permission evidence and moderation history behind the existing public projection. Replay Slice 1 contract fixtures. Test curator denial of list/read/sign operations on hunter uploads before and after sharing; test authorized cleanup invocation, expiry boundary, repeat runs, partial failure/retry and survival of notes.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

#### Slice 7 — Waitlist and release journey

- **Covers:** F-007-FR1
- **Parallelizable:** No. Build in order; each slice extends the integrated app and migration history.
- **Files:** `src/waitlist/`, `functions/api/waitlist.ts`, `tests/waitlist/`, `supabase/migrations/007_waitlist.sql`, `tests/smoke/pune-hunt.spec.ts`, `CODEX-EVIDENCE.md`.
- **Logic and exit checks:** Test normalized contact deduplication under concurrent submissions, 429/window reset, client header handling and denied direct database writes. Ship the public waitlist then run the full EON IT Park scenario with desktop/mobile and two accounts. Record observed results and evidence after execution.
- **Tests to write:** Implement the unit, integration and smoke cases assigned to this slice in the matrix below.

### Verification matrix

| Requirement | Slice | Check type | Acceptance evidence to collect |
|---|---|---|---|
| F-001-FR1 | 1 | Runtime smoke | Desktop tabs and mobile sheet show Pune rooms, flats and PGs anonymously. |
| F-001-FR2 | 1 | Integration + runtime smoke | Pan then quickly change a filter; late responses never restore stale cards or pins. Across pages all matching pins remain represented. |
| F-001-FR3 | 1 | Unit + runtime smoke | Society-level and locality-only fixtures display the correct precision in both card and pin detail. |
| F-002-FR1 | 3 | Runtime smoke | Select each seeded entrance, then a custom pin. Only one destination is active. |
| F-002-FR2 | 3 | Integration | Known pair returns separate car and motorcycle times; custom pin returns labelled straight-line distance. |
| F-002-FR3 | 3 | Unit + integration | Peak with matching evidence and time band appears; missing, stale or wrong-mode evidence yields unavailable. |
| F-002-FR4 | 3 | Integration + runtime smoke | Fixture POIs for each category show on detail with metric straight-line distances; no POI filter is offered. |
| F-003-FR1 | 1 | Integration | Exercise rent, category, BHK/sharing, gender, furnishing, date and broker filters individually and in combination. |
| F-003-FR2 | 1 | Integration | Only confirmed matches pass each deal-breaker; vegetarian preferred does not pass vegetarian-only. |
| F-003-FR3 | 1, 2 | Unit + runtime smoke | Compare per-bed and whole-flat offers with included maintenance, known zero, unknown deposit and a charge due later. |
| F-004-FR1 | 2, 4 | Runtime smoke | Save a map listing and create three leads from paste, screenshot and board photo. |
| F-004-FR2 | 2, 4 | Integration + runtime smoke | Edit extraction, deny GPS, drop a manual pin, simulate quota and vision failure; draft survives reload and manual save. Simulate crashes around dispatch and a late result after manual correction; assert no silent second charge or overwritten edit. |
| F-004-FR3 | 2 | Integration + runtime smoke | Add notes and visit date, compare two private items; another user cannot access either. |
| F-004-FR4 | 2 | Integration | Exercise all six statuses and remove a linked public vacancy; snapshot and notes persist. |
| F-005-FR1 | 5 | Runtime smoke | Time a straightforward authenticated paste/review/publish using the roughly 20-second target; verify price, pin and zero brokerage. |
| F-005-FR2 | 5 | Integration | Race duplicate requests; accept and decline with separate seekers. Only accepted seeker gets selected handle. Replays do not create new requests. |
| F-006-FR1 | 6 | Integration + runtime smoke | Repeat OSM seed; open and save a place with unknown availability; add then expire a vacancy and check marker substitution and stable saved place identity. |
| F-006-FR2 | 6 | Integration | Intake paste/image with missing date, suspected duplicate and broker/scam signal; reviewer sees evidence before deciding. |
| F-006-FR3 | 6 | Integration | Private save creates no share; approved publication contains only previewed fields, including under double-submit. |
| F-006-FR4 | 6 | Integration | Queue dead/group-home URLs and unverified contacts; publish a verified specific link or permissioned contact; losing final path hides listing. |
| F-006-FR5 | 6 | Integration + runtime smoke | Advance clock to expiry; verify only a dated reconfirmation renews it and a bump preserves the expiry. File all three reports and exercise curator resolution. |
| F-007-FR1 | 7 | Integration + runtime smoke | Open owner CTA anonymously, submit city/type plus email or phone, reject invalid input; anonymous users cannot read entries. |
| NFR-001 | 1, 2, 5 | Runtime smoke | Browse filters/commute signed out; save/connect/post each survives path selection and login, including cancellation and retry. |
| NFR-002 | 2, 4, 6 | Integration | Owner, another hunter, curator and guest attempt direct REST, RPC and object access by known IDs before and after sharing, expiry and owner deletion. Even the owner loses access after expiry/deletion, including before physical purge. |
| NFR-003 | 4 | Unit + runtime smoke | Inspect actual uploaded dimensions, MIME, bytes and model input; read small rent/phone digits in permissioned fixtures. |
| NFR-004 | 3 | Integration | Disable provider/network credentials during browsing; cached commute still works on pan, filter and detail. |
| NFR-005 | 1 | Runtime smoke | Block tile/style requests and simulate unavailable WebGL; initial cards, filters and detail remain usable. |

**Release smoke.** Browse EON IT Park anonymously, select no smoking and attached washroom, inspect both baselines, save through login, import a permissioned WhatsApp lead, correct its charge basis and compare costs. Use a second account to prove record and image isolation. Attempt a share without a usable contact path and verify it remains off the public map. For the pilot, compare a permissioned screenshot and street-board photo against their compressed versions, check extracted rent and phone digits by hand, and record aggregate errors, billed tokens and cost per usable extraction. Use redacted evidence only. Record command output, observed outcome and a redacted screenshot or commit reference in CODEX-EVIDENCE.md.
