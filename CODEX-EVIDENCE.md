# GharJanaHai Codex Evidence Pack

## Submission overview

**Build with Codex: One-Month Challenge** · GeeksforGeeks × OpenAI

**Project** · GharJanaHai, a six-city Indian flat, room, and PG rental discovery platform

- **Live app** · [gharjanahai.com](https://gharjanahai.com)
- **Repository** · [lightninGod100/GharJanaHai](https://github.com/lightninGod100/GharJanaHai)
- **Build window** · 2026-12-07 through 2026-12-30

| Repository and platform scale | Verified at submission |
| --- | --- |
| Git commits | 176 through [`c0a5659`](https://github.com/lightninGod100/GharJanaHai/commit/c0a5659) |
| PostgreSQL/PostGIS migrations | 152 tracked SQL migration files |
| Supabase Edge Functions | 8 tracked function entry points |
| Vitest unit and integration test files | 51 |
| Playwright Chromium E2E spec files | 39 |
| Public cities | Pune, Bengaluru, Hyderabad, Mumbai, Chennai, and Delhi NCR |

The production app's anonymous `city_summary` RPC returned public enablement and nonzero live inventory for all six cities. Test and migration counts are Git inventory at the submission revision. Recorded test outcomes and rollout checks appear in the engineering log.

## Verified Codex telemetry summary

The ledger preserves sessions 1–188 and adds only sessions starting after 2026-12-29 22:13 IST from the latest export. Earlier sessions can rotate out of local archives. The first and last recorded session starts were 2026-12-07 21:32 IST and 2026-12-30 12:47 IST. Cached input is included in input tokens, and reasoning output is included in output tokens.

| Measure | Recorded total |
| --- | --- |
| Codex sessions | 199 |
| Active Codex execution time | 25.99 hours (1,559.50 minutes) |
| Turns | 296 |
| Assistant responses | 947 |
| Total tokens | 671,671,782 |
| Input tokens | 668,970,178 |
| Cached input tokens | 651,769,917 (97.4% input cache hit) |
| Output tokens | 2,701,604 |
| Reasoning output tokens | 486,625 |

### Models and reasoning effort breakdown

| Model and effort | Sessions |
| --- | ---: |
| `gpt-6.2-sol (medium)` | 168 |
| `gpt-6.2-sol (low)` | 11 |
| `gpt-6.3-astra (medium)` | 18 |
| `gpt-6.2-astra (medium)` | 1 |
| `gpt-6.3-astra (low)` | 1 |

### Codex capabilities and tool usage

| Recorded tool | Calls | Role in the workflow |
| --- | ---: | --- |
| `exec` | 5,890 | Ran shell commands, inspected Git and source files, applied local edits, and launched checks. |
| `wait` | 1,222 | Collected results from longer-running commands. |
| `wait_agent` | 103 | Waited for delegated implementation, design, or review results. |
| `send_message` | 74 | Shared evidence and findings between delegated sessions. |
| `followup_task` | 11 | Requested targeted revisions and verification. |
| `sleep` | 8 | Paused between checks. |
| `spawn_agent` | 7 | Started delegated work. |
| `list_agents` | 3 | Checked the state of delegated work. |
| `request_user_input_async` | 1 | Requested user input during a session. |
| `list_agent_models` | 1 | Checked available agent models. |

| Engineering capability | Evidence in the project |
| --- | --- |
| Shell execution | Inspected Git history and diffs and ran TypeScript, ESLint, Vite, and targeted Vitest tests. |
| Database replay | Replayed migrations on disposable PostgreSQL 17.5 with PostGIS 3.5.3 and exercised grants, idempotency, and rollback-only fixtures. |
| Chromium verification | Used Playwright for listing, curator, and renter flows and checked responsive behavior at 1440 px desktop and 390 px mobile. |
| Supabase CLI | Supported hosted migration and Edge Function deployment. The engineering log identifies participant and operator rollout actions. |
| Cloudflare Pages and R2 | Checked public catalog availability and sampled R2 cover references after rollout. |
| Repository instructions | [AGENTS.md](AGENTS.md) defined test-first verification, review handoffs, and the local-first frontend rollout. |

### Daily activity breakdown (IST)

Zero indicates a date with no sessions in the cumulative ledger. The engineering log also includes milestones documented outside the ledger.

| Session start date (IST) | Recorded sessions |
| --- | ---: |
| 2026-12-07 | 1 |
| 2026-12-08 | 0 |
| 2026-12-09 | 0 |
| 2026-12-10 | 0 |
| 2026-12-11 | 0 |
| 2026-12-12 | 0 |
| 2026-12-13 | 0 |
| 2026-12-14 | 0 |
| 2026-12-15 | 0 |
| 2026-12-16 | 0 |
| 2026-12-17 | 0 |
| 2026-12-18 | 0 |
| 2026-12-19 | 0 |
| 2026-12-20 | 0 |
| 2026-12-21 | 6 |
| 2026-12-22 | 17 |
| 2026-12-23 | 19 |
| 2026-12-24 | 22 |
| 2026-12-25 | 11 |
| 2026-12-26 | 36 |
| 2026-12-27 | 15 |
| 2026-12-28 | 19 |
| 2026-12-29 | 46 |
| 2026-12-30 | 7 |

## Eight-stage lifecycle coverage

| Stage | Evidence and repository references |
| --- | --- |
| 1. Understand | Defined Indian rental problems around opaque deposits and brokerage, fake or stale posts, commute uncertainty, and broker spam. [Requirements](requirement.md) |
| 2. Plan | Ordered delivery in vertical slices with acceptance checks, a private schema behind scoped RPCs and row-level policies, and a shared solid-white UI system. [Implementation spec](implementation-spec.md) · [Product decisions](DESIGN-DECISIONS.md) · [UI design](design.md) · [Repository instructions](AGENTS.md) |
| 3. Build | Shipped six-city Explore with MapLibre, Geoapify road commutes and OpenStreetMap essentials, private My Hunt and AI Import, Buddies, and Chrome Capture v0.3.0. Ranked up to three R2 listing photos and added a fallback for sparse captures. Added or extended `/curator`, `/analytics`, shared `<ErrorState>`, and moderated user testimonials with ratings from 1 to 5 stars. [Explore](src/discover/Discovery.tsx) · [MapLibre](src/discover/DiscoveryMap.tsx) · [Commutes](src/commute/Office.tsx) · [My Hunt](src/hunt/Hunt.tsx) · [AI Import](src/import/Import.tsx) · [Buddies](src/buddies/BuddiesPage.tsx) · [Chrome Capture](tools/fb-capture-extension/README.md) · [Photo ranking](supabase/migrations/20261223110000_multi_ingested_photos.sql) · [Photo fallback](supabase/migrations/20261228040000_chrome_photo_backfill_and_health_alerts.sql) · [Curator](src/curation/Queue.tsx) · [Analytics](src/analytics/Dashboard.tsx) · [ErrorState](src/components/ui/ErrorState.tsx) · [Testimonials](src/home/Testimonials.tsx) |
| 4. Test | 51 Vitest unit and integration test files and 39 Chromium E2E specs. Warm `public.discover` pagination took 24–35 ms on 3,500 listings. Focused Playwright checks covered 1440 px desktop and 390 px mobile. Disposable PostgreSQL 17/PostGIS replays checked schema changes, role grants, and behavior with rollback-only fixtures. [Acceptance matrix](ACCEPTANCE-TESTS.md) · [Test corpus](tests) · [Playwright config](playwright.config.ts) · [Migration history](supabase/migrations) |
| 5. Review | Opus 5.6, Astra 6.3 and Neon reviewed frontend performance, database disk I/O and ingest costs. Independent `gpt-6.3-astra` reviews included the Hyd-102 dedupe and 48-hour ingest-wastage analysis, plus an error-screen audit. Follow-up SQL replaced a volatile call in the photo-input view with a read-only join and optimized the photo backfill. The recorded review benchmark reported a drop from 8.9 s to under 10 ms. [Hyd-102 and BHK dedupe](supabase/migrations/20261228020000_dedupe_unpublished_bhk_and_hyd_aliases.sql) · [Error-screen checks](tests/recovery/error-states.spec.ts) · [View fix](supabase/migrations/20261228050000_fix_chrome_photo_inputs_view.sql) · [Backfill optimization](supabase/migrations/20261228060000_optimize_chrome_photo_backfill_and_health.sql) |
| 6. Document | Recorded setup and feature coverage, repository instructions, product and UI decisions, lessons, acceptance criteria, and Codex evidence. [README](README.md) · [AGENTS](AGENTS.md) · [Design decisions](DESIGN-DECISIONS.md) · [Learning](LEARNING.md) · [UI design](design.md) · [Acceptance tests](ACCEPTANCE-TESTS.md) · [Evidence pack](CODEX-EVIDENCE.md) |
| 7. Ship | Cloudflare Pages serves `gharjanahai.com` and caches eligible anonymous RPCs at the edge, Cloudflare R2 stores ingested images in `gharjanahai-photos`, and hosted Supabase in Mumbai (`ap-south-1`) serves the six-city catalog. The submission revision contains 152 migrations and eight Edge Functions. [Live app](https://gharjanahai.com) · [Public city enablement](supabase/migrations/20261224030000_enable_mumbai_chennai_delhi_ncr_public.sql) · [Edge Functions](supabase/functions) · [R2 image handling](supabase/functions/_shared/ingested-photo.ts) |
| 8. Automate | Scheduled polling applies a six-hour cadence to eligible portal, Telegram, and Reddit sources. `pg_cron` runs `chrome_push_drain` every minute. Analytics and Channel ROI refresh independently on demand. Daily listing scans handle expiry and photo moderation, and Pipeline Health Alerts in `/analytics` show issue timestamps. [Poll cadence](supabase/migrations/20261228030000_set_automated_ingest_cadence_6h.sql) · [Drain schedule](supabase/migrations/20261230010000_restore_chrome_push_drain_1m.sql) · [Daily scan schedule](supabase/migrations/20261221010100_schedule_listing_quality.sql) · [Expiry lifecycle](supabase/migrations/20261221140000_expired_listing_lifecycle.sql) · [Alert timestamps](supabase/migrations/20261229010000_pipeline_health_alert_timestamps.sql) |

## Chronological engineering and verification log (Dec 30 → Dec 7)

The Dec 26–30 entries reference Git commits or recorded local verification. Earlier entries preserve the recorded test results, deployment status at the time, and related follow-ups.

### 2026-12-30 · Faster catalog, ingestion and operator dashboards

- **Database and ingest** (`e63f619`). Moving Analytics and Channel ROI to on-demand snapshots eliminated background rollup I/O and restored Channel ROI refreshes. The team removed 33 MB of unused or duplicate indexes, added partial indexes for cleanup, staggered maintenance jobs and removed redundant schedules. `city_summary_cache` serves city counts, `ingest_localities` reuses data in memory and `ingest_check_item` exits early when possible. [Ingest migration](supabase/migrations/20261229160000_ingest_maintenance_and_dedup.sql) · [City cache](supabase/migrations/20261229170000_city_summary_cache_and_cron.sql)
- **Public delivery** (`7a31a79`, `3f59da6`). [gharjanahai.com](https://gharjanahai.com) became the primary domain with a 301 redirect from `www`. R2 serves images through [photos.gharjanahai.com](https://photos.gharjanahai.com). Cloudflare caches eligible anonymous calls to `/api/public/[rpc]` at the edge. The proxy handles redirects manually.
- **Frontend waves 2 and 3**. Lazy loading routes and splitting Home, listing details, reviews and testimonials reduced entry CSS by 61.8% and entry JavaScript by 10.1%. `useFlatmates` now makes one RPC and Explore retries failed requests once (`retry: 1`). Local verification passed typecheck, build, 127 focused tests and Playwright checks at two widths. The homepage category migration ran twice on PostgreSQL 17.5.
- **Explore pagination** (`a5d8a06`). The [P2.1 read model](supabase/migrations/20261229190000_discover_catalog_facts.sql) precomputes catalog facts for `public.discover`. Warm page queries took 24–35 ms on 3,500 listings.
- **Sign-in and moderation**. Sign-in returns renters to the current page with `/` as fallback (`88674b0`). `/curator` loads only the active tab and requests 20 items per page through the optimized queue and count queries (`e379b21`).
- **Operations**. `/analytics` gained separate refresh controls for Analytics and Channel ROI (`b63a825`). `chrome_push_drain` returned to a one-minute cadence (`0a0674e`). The [Recent Activity RPCs](supabase/migrations/20261230020000_optimize_recent_activity_rpcs.sql), `dev_recent_push_batches` and `dev_recent_ingest_runs`, each ran in under 25 ms (`c0a5659`).

### 2026-12-29 · Performance audit, Explore, My Hunt and moderation

- Opus 5.6, Astra 6.3 and Neon reviewed performance across the frontend, ingestion and database, including disk I/O from scheduled work. Analytics and Channel ROI initially moved to three-hour intervals (`3a75588`) before the next day's switch to on-demand refreshes.
- Explore adopted a shared desktop width of 92%, capped at 1,380 px (`55918de`).

- Polished the Explore Cities dropdown. Reduced its desktop width from 330 px to 240 px, tightened mobile spacing, and made the panel solid white. Verified at 1440 px and 390 px. [ExploreControls.tsx](src/discover/ExploreControls.tsx) and [explore.css](src/discover/explore.css)
- Fixed Postgres `57014` statement timeouts in `homepage_listings` for Pune’s 3,279 published listings. Migrations `20261229080000`–`20261229100000` introduced a three-tier indexed query that fills up to `LIMIT 12` from featured, photo-first, then non-photo listings. Live checks returned HTTP 200 in all six cities and confirmed dev-featured Pune homes appeared first. [Indexed query](supabase/migrations/20261229100000_homepage_listings_indexed_short_circuit.sql)
- Audited Nearby Essentials in production with Astra 6.3 Medium. The `listing_commute_all_hubs` RPC returned HTTP 200 in all six cities. Coverage reached 97.7%–100% in Bengaluru, Hyderabad, Mumbai, Chennai, and Delhi NCR. Pune’s partial import was the sole data gap, with 166 POIs and 39.3% coverage.
- Changed the outer canvases for `:root`, `/listing/:id`, `/place/:id`, `/waitlist`, and `/auth/callback` from ivory to solid `#ffffff`. All subcomponent styles were preserved. [Base styles](src/base.css) · [Detail styles](src/discover/detail.css) · [Page styles](src/pages/pages.css) · [Auth styles](src/auth/choose.css)
- Added a curator approval gate for user posts. Submissions from `/post` and `/post-search` start in `pending_review` until curator approval. The separate **Room posts** and **Buddy posts** tabs in `/curator` show pending counts and provide Publish/Unpublish toggles, a City filter, an IST date picker, and ascending or descending date sorting. [Approval migration](supabase/migrations/20261229040000_user_post_curation_approval.sql) · [Publish toggle migration](supabase/migrations/20261229050000_curator_user_post_publish_toggle.sql) · [RoomPosts](src/curation/RoomPosts.tsx) · [BuddyPosts](src/curation/BuddyPosts.tsx) · [Queue](src/curation/Queue.tsx)
- Enabled signed-in users to permanently delete their own posted, pending, or unpublished rooms in `/requests` and unfinished AI Import drafts in `/import`, with contact revocation and media cleanup preserved. [Owner delete migration](supabase/migrations/20261229060000_user_delete_room_and_import_draft.sql) · [Requests](src/connect/Requests.tsx) · [Import](src/import/Import.tsx)
- Added a Homepage Feature toggle for dev and admin users to star and prioritize listings per city. The `homepage_listings` query sorts by `homepage_featured_at DESC` first, then applies the existing photo-first fallback order. [Homepage feature migration](supabase/migrations/20261229070000_dev_homepage_featured_listings.sql) · [DevFeatureHome](src/discover/DevFeatureHome.tsx) · [ExploreCard](src/discover/ExploreCard.tsx) · [ListingDetail](src/discover/ListingDetail.tsx)
- Audited all 424 pending requests flagged `rent_unconfirmed` with Astra 6.3 Medium. Fixed `sourceRentEvidence` Priorities 1–4 covering expense, appliance, total, area, deposit-comma, parking amenity, “your share,” and bundled-cost boundaries. All 985 unit tests passed, and the read-only replay found zero false positives. Deployed `ingest-poll` and `chrome-push`, then ran live `recheck_pending_ingest`. It scanned 639 requests, **published 19 to Explore**, and recorded zero failures. [Normalizer](supabase/functions/_shared/ingest/normalize.ts) · [Unit tests](tests/ingest/curation-reduction.unit.test.ts)
- Added user testimonial submission with 1–5 star ratings, a homepage rail for approved testimonials, and a moderation tab in `/curator`. Pipeline Health Alerts now display individual rows with timestamps. [Commit `c0a5659`](https://github.com/lightninGod100/GharJanaHai/commit/c0a5659) · [Testimonial browser spec](tests/testimonials/testimonials.spec.ts)
- Polished the testimonial modal. Removed the post-submit thank-you view, added an inline submit spinner and a 4-second timeout that shows "Please try again.", and guarded against stale responses. Reduced the modal width by 15% to 24.5rem. [Testimonial modal](src/components/TestimonialModal.tsx) · [Modal styles](src/components/TestimonialModal.css)
- Restored the BHK/RK tag to first priority in Explore cards, shortened "Brokerage applicable" to "Brokerage", and moved "Social media" to lowest priority. All 42 focused Vitest tests and the desktop and mobile Playwright checks passed. [Explore card](src/discover/ExploreCard.tsx) · [Vitest](src/discover/ExploreCard.test.ts) · [Playwright](tests/discover/explore.spec.ts)
- Added WhatsApp as a listing source to the roadmap. [Section 7](add_on.md#7-whatsapp-as-a-source-for-listings)

- Added Airbnb-style progressive map pins. Non-overlapping price pills are capped at 4 per area and 40 per viewport at city zoom, 8 per area and 60 per viewport at neighborhood zoom, and 100 per viewport at street zoom. Remaining listings render as dots in a GPU-rendered WebGL `circle` layer. Hovering over a dot promotes it to a price pill, and clicking selects the listing. Verified with typecheck, build, 8 unit tests, 3 Playwright checks, and a Chromium smoke check. [Map](src/discover/DiscoveryMap.tsx) · [Pin layout](src/discover/mapPins.ts) · [Pin tests](src/discover/mapPins.test.ts)
- Updated `/hunt`, `/hunt/new`, and `/hunt/:id` to a solid `#ffffff` canvas with matching white cards and dialogs, light slate inset cost summaries, stronger input borders, and preserved brand accents. Verified with typecheck, build, cost unit tests, and 4 focused Playwright checks across 390 px and 1440 px viewports. [Hunt styles](src/hunt/hunt.css) · [Dialog styles](src/hunt/manual-lead-modal.css) · [Playwright](tests/hunt/hunt-ui.spec.ts) · [UI design](design.md)
- Re-imported Pune OpenStreetMap POIs with `import-pois.ts`. The importer fetched all 24 Overpass slices across six categories and imported 1,404 POIs into production Supabase. Pune Nearby Essentials listing coverage rose from 39.3% (17/90 localities covered) to **99.7%** (3,266/3,277 listings across 89/90 localities). All six cities now have 97.7%–100% listing coverage. [POI importer](scripts/import-pois.ts)
- Fixed false `rent_unconfirmed` holds by excluding furniture resale prices and prioritizing a single explicit `Rent:` amount. In Waterwoods, the parser now picks up ₹21,750 rent alongside a separate 30K furniture resale price. All 1,003 ingest unit tests passed, and replay found zero false positives. Deployed `ingest-poll` and `chrome-push`, then ran live `recheck_pending_ingest`. It scanned 695 requests, **published 7**, and recorded zero failures. [Commit `c0839ff`](https://github.com/lightninGod100/GharJanaHai/commit/c0839ff) · [Normalizer](supabase/functions/_shared/ingest/normalize.ts) · [Unit tests](tests/ingest/curation-reduction.unit.test.ts)
- Added a **Refresh data** button beside the freshness pill on `/analytics`. The dev-only `dev_refresh_analytics()` RPC shares the hourly cron lock and sets a 60-second `statement_timeout`. The button reloads the snapshot, Pipeline Health Alerts, Capture Pushes, Automated Polls, and Channel ROI. All 16 Playwright tests passed. [Refresh RPC](supabase/migrations/20261229110000_dev_refresh_analytics_rpc.sql) · [Timeout](supabase/migrations/20261229120000_dev_refresh_analytics_timeout.sql) · [Dashboard](src/analytics/Dashboard.tsx)
- Polished the Honest charges section in Post a Room. Monthly rent, Maintenance, Security deposit, One-time setup, and Brokerage start empty with `placeholder="0"` and accept only digits (`0–9`). Removed the `Not quoted` and `₹0` pills. Users can edit the brokerage amount, and the server sets `is_broker`. All 13 Playwright tests and the local Postgres brokerage test passed. [Brokerage migration](supabase/migrations/20261229130000_publish_room_allow_brokerage_amount.sql) · [Post a Room](src/post/PostRoom.tsx)
- Compacted desktop Explore by about 10% after consulting Astra 6.3 Medium. The Navbar, filters, chips, results grid, and skeletons share `--explore-rail-width: min(92%, 1380px)`. Cards use 3:2 photos and tighter card and ledger spacing. Fixed the 1280px breakpoint in the 4→3→2→1 column layout. All six rail geometry checks, typecheck, and build passed. [Rail styles](src/base.css) · [Explore styles](src/discover/explore.css) · [Playwright](tests/layout/navbar-rail-alignment.spec.ts)

### 2026-12-28 · Ingest corrections, photo coverage, and recovery states

- Corrected Hyd-102 rent, office, and title handling, made dedupe BHK-aware for unpublished candidates, and added Hyderabad locality aliases. Wastage follow-up seeded missing localities, fixed rent, sector, and gate parsers, and added extraction diagnostics and an OpenAI retry. [Commit `60840c0`](https://github.com/lightninGod100/GharJanaHai/commit/60840c0) · [Commit `512e8bd`](https://github.com/lightninGod100/GharJanaHai/commit/512e8bd)
- Applied a six-hour cadence to portal, Telegram, and Reddit sources. Aligned shared page rails with the homepage and added reusable error states, photo fallback and backfill, and Pipeline Health Alerts. [Commit `d550323`](https://github.com/lightninGod100/GharJanaHai/commit/d550323) · [Commit `c92672d`](https://github.com/lightninGod100/GharJanaHai/commit/c92672d) · [Commit `86b40cb`](https://github.com/lightninGod100/GharJanaHai/commit/86b40cb)

### 2026-12-27 · Ingest performance and Explore layout

- Added 1024-bit trigram fingerprints, a 15-minute in-isolate locality cache, a 10-second check/save timeout, and a three-permit semaphore. Removed an unused similarity-threshold setting from the optimization migration. [Commit `c72a29c`](https://github.com/lightninGod100/GharJanaHai/commit/c72a29c) · [Commit `bceeaf7`](https://github.com/lightninGod100/GharJanaHai/commit/bceeaf7) · [Commit `57535b8`](https://github.com/lightninGod100/GharJanaHai/commit/57535b8)
- Refined rent evidence and mismatch handling and classified existing-room flatmate offers as rental offers. Added city listing cards in Analytics, a two-row mobile Explore filter bar, and solid-white backgrounds on several routes. [Commit `70995f6`](https://github.com/lightninGod100/GharJanaHai/commit/70995f6) · [Commit `25c1cc0`](https://github.com/lightninGod100/GharJanaHai/commit/25c1cc0) · [Commit `70ab38f`](https://github.com/lightninGod100/GharJanaHai/commit/70ab38f) · [Commit `7787b47`](https://github.com/lightninGod100/GharJanaHai/commit/7787b47) · [Commit `4868afa`](https://github.com/lightninGod100/GharJanaHai/commit/4868afa)

### 2026-12-26 · Buddies, homepage actions, and extraction routing

- Shipped the four-column Buddies redesign with scroll pagination, skeletons, and 12 shared portraits. Updated homepage buddy cards, wired the Featured Homes favorite action to the existing save flow, and polished Support, FAQ, and navigation. [Commit `ffd6957`](https://github.com/lightninGod100/GharJanaHai/commit/ffd6957) · [Commit `fcd8739`](https://github.com/lightninGod100/GharJanaHai/commit/fcd8739) · [Commit `a3807ef`](https://github.com/lightninGod100/GharJanaHai/commit/a3807ef) · [Commit `efc5d25`](https://github.com/lightninGod100/GharJanaHai/commit/efc5d25)
- Routed ingest text extraction to DeepSeek V4.1 Flash via OpenCode Go. [Commit `62588b6`](https://github.com/lightninGod100/GharJanaHai/commit/62588b6)

### 2026-12-25 Reddit feed capture

- Chrome Capture uses Reddit's DOM body when available. For title-only cards, it fetches the same-origin post JSON and adds the full selftext, gallery and preview photos, direct image URLs, and the exact UTC creation timestamp. Requests run one at a time with at least 350 ms between requests. HTTP 429 stops detail requests for the current page, and failed requests leave the feed capture available. Send waits for the detail worker.
- `node --check tools/fb-capture-extension/content.js` and `npx eslint tools/fb-capture-extension/content.js tests/ingest/fb-capture-extension.spec.ts` passed. `npx playwright test tests/ingest/fb-capture-extension.spec.ts --workers=1` passed all 44 Chromium tests in 26.7 seconds. Four added tests used mocked Reddit responses to verify hydration before send, photos and timestamp, duplicate prevention, DOM body reuse, request pacing, and 429 and network failure fallback. They recorded zero extension console errors and zero uncaught page errors. Verification was local.

### 2026-12-24 Mumbai, Chennai and Delhi NCR public discovery

- Added three city configs with exact seed bounds, 20 seeded locality suggestions and ten grouped office hubs each. Home renders the shared featured carousels for enabled cities, and Home and Explore translate Delhi NCR's public summary slug to the canonical route. Analytics and curation filters use the shared registry. Account and submission copy reflect six-city coverage.
- Disposable PostgreSQL/PostGIS replayed 103 prior migrations with fixtures for Supabase platform services. Two applications of the enablement migration produced the same flags, with precisely the three expansion cities changing. Anonymous calls verified counts, discovery, listing details and all 30 expansion hubs with local listings.
- TypeScript, the production build, changed-file ESLint, 62 focused Vitest tests and both hosted Dev Chromium checks passed. Two additional Chromium checks against the disposable database verified all three live carousels, detail previews and logo dismissal, live counts, and city navigation. Both environments passed at 1440 and 390 px with zero console or page errors and 0px horizontal overflow. The hosted run also verified the waitlist path, direct Explore routing, and the buddies anchor. Focused regression runs passed six Home, three Account, two Hyderabad, and two Channel ROI checks. Full ESLint reported the existing `no-useless-escape` at `supabase/functions/_shared/ingest/richness.ts:28`. Vite reported its existing chunk-size warning.
- Read-only production samples of 24 cards per city showed complete road commute baselines for 19 Pune, 24 Bengaluru and 24 Hyderabad cards. Nearby POIs were returned for 9, 24 and 24 cards respectively. The linked backend already has the expansion seed and source migrations. The public enablement migration and this frontend batch are local.
- W1 hides a Featured homes section when its catalog query succeeds with zero eligible cards. Fetch errors remain visible, and Home waits for the Featured queries before aligning `/#buddies`. The Chennai regression exercised a simulated Live flag with an empty, read-only hosted Dev catalog response. It failed on the empty section assertion at 1440 and 390 px before the fix and passed at both widths afterward. All 10 Chromium tests passed across [home.spec.ts](tests/homepage/home.spec.ts) and [expansion-cities.spec.ts](tests/discover/expansion-cities.spec.ts). `npx tsc --noEmit`, `npm run build`, ESLint on the four changed TS/TSX files, and all 63 focused Vitest tests across `cities.test.ts`, `catalog.test.ts`, and `waitlist-city.test.ts` passed. Vite reported chunks over 500 kB.

### 2026-12-24 Ingest resilience and Chennai locality coverage

- Chrome capture re-pushes reset failed inbox items and can replace a failed extraction in place. OpenAI 429s, 5xx responses, and transport timeouts defer for 15 minutes without consuming an attempt during the first 24 hours. Ingest diagnostics retain HTTP status, provider error code and type, and the failed RPC. The Chrome extension clears batches that receive HTTP 202, reports permanent capture rejections, and retains unconfirmed batches for retry.
- Added 11 Chennai locality pins and seven aliases. Bengaluru's MG Road alias is now Ashok Nagar Bengaluru. The six-city SQL check found zero normalized cross-city collisions. Flat share posts pass prefilter and source-backed available-room offers can override a seeker classification. Dashboard, activity and Channel ROI counts separate system failures from content waste.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 105 migrations using local Supabase service fixtures. The final migration applied twice again and five focused rollback-only SQL scripts passed. The indexed plan for a 1,383-character near-duplicate over 20,001 fixture rows took 24.477 ms and the RPC took 34.189 ms in that run. A separate nested auto_explain run confirmed the function used a Bitmap Index Scan on ingest_items_norm_text_trgm.
- `npx tsc --noEmit`, `npm run build`, changed-file ESLint, the extension syntax check and whitespace checks passed. All 365 focused Vitest tests and 49 Chromium tests passed. Analytics measured 0 px horizontal overflow at 1440 px and 390 px. Vite reported its existing chunk-size warning. This bundle is local and uncommitted for audit.

#### Ingest resilience audit fixes

- B1 requires source-backed rent and either explicit rent wording or possession evidence before overriding a seeker classification. Budget, joint search, housing-seeker phrases, and conditional availability requests veto the override. The `intent_overridden` flag sends eligible offers to curator review and blocks automatic publication.
- B2 loads `pg_trgm` before setting its function-level threshold and removes the duplicate provider deferral condition. PostgreSQL 17.5 with PostGIS 3.5.3 applied 104 prerequisites with local Supabase service fixtures. A fresh non-superuser `postgres` session reproduced the permission error without the preload. The fixed migration passed twice in fresh non-superuser sessions, and all five rollback-only ingest and analytics SQL scripts passed.
- W1 stops scheduling Chrome drain work on a retryable provider failure and releases remaining claims for a later tick. Each eight-item outage fixture used one reservation and one provider call on HTTP 429 and 503.
- `npx tsc --noEmit`, `npm run build`, changed-file ESLint and whitespace checks passed. All 252 focused Vitest tests passed across two files, including 13 flatmate intent cases and two drain outage cases. Vite reported its existing chunk-size warning. The audit fixes are uncommitted.

- **Facebook capture crash fix (2026-12-24).** Facebook metadata rekeying prunes stale text-index entries, and capture ignores a text match whose post has been removed. Chromium reproduced the `captureGroup` TypeError before the fix and verified identical-text recapture after permalink withdrawal, a successful send, and Clear with zero page errors after the fix. All 40 extension Playwright tests, changed-file ESLint, and the extension syntax check passed.

### 2026-12-24 Chennai locality and fuzzy duplicate guard

- Added five Chennai pins within the configured bounds and the Semmencheri and Thiruvanmayur aliases. The six-city catalog check counted zero normalized cross-city collisions. Chennai has no bare OMR label. [Nesapakkam](https://mapcarta.com/15277338), [Manimangalam](https://mapcarta.com/14873100), [Mandavelli](https://mapcarta.com/N247677647), [Puzhuthivakkam](https://mapcarta.com/N280518793), [Kellys](https://mapcarta.com/N384508835).
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 106 migrations using local fixtures for Supabase platform services. Fresh non-superuser `postgres` sessions applied the final migration twice. The first application inserted five rows and updated two. The second inserted and updated zero rows and produced the same Chennai catalog and duplicate RPC definition.
- A genuine near-duplicate matched at 0.985748 similarity. The distinct Anna Nagar and Saidapet PG offers stayed separate at 0.918552, and female-only and male-only beds stayed separate at 0.978417. Rollback-only checks also verified independent rent and locality conflicts, equivalent rent formats and locality aliases, unchanged exact text hashes, shared phone cluster counting, and fallback to a compatible fuzzy candidate.
- On 20,001 fixture rows, `EXPLAIN ANALYZE` used the trigram GIN index and reported 1.415 ms. Nested `auto_explain` confirmed a Bitmap Index Scan on `ingest_items_norm_text_trgm` inside the RPC. The existing ingest resilience and Chrome push drain SQL suites also passed.
- `npx tsc --noEmit`, ESLint on both changed TypeScript files, and 304 focused Vitest tests across three files passed. The unit tests covered co-living and sharing offers, sale and unrelated content exclusions, and Chennai seeker routing.

### 2026-12-24 Housing Bangalore Telegram ingestion

- Added an enabled Bengaluru pull source with a 30-minute cadence. The public preview returned HTTP 200 and contained 20 unique HousingBangalore post IDs. The poller fetched the configured preview and rejected missing or Pune claims for this source. Both legacy Telegram sources continued to claim Pune.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 107 migrations as non-superuser `postgres` with local Supabase service fixtures. Two further applications of `20261224060000` in fresh non-superuser sessions preserved all three source rows, the Channel ROI dimension, and function definitions, owners and grants.
- Five rollback-only SQL suites passed, covering the new Telegram source, existing Channel ROI, Chennai fuzzy deduplication, ingest resilience and Chrome push drain. The Telegram suite verified all three claims, city-scoped exact-text and fuzzy checks, exact post URL deduplication, Bengaluru source-dated rechecks, private access grants, and Telegram attribution in Analytics and the Channel ROI RPC. The dedicated Telegram filter in the Channel ROI UI remains outside this backend change.
- All 309 focused Vitest tests passed across three files, including five Telegram routing cases. TypeScript, changed-file ESLint and whitespace checks passed. The patch is local and uncommitted.

#### Six-city ingest throughput and rental coverage (2026-12-24)

- Codex capped scheduled claims at three sources in oldest-first order, switched the poll to every ten minutes, and excluded expired runs with persisted progress from the auto-pause counter. The migration added 87 representative pins and updated aliases on 26 existing localities. Delhi uses `Moti Nagar Delhi` to preserve Hyderabad?s existing name. The database and Edge Function bounds now cover Sohna. The frontend?s existing discovery extent still excludes Sohna. [OpenStreetMap contributors](https://www.openstreetmap.org/copyright)
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 108 migrations as non-superuser `postgres` using local Supabase service fixtures. Two further applications of `20261224070000` inserted and updated zero rows. The cron fixture changed from `*/30 * * * *` to `*/10 * * * *`, and the migration also ran with no `cron.job` relation. All nine requested portal sources were enabled with zero failures and a null pause reason.
- Scheduled fixtures returned three sources per batch with oldest-first ordering and handle tie-breaking. An explicit handle request claimed all four eligible sources. Expired runs with a saved row or a positive fetch count both kept their failure count at four. An expired run with zero progress advanced from four to five and paused. Service-role and anonymous claim permissions passed.
- PostGIS found all 87 new pins strictly inside their city bounds: 40 Delhi NCR, 15 Hyderabad, 10 Chennai, 8 Pune, 7 Bengaluru, and 7 Mumbai. The ingest normalizer found zero cross-city collisions across 597 localities and 1,685 distinct normalized names and aliases.
- TypeScript, changed-file ESLint, and all 221 focused Vitest tests passed. The focused cases covered residential offers with incidental sale and commercial language, pure sale and commercial posts, monthly rent and bedroom wording, and exact, fallback, and ambiguous Delhi NCR sector resolution. Hosted rollout is pending.

#### Six-city ingest audit fixes B1–B4 and W5 (2026-12-24)

- B1 restored `शनिवार पेठ` for Shaniwar Peth and `जंगली महाराज रोड` for Shivajinagar. The migration file and the database returned identical UTF-8 bytes for both aliases. The database stored exactly one copy of each alias after each application.
- B2 flags sales named only by BHK layout and resale ads quoting potential rent. Residential rentals with a cooler sale or a broker footer still pass. B3 rejects commercial offers with ancillary rooms and accepts residential rentals mentioning office or showroom landmarks or possible office use.
- B4 and W5 removed the bare Sector 62 alias and check Greater Noida before matching a standalone Noida qualifier. The adversarial cases verify bare Sector 62, Sector 62 near Golf Course Extension, Greater Noida Sector 62, and explicit Noida and Gurgaon context.
- PostgreSQL 17.5 with PostGIS 3.5.3 replayed 107 prerequisites and applied `20261224070000` twice in fresh non-superuser `postgres` sessions, using local Supabase service fixtures. The first application inserted 87 localities, updated 25 alias rows and expanded one city bound. The second inserted and updated zero rows. Both runs preserved the qualified `Noida Sector 62` alias, omitted bare aliases, and returned the same locality count, claim RPC definition and ten-minute cron schedule.
- The targeted regression run reproduced 12 failures before the fix. Afterward, `npx tsc --noEmit`, ESLint on all seven changed TypeScript files, and 234 focused Vitest tests across `ingest.unit.test.ts` and `curation-reduction.unit.test.ts` passed. The bundle remains uncommitted and awaits rollout.

### 2026-12-24 Issue filtering for incomplete imports

- Curation → Incomplete now uses the shared Issue dropdown and the URL's `flag` parameter. Issue counts follow the city and Show test data filters. Selecting an issue keeps sibling counts and the Incomplete tab's total for that scope available.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 109 migrations as non-superuser `postgres` with local Supabase service fixtures. The fixtures supplied the services for `pg_cron` and `pg_net` in place of their extension installation statements. Two further applications of `20261224080000` in fresh sessions preserved the RPC definition, owner, and grants.
- Three rollback-only SQL suites passed, covering the new issue filter, existing city filter, and Wave 3 curation. The issue suite verified duplicate tags count once per row, facet ordering, city and test-data scope, sibling issue counts, zero matches, legacy calls with the flag omitted, and curator access. Before the migration, it failed because the three-argument RPC was missing.
- Two Chromium checks at `/curator?status=incomplete` passed using fixture authentication and a local RPC bridge to the disposable database. Both widths showed the missing dropdown before the change. At 1440 px and 390 px, the updated view measured 0 px horizontal overflow in the page and filter toolbar, with zero browser console or page errors. The checks covered URL persistence on reload, switching issues, city and test-data counts, Clear, and the Incomplete badge.
- `npx tsc --noEmit`, `npm run build`, and ESLint on both changed TypeScript files passed. All 106 focused Vitest tests passed across `curation-reduction.unit.test.ts`, `cities.test.ts`, and `catalog.test.ts`. Vite reported its existing warning for chunks larger than 500 kB. The patch is local and uncommitted.

### 2026-12-24 Locality resolution and backlog rematch

- Delhi NCR resolves `PG / Hostel in sector 69` with extracted `sector 69, gurgaon` to the seeded Sector 69 Gurgaon. Specific unseeded places use city-scoped cache, society, metro, hub, and bounded Geoapify resolution. Geoapify and landmark snaps retain the approximate coordinate. Rematch processes up to 50 rows per call, with up to 30 Geoapify calls when explicitly enabled.
- Disposable PostgreSQL 17.5 and PostGIS 3.5.3 replayed all 110 migrations as non-superuser `postgres`, with local fixtures for Supabase platform services. Two further applications of `20261224090000` succeeded in fresh connections. The four curated aliases appeared once each, with zero normalized cross-city collisions across 597 localities in six cities.
- Five rollback-only SQL suites passed. The locality suite verified cache counters, permanent hits, 30-day misses and expiration, ambiguous societies, city isolation, metro and hub snaps, the 3 km limit, Pakistan coordinate rejection, role grants, and in-place rematch through queueing, deduplication, and publication. The ingest resilience, Chennai fuzzy deduplication, Housing Bangalore Telegram, and Chrome push drain suites passed.
- `npx tsc --noEmit`, changed-file ESLint, `git diff --check`, and 372 focused Vitest tests across five files passed. Provider calls in the resolver tests used fixtures. Changes are local and uncommitted. The hosted backlog is pending rollout.

#### Locality resolver audit fixes

- **B1** Fully qualified NCR sectors resolve when the post mentions nearby sectors or suburbs and the raw text supports the extracted sector and suburb. The Sector 62 Noida and Sector 137 Noida fixtures both reproduced the regression before the fix and passed afterward.
- **B2** Canonical URL deduplication ignores duplicate siblings during rematch. The SQL fixture checks that the original is queued in place and that live ingest still deduplicates a URL seen only on a duplicate row.
- **W1** A broad NCR match is the last resort after specific lookups. Fixtures covered a cached miss, a Geoapify outage, exhausted budget, and precedence for a specific cached pin.
- **W2** Rematch counts per-row failures and advances the cursor. The response reports `done` based on timeouts and rows after the cursor. Tests verified continuation after a failed row, completion at the end of a full page, and a resumable cursor after a timeout.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 110 migrations as non-superuser `postgres` using local Supabase service fixtures. Two additional applications in fresh connections preserved ingest RPC definitions, ownership, grants, and locality data. `locality-resolution.integration.sql` reproduced the duplicate sibling regression on the baseline and passed in full after the fix, including the `service_role` calls.
- `npx tsc --noEmit`, ESLint on all three changed TypeScript files, and whitespace checks passed. All 340 focused Vitest tests passed across `ingest.unit.test.ts`, `chrome-push.unit.test.ts`, `rentmeup.unit.test.ts`, `rentmeup-bangalore.unit.test.ts`, and `rentmeup-backfill.unit.test.ts`.
#### Pending ingest recheck, source dating and rent recovery

- Rematch uses a recent sighting for undated supported portals, preserves real NextFlat dates, and logs auto-publish RPC failures with an item ID and sanitized transport diagnostic. The ingest filter rejects commercial property types and NoBroker lease deposits or zero rents. Rent evidence accepts spaced commas, lakh abbreviations, and malformed thousands shorthand.
- The service-role recheck pages across one or all sources, paces live probes, and screens every publication with AI moderation. It preserves human-review items and applies confirmed dismissals or screened publication atomically against the scanned row version.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 111 migrations as non-superuser postgres using Supabase platform fixtures. The final migration applied twice more in fresh connections. Pending recheck, locality resolution, and curation reduction SQL suites passed and rolled back their fixtures.
- All 400 focused Vitest tests in six ingest files passed. TypeScript, changed-file ESLint, and whitespace checks passed. Backend changes are local and uncommitted for audit.

#### Pending recheck and ingest audit fixes

- **B1** Fresh ingest and recheck verify monthly rent from source text, exclude other charges and bare numbers, and keep ranges and competing sharing prices pending. Regression fixtures preserve the stored ₹25,000 rent alongside ₹3,000 maintenance and reject fee-only quotes, PIN codes, monthly ranges and single/double rates as rent.
- **B2 and B3** Redirects, including Facebook's unsupported-browser redirect, and loose occupancy text stay pending. Only HTTP 404/410 or explicit removal headings authorize a source-gone dismissal. The SQL fixture confirms the recheck RPC rejects the retired redirect dismissal reason.
- **B4** NoBroker keeps positive monthly rentals that mention zero brokerage, zero commission or a lease deposit. The connector still filters explicit lease and zero-rent paths and treats prices above the supported monthly range as possible lease amounts.
- **W1 and W2** Rent evidence accepts `25000rs`, `25000pm`, `30000inr` and `Rs.18000only`. Mixed commercial titles with a residential flat offer qualify for continued review.
- All 431 focused Vitest tests across six ingest files passed. `npx tsc --noEmit`, ESLint on the six changed ingest TypeScript files, and `git diff --check` passed.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 111 migrations as non-superuser `postgres` with local Supabase platform fixtures. Two reapplications of the final migration in fresh connections preserved RPC definitions, owners and grants. The pending recheck, locality resolution and curation reduction SQL suites passed and rolled back their fixtures. The audit fixes are local and uncommitted.

#### Curation fetch dates and sorting

- Curation shows Kolkata fetch timestamps on queue rows and Incomplete cards, and report creation timestamps on Reports. All seven status tabs share the URL-backed sort. The RPCs keep their city and issue facets, legacy overloads, and authenticated grants.
- Disposable PostgreSQL 17.5 with PostGIS reproduced the missing fetch date on the baseline. After the migration, the fetch-date, city-filter, incomplete-flag-filter, and approval-dates SQL suites passed. The optional lifecycle suite returned the same listing-unavailable error on both schemas.
- Focused Chromium checks at 1440 px and 390 px used fixture authentication and a local RPC bridge to the disposable database. They verified timestamp display, tab changes, RPC sort arguments, reload, and Clear. TypeScript, changed-file ESLint, 91 focused Vitest tests, and `git diff --check` passed. Verification was local.

#### Bengaluru locality coverage and Geoapify budget

- Widened the Bengaluru bounds and seeded 9 representative pins and 24 aliases, including Old Madras Road at KR Puram. Ingest filters vague terms before cache lookup or Geoapify and caps society-pin reservations at 40% of total daily usage, preserving locality access to the full geocode allowance.
- Disposable PostgreSQL 17.5 and PostGIS 3.5.3 replayed all 113 migrations as non-superuser `postgres` with local Supabase platform fixtures. Two applications of the final migration verified 9 strictly in-bounds pins, zero normalized collisions across six cities, deletion of 4 bad positive rows and 4 seeded miss fixtures, and a budget increase from 1000 to 2500 that preserved a higher 2601 setting. Both locality SQL suites passed. At the 1000-call society cutoff, one of two concurrent reservations succeeded and the next locality reservation succeeded.
- TypeScript, ESLint on four changed TypeScript files, 436 focused Vitest tests across four ingest files, and `git diff --check` passed. Rollout is pending. Apply the migration before deploying `ingest-poll` and `chrome-push`.

#### Six-city House-hunt together

- Added the lazy-loaded `/buddies` directory, URL-backed city, intent, area, gender and budget filters, shared Connect cards, and six-city posting. Ingest classifies clean wanted-seeker posts without extra model calls.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 114 migrations as non-superuser `postgres`, using local fixtures for Supabase platform services. The new migration applied twice in fresh sessions. The rollback-only SQL test backfilled 12 eligible fixtures and inserted zero on replay. It also verified six-city and legacy Pune reads, both mode filters, posting, non-Pune ingest writes, and role access.
- TypeScript, the production build, changed-file ESLint, and 334 focused Vitest tests passed. Chromium passed both composer checks and both directory checks against a local database RPC bridge. At 1440 px and 390 px, the directory had 0 px horizontal overflow and verified filters, reload persistence and card actions. Verification was local.

#### Ingest prefilters, Luna extraction, rent parsing, and Reddit hydration

- The ingest fixtures verify that advice, sparse non-offers, project and service ads, and seekers without a locality clue are filtered before the extraction budget reservation. Short local offers and all six city buddy routes retain coverage.
- Responses request fixtures verify the GPT-6 Luna default with low reasoning effort, temperature omission for GPT-5 and GPT-6, and `temperature: 0` for the GPT-4.1 mini override. The shared rent parser and pending recheck recover ₹27,000 before a same-line security deposit and ₹23,500 before a maintenance add-on.
- Chromium fixtures verify the title-only count, transient 429 recovery, slower request pacing, and a pause after three consecutive rate limits. Long server cooldowns leave capture sending available.
- Local verification passed with 577 focused Vitest tests across 10 ingest files, 46 Chromium extension tests, `npm run typecheck`, changed-file ESLint, `node --check tools/fb-capture-extension/content.js`, and `git diff --check`. Live extraction and production savings were not measured.


#### Analytics Channel ROI source and duplicate filters

- Channel ROI adds All, Social media, and Automated filters. The database groups Telegram, NoBroker, MagicBricks, NextFlat, and RentMeUp by lowercased ingest source handle and uses the source label. Exclude duplicates adjusts scanned totals, wasted counts, ROI and ranking, and hides duplicate waste reasons.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 115 migrations as non-superuser postgres using local Supabase service fixtures. Two applications of the new migration in fresh sessions refreshed the snapshot and preserved the function definition between runs, the snapshot payload, owner and grants. The automated ROI, existing Channel ROI, and Telegram integration suites passed.
- Typecheck, production build, changed-file ESLint, 13 focused Vitest tests, 10 Chromium dashboard tests, and git diff --check passed. Chromium covered both 1440 px and 390 px. Vite reported a chunk-size warning. Rollout is pending.

#### Source rent confirmation for ingest and pending recheck

- The shared rent parser recognizes formatted and Marathi labels, amounts before the rent label, and rents adjacent to a charge label. It corroborates contextual prices and verifies displayed per-person calculations against the extracted amount. Ranges, competing prices, fee-only figures, PIN codes, and unsupported extracted amounts retain regression coverage.
- Local verification passed with 620 Vitest tests across all 10 ingest unit files, `npm run typecheck`, ESLint on both changed TypeScript files, and `git diff --check`. An earlier broad Vitest run also selected hosted SQL-backed tests and reported two failures in the listing-quality and RentMeUp archive suites. The patch is local and uncommitted.

#### Chrome-push pending rent recheck

- Eligible Facebook and Reddit captures recheck stored rent and date evidence, then pass OpenAI moderation before publication. Fixtures verify that these captures skip server-side source probes and that portal and Telegram rechecks still probe their sources. Missing or unverified links, unconfirmed rent, invalid dates, and flagged moderation leave Chrome captures pending.
- The rollback-only pending-recheck SQL suite reproduced the estimated-date publication failure on the baseline. It passed after both applications of the migration on disposable PostgreSQL 17.5 with PostGIS 3.5.3. Recent Chrome estimates retained their `date_estimated` flag, while stale, unmarked, and source-unverified estimates stayed pending.
- All 635 ingest unit tests across 11 files passed. `npm run typecheck`, ESLint on the three changed TypeScript files, and `git diff --check` passed. Verification was local.

#### Six-city OSM PG directory importer

- The importer and curator lookup support all six public cities. The importer checks the approved city polygon and assigns the nearest locality, using a city-name fallback when no locality has a representative point. Reimports preserve linked listings when the locality changes.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 117 migrations as non-superuser `postgres` using Supabase platform fixtures. The new migration applied twice. Rollback-only fixtures passed for all six cities, bounds rejection, fallback, repeated upserts, linked listings, ownership and grants, and Bengaluru curator access.
- CLI fixtures passed with `--city` before and after the filenames and with the legacy Pune default. The generated Bengaluru and Pune SQL each imported one fixture in a rolled-back transaction. `npm run typecheck`, ESLint on `scripts/import-pgs.ts`, and `git diff --check` passed.

#### Rent confirmation upgrade

- Fresh ingest and pending rechecks use the extracted category to confirm compact rent labels, thousands shorthand and per-person shares. Genuine ranges, competing prices, price tiers and fee-only text stay unconfirmed. Tenancy transfers, household charges and rounded duplicate prices avoid false safety flags.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed all 118 migrations as non-superuser `postgres` using local Supabase service fixtures. The category migration and rollback-only pending-recheck suite passed twice with identical RPC owner and grants.
- The original RentMeUp archive assertion failed locally because it counted a service-role-only Bengaluru ingest RPC as a public exposure. The corrected SQL verified table and RPC denial for anon, authenticated and curator sessions. Archive grants and RLS required no changes.
- All 681 ingest unit tests across 11 files, `npm run typecheck`, changed-file ESLint and `git diff --check` passed. The projected 113 pending recoveries and 81.8% to 92.1% social confirmation increase were not remeasured on a hosted cohort.

#### Explore multi-select filters

- Explore supports URL-synced category, locality and furnishing selections. Localities match any selected term, commute destinations remain independently removable, and Not stated includes listings with NULL furnishing.
- The additive discover migration accepts older scalar requests and scopes new cursors to the category selection and furnishing filter. A rollback-only suite on disposable PostgreSQL 17.5 with PostGIS verified combined filters, validation and pagination as anon.
- Local verification passed with 33 focused Vitest tests, three Chromium control checks at 1440 px and 390 px, typecheck, build and diff checks. The rollout report confirms `20261226010000_discover_multiselect_category_furnishing.sql` is live on hosted Supabase.

#### Server-side Explore location filtering

- Discover OR-matches normalized Location selections at word starts and applies the same filter to cards, pins, first-page totals, and cursor scope. The partial index covers ingest URLs with phone hashes for the contact filter.
- Rollback-only SQL suites passed as anon on local PostgreSQL 17.5 with PostGIS 3.5.3. They covered OR matching, exact totals, pagination, location boundaries and aliases, input validation, contact eligibility, and unstated furnishing for directory PGs. The catalog reader retained its grants and could use the partial index in a local query plan.
- Typecheck, production build, changed-file ESLint, and 35 focused Vitest tests passed. Vite reported its chunk-size warning. The rollout report confirms `20261226020000_discover_locations_and_contact_index.sql` is live on hosted Supabase.

#### Astra-A Buddies directory

- Ported the approved Astra-A design to `/buddies` with a solid-white canvas, skyline, compact filters, and a responsive grid that reaches four columns. The grid uses a `24px` row gap. The layout check reported a `0px` edge difference against the Homepage rail. Cards offer `Open original post ↗` for social posts and `Connect` for direct posts.
- Ten focused Chromium tests passed across the directory, search composer, and Home. A local preview check found zero horizontal overflow and verified Navbar alignment at 21 widths from 320 to 1440 px. The hosted dev check exercised guest sign-in, ownership, the Connect modal, and pending and accepted states for one disposable search and then deleted it.
- Typecheck, the production build, changed-file ESLint, eight focused Vitest tests, and diff checks passed. Vite reported its existing chunk-size warning. The frontend is ready for local preview.

#### Buddies pagination and loading skeletons

- `list_search_buddies_page` returns 24 searches at a time with keyset cursors and the exact matching total. An `IntersectionObserver` fetches the next page near the end of the grid. Matching subgrid card skeletons cover the initial load and later pages. Home uses the original RPC.
- Four Chromium directory tests passed against disposable PostgreSQL 17.5 through a loopback RPC adapter. The rollback-only SQL suite passed for filters, exact totals, invalid cursors, and all three sort orders. The rollout report lists the hosted push of `20261226030000_search_buddies_pagination.sql` as in progress.
- Typecheck, build, changed-file ESLint, 38 focused Vitest tests, and diff checks passed. Full ESLint flagged an existing unnecessary escape in `supabase/functions/_shared/ingest/richness.ts`. Vite reported its existing chunk-size warning.

#### Homepage buddy ledger cards

- Ported the approved Editorial Ledger Sheet to Home with the shared 12-portrait renderer, blurb-first context, deduplicated areas, and a compact ledger and skeleton. The footer uses the existing connection flow for direct posts and links to the original source for social posts.
- Headless Chromium verified zero overflow and aligned Budget and Move-in columns at 1440, 1024, and 390 px, including the skeleton, sparse social rows, and a full disposable Dev search. The search was deleted after verifying the owner state.
- Typecheck, production build, changed-file ESLint, and all five portrait tests passed. Vite reported its existing chunk-size warning.
- The homepage Playwright run finished with six first-pass successes. The Featured homes save test timed out on a hover-preview click and passed on retry and in isolation.

#### Product decisions and engineering lessons

- [LEARNING.md](LEARNING.md) records the partial-page filtering and subgrid spacing lessons. [DESIGN-DECISIONS.md](DESIGN-DECISIONS.md) summarizes cost and pin transparency, Direct-first discovery, Explore filters, Buddies, and six-city ingest.

### 2026-12-23 R2 storage for ingested photos

- Chrome capture and enrichment use a single R2 object for both image sizes when R2 credentials are present. The frontend, expiry workers, and daily moderation scan handle R2 and legacy Supabase keys. The existing database schema and response headers support both formats.
- Local verification passed TypeScript, the production build, changed-file ESLint, and 246 focused Vitest tests across four files. Tests covered the SigV4 request, rollback, mixed cleanup and retries, moderation reads, and public URLs. Vite reported its existing large-chunk warning. On 24 Dec 2026, anonymous production browse returned R2 cover keys on sampled Pune and Hyderabad listings.

### 2026-12-23 Curation city filter

- Added a URL-backed City filter alongside Platform. It uses the shared Pune, Bengaluru, and Hyderabad names and stays active on Incomplete and Reports. The queue RPC returns city facets and city slugs. Incomplete applies city before its 100-row limit. Existing RPC callers can still omit city.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed the migration twice and verified all three cities, tab and facet counts, cursor pagination, test-data visibility, legacy calls, and permissions. Chromium passed both local scenarios against that database at 1440px and 390px with zero horizontal overflow. TypeScript, the production build, changed-file ESLint, and 42 focused Vitest tests passed.
- The new hosted Dev SQL test reproduced the original behavior with disposable fixtures, which were cleaned up. The live backend migration history confirms the city filter migration was applied.

### 2026-12-23 Listing photo selection

- Chrome capture and portal enrichment check up to six candidates and attach the first safe indoor photo scoring at least 3/5. When no indoor photo qualifies, they attach the highest-scoring safe property photo, including a sole society gate. The shared check rejects flyers, screenshots, maps, and low-quality photos. Both paths continue past individually flagged images.
- The focused run reproduced five failures before implementation. All 136 tests passed afterward across the two ingest files, including room preference, exterior fallback, the six-candidate limit, and flyer rejection. Verification was local.

### 2026-12-23 Bengaluru public discovery and ingest

- Enabled Bengaluru in the public catalog. Discovery, commute baselines, metro, ingest locality matching, society caching and preview bounds now resolve by city. Explore opens on a 1240px card rail and requests map assets and pins when the map opens. Home uses the public city summary to show Bengaluru inventory and route searches to Bengaluru.
- The manual `ingest-poll` action `rentmeup_bengaluru_promote` claims the seeded archive source, submits rows posted within 28 days through the standard ingest checks, and skips previously ingested IDs on reruns. Published RentMeUp listings enter the existing photo enrichment queue.
- TypeScript, changed-file ESLint, the build, 113 focused Vitest tests and 11 focused Chromium tests passed. A disposable PostgreSQL/PostGIS database verified both city catalogs, commute isolation, metro, permissions, society caching, preview bounds and archive lease and replay behavior. The promotion action published a fixture after source verification and fixture moderation, queued photo enrichment, and skipped the listing on replay. The Bengaluru homepage, card results, hubs and city navigation passed at 1440px and 390px against the disposable database.
- Rollout remains with the orchestrator. Apply the migration, deploy the updated application and ingest function, invoke the promotion action, and verify moderation outcomes and photo enrichment for the fresh archived listings.

### 2026-12-22 Curation queue reduction

- NoBroker source probes ignore the verified report control and accept PG titles. Telegram verifies Marathi and long posts. Portal filtering checks the property type before queueing, and rent verification accepts styled digits, compact amounts and dot grouping. The Facebook extension uses the same text keys for DOM and GraphQL.
- The migration pauses both FlatMate feeds, dismisses their pending requests and expired NextFlat requests, and uses the existing unpublish path for broken FlatMate links and eight audited MagicBricks listings. Linkless Facebook requests can recover in place within seven days. The curator queue excludes active holds and Analytics reports them by source.
- Read-only hosted inspection found 79 pending FlatMate requests, 13 live FlatMate PG URLs, 22 expired NextFlat requests, 124 Facebook requests where only the source link blocked publication, and eight commercial MagicBricks listings. The two sampled FlatMate URLs returned the same generic page as an invalid ID. A sampled NoBroker listing with the report control verified successfully.
- After rollout, invoke the existing `ingest-poll` action `recheck_pending_ingest` with `handle` set to `nobroker_pune` and `nobroker_pg_pune` in separate runs, using each returned `next` as `after` for the next batch. A verified probe only clears `removed_candidate` on these requests. The scheduled live scan rechecks the 59 flagged live listings.
- TypeScript, changed-file ESLint, 116 focused Vitest tests and 13 Chromium tests passed. Disposable PostgreSQL/PostGIS verified repeated migration application, cleanup scope, system removal metadata, held-request visibility, analytics, expiry, role permissions and publication after link recovery. Deno was unavailable locally. Hosted inspection was read-only.

### 2026-12-22 Expanded Pune portal polling

- Enabled ten verified pages for MagicBricks, NoBroker flats and NextFlat. NoBroker PGs and both FlatMate feeds use 12 locality searches plus the city page. Each poll deduplicates listing IDs, waits 350 ms between requests, and stops paging on empty or repeated results. Access denials still pause a source and preserve earlier candidates.
- The robots.txt-checked, read-only dry run found these unique candidate counts before and after expansion. MagicBricks 30 → 300, NoBroker flats 20 → 200, NoBroker PGs 20 → 248, FlatMate flats 20 → 196, FlatMate PGs 20 → 184, and NextFlat 20 → 200. MagicBricks' verified recency filter returned source dates from 20–22 December UTC. NextFlat was already newest-first. The sampled NoBroker and FlatMate sort parameters did not establish date ordering. Candidate counts precede database deduplication and publication checks.
- Typecheck, changed-file ESLint, the production build, and 118 focused Vitest tests passed. Scratch PostgreSQL 17 verified that the migration updates the six enabled portal configs and preserves disabled and unrelated sources. Rollout remains local.

### 2026-12-22 Automated poll activity

- Added a dev-only live poll history to Recent Activity on /analytics. Both tabs respect the Source filter. Automated Polls updates every 30 seconds and shows per-run item counts, current curator outcomes, duration, and sanitized failure status.
- Typecheck, changed-file ESLint, production build, and all seven focused Vitest tests passed. All seven Chromium analytics tests passed with intercepted RPC responses, including zero page overflow and console errors at 1440px and 390px.
- Both analytics activity SQL suites passed on scratch PostgreSQL 17 with local Auth and geometry substitutes. The new suite checked grants, limit clamping, synthetic exclusions, live outcome totals, and response privacy. All verification stayed local.

### 2026-12-22 Dev analytics dashboard

- Added an hourly Kolkata-day rollup and a dev-gated snapshot RPC. The lazy dashboard filters one response by date, city, and source, and listing detail records outbound clicks. The All range shows lifetime totals with a 90-day chart window. Signups and engagement are sitewide.
- Typecheck, changed-file ESLint, and the production build passed. Vitest passed 120 tests across 10 files. All four Chromium tests passed against the production build with zero dashboard console errors, horizontal overflow, or dashboard asset requests from Home, Explore, and Detail. The dashboard assets measured 21,612 B JS and 7,850 B CSS, or 7,305 B and 2,183 B gzipped.
- The migration and rollback-only SQL suite passed on scratch PostgreSQL 17 using the relevant migration schema with local Auth and geometry substitutes. The curator snapshot lookup took 1.718 ms. The scratch server had no pg_cron extension, so hourly execution was outside this run. All verification stayed local.

### 2026-12-22 RentMeUp detail-ID backfill

- Added a dry-run-first detail walker. It submits only new Pune listings within the existing 29-day window to the regular ingest runner. Bangalore listings use a Postgres-owned private archive with source photo URLs and no public database interface.
- The read-only live walk covered IDs 1–1046 in 534.746 seconds. It found 1,007 listings, 39 missing IDs, and zero errors. Of 167 Pune listings, 13 were within the publication window and five were new (964, 965, 967, 974, 975). It found 357 Bangalore listings for the archive.
- Production build, changed-file ESLint, and 101 ingest tests passed, including the hosted RentMeUp source check. PostgreSQL 17 passed archive access checks for anon, authenticated, and curator roles and preserved Unicode and first-seen time on upsert. The hosted archive test reached Dev and returned relation missing before migration. Repository-wide ESLint reports 26 existing errors.

### 2026-12-22 RentMeUp Pune

- Added six-hour polling of the public Pune page. The connector skips known IDs, reads listing JSON-LD, and uses the posted date, original link, and gallery in the existing screening and publishing pipeline. Extraction and gallery selection use no generative model calls.
- The read-only dry run parsed 9 of 9 listings with zero skips or request errors. Eight had gallery photos, and two sampled detail URLs passed the rental probe. The second page query returned the same IDs.
- The build and 93 focused tests passed. A scratch PostgreSQL check passed for the seed, URL rule, platform classification, and photo queue. Hosted seed and curator filter checks await the migration. Repository lint reports 26 existing errors.

### 2026-12-21 · Portal photo recovery and Chrome capture

- **Facebook capture metadata.** Added group permalink recovery from photo links and post metadata, a one-time hover probe that updates the captured draft in place, and timestamp extraction that skips hidden text. Six Chromium mock cases and all 16 timestamp examples passed.
- **Chrome capture photos.** The drain checks up to four captured image URLs and attaches the first room photo that passes moderation and quality checks. Photo failures leave published listings live. TypeScript passed and all 81 focused Vitest tests passed.
- **NoBroker CDN photo recovery (`4c5755d`).** Sniffed JPEG and WebP magic bytes on CDN responses labeled `text/plain` or `application/octet-stream`. All 34 focused tests passed. Photos were recovered for 3/3 live NoBroker listings, bringing photo coverage to 47/50.
- **NextFlat detail-page photos (`6421ef8`).** Extracted `/api/uploads/` photo URLs directly from listing pages, removing the page-1 search dependency, and fixed `record_photo_rejection` to accept NextFlat. All 38 focused tests passed. The live run attached photos for 19/30 NextFlat listings with zero queue errors.
- **Unified Chrome Capture Extension 0.2.0 and async inbox (`e448174`, `58b9473`, `a92dab5`, `14ff178`).** Added capture for Facebook groups, Reddit (`/r/...`) and web channels. Facebook capture uses modern feed selectors, a 300 ms scroll throttle and non-blocking “See more” expansion. `chrome-push` enqueues captures and returns `202 Accepted` immediately. A Vault-backed `pg_cron` job drains the inbox every five minutes. All 38 Vitest tests and 8 Playwright mock-feed tests passed. The live run processed 171/171 Reddit posts and produced 43 live Reddit listings.

### 2026-12-20 · MagicBricks listing identity and availability

The user reported a ₹35,000 Wanowrie rental whose source link opened Aura Solis units for sale. The saved ingest record traced ₹35,000 to the rental search result observed on 16 Dec. The exact rental URL for `MB86446337` now redirects to project `MB50224535`.

- **Implemented.** The [cloud enrichment function](supabase/functions/_shared/enrich-photos.ts) matches photos by decoded MagicBricks property ID, and the [local photo sync](scripts/sync-reddit-photos.ts) checks both the final detail URL and the image filename against that ID. Search misses remain eligible for retry. Explore and listing details label MagicBricks availability as unverified and identify the price as asking rent in the detail view.
- **Observed in the read-only run.** All 31 published MagicBricks cards were checked. Two original URLs redirected to project pages, including the Wanowrie rental. The other 29 returned matching rental detail pages. The five-card photo dry run skipped both redirects and found no matching images for the other three. An inspection of existing image URLs flagged six previously attached photos whose filenames did not establish the property ID. Their provenance remains unverified.
- **Verified.** Opus 5.5 High independently reviewed both attachment paths and found that a project redirect cannot pass the new identity checks. Codex addressed its URL suffix, browser compatibility and explicit removal notice findings. Missing IDs and matched images that fail validation are now skipped by future cloud batches after rejection is recorded. Eligible search misses still have no separate retry backoff. The focused ingest suite passed 50/50, the targeted Playwright detail suite passed 6/6, and the exact Wanowrie detail labels were verified at 390 px and 1440 px. Lint and build passed. The full Vitest run had 12 failed tests and a setup timeout across hosted fixtures and local test services. The independent run also exercised hosted integration fixtures, so those runs may have created temporary test data.
- **Rollout status.** The code is local. The availability audit only logs observations. It does not change listing status, expiration or price, and the cloud functions and UI have not been deployed.

```powershell
node --experimental-strip-types scripts/sync-reddit-photos.ts --check-magicbricks-availability --limit=50
node --experimental-strip-types scripts/sync-reddit-photos.ts --dry-run --source=magicbricks --limit=10
```

### 2026-12-19 · Road-distance metro & commutes, crash recovery, Account v2, Similar Listings, multi-source ingest & test isolation

- **Account and map controls (commit `a3137ba`, 18 Dec):** Added account settings and deletion, Explore fullscreen map and icon rail, and highest-price sorts.
- **Nearest Pune Metro & road distances (commit `30007cd`, `477f14d`):** Codex (`gpt-6.2-sol`, `low`) created [20261218220000_pune_metro_stations.sql](supabase/migrations/20261218220000_pune_metro_stations.sql) (`private.metro_stations` with **29** operational Purple/Aqua Line stations, read only through `gjh_geo_reader`) and the nearest-metro card on listing detail. [20261219020000_pune_metro_road_distance.sql](supabase/migrations/20261219020000_pune_metro_road_distance.sql) + [20261219020500_grant_metro_routes_reader.sql](supabase/migrations/20261219020500_grant_metro_routes_reader.sql) replace straight-line metro distance with precomputed OSRM road distance and time for **60/60** mapped Pune localities. [20261219010000_commute_road_distance.sql](supabase/migrations/20261219010000_commute_road_distance.sql) exposes Geoapify road distance for the 9 IT hubs in `commute_context()`; [DetailLocation.tsx](src/discover/DetailLocation.tsx) shows Bike as road minutes `+2m` and Car as Bike `+40%`.
- **Crash recovery (`30007cd`):** Codex (`gpt-6.2-sol`, `low`) added [ErrorBoundary.tsx](src/components/ErrorBoundary.tsx) and [lazyMap.tsx](src/components/lazyMap.tsx). A failed lazy map chunk or render error shows a recoverable card instead of a blank page, and the boundary resets on any URL `pathname + search` change so browser Back/Forward recovers without a reload. The same commit capped Compare at 4 and added an AI-extract loading state.
- **Account page v2 (`7f0db77`):** Codex (`gpt-6.2-sol`, `low`) ported the winning Astra 6.2 design into [Account.tsx](src/account/Account.tsx) and [account.css](src/account/account.css), backed by [20261219000000_profile_phone_gender.sql](supabase/migrations/20261219000000_profile_phone_gender.sql) (optional, length/enum-checked `phone` and `gender` on `private.user_profiles` via `update_my_profile()`).
- **Navigation and layout (`781c715`, `1020115`):** Aligned Explore navigation, filters and workspace to a 1600px rail and Home to 1280px. The navbar turns solid white with a black hairline after the hero, hides at the bottom, and the brand returns to the top.
- **Explore & detail UX (`b041226` → `96002f9`):** Codex (`gpt-6.2-sol`, `low`) built 9-tile [SimilarListings.tsx](src/discover/SimilarListings.tsx) on the full-page listing detail. Explore gained `IntersectionObserver` infinite scroll, a **Has photos** filter, a compact filter bar, and right-pinned card actions. Follow-up commits `2f195c7`, `20a6661`, and `c09883c` tightened spacing above Similar Listings, stacked the home specs above the receipt, and simplified the detail popup. Detail now stacks a symmetric 3×3 `01 The home` above `02 Complete charges` and `04 Nearby essentials`. [SiteFooter.tsx](src/components/SiteFooter.tsx) renders a white full footer on detail/info pages and a slim one on workspaces. `Private import drafts` in My Hunt collapse. Listings without photos show a category-matched [NoPhotoBackdrop.tsx](src/components/NoPhotoBackdrop.tsx) template, and a real photo always wins. Commit `93193b7` also reordered the Home bands.
- **Data quality & multi-source ingest (`93193b7`, `0b44a73`):** Codex (`gpt-6.2-sol`, `low`) updated [connectors.ts](supabase/functions/_shared/ingest/connectors.ts) and [normalize.ts](supabase/functions/_shared/ingest/normalize.ts) to extract MagicBricks hex-ID gallery photos (`450×300`), reject commercial office listings, and parse `1 RK` as `bhk = 0`. [20261219030000_nextflat_source.sql](supabase/migrations/20261219030000_nextflat_source.sql) + [20261219030500_usable_post_url_nextflat.sql](supabase/migrations/20261219030500_usable_post_url_nextflat.sql) add **NextFlat Pune** as a structured RSC source with a 3-layer placeholder-image defense. [sync-reddit-photos.ts](scripts/sync-reddit-photos.ts) shipped as a local Reddit Playwright photo backfill in `0b44a73`. The local MagicBricks extension adds source selection (`--source=all|reddit|magicbricks`), matches gallery files to the decoded property ID, and tries larger renditions before falling back to smaller variants. `--dry-run` previews attachments. [tools/fb-capture-extension/](tools/fb-capture-extension/README.md) is a Manifest V3 Chrome extension that captures Facebook group posts while scrolling, for review before import.
- **Test isolation (`96002f9`):** [20261219040000_test_flags_and_wadgaon_sheri.sql](supabase/migrations/20261219040000_test_flags_and_wadgaon_sheri.sql) adds permanent `is_test` flags on `private.user_profiles` and `private.listings`. Test listings stay visible only to test accounts, so QA fixtures (including a Wadgaon Sheri listing) never reach public browse.
- **Recorded verification:** The synced Playwright E2E suite passed **38/38** across 6 suites at `1440`, `820`, and `390px` widths (commit `dd944be`). `npm run lint` and `npx tsc --noEmit` passed. Migrations are applied to hosted Supabase `gharjanahai-dev` (Mumbai, `ap-south-1`), and the app is live at [gharjanahai.com](https://gharjanahai.com).
- **Listing lifetime and availability:** The migration extends live non-demo listings to the 30-day policy and aligns auto-publish and pending rechecks with a 29-day window. The morning scan records already-rented and unavailable pages in Automated flags. TypeScript passed, ingest unit tests passed 45/45, and targeted Chromium checks passed 2/2. Hosted migration and integration verification remain pending.

- **Facebook capture (2026-12-21)** parses relative and calendar timestamps and canonicalizes modern Facebook permalinks. The migration extends database URL validation and sets the ingest LLM limit to 1,000. Syntax and TypeScript checks passed, all 15 Chrome Push unit tests passed, and a Node DOM mock verified 11 timestamp cases, nested-comment exclusion, and four permalink forms. Hosted verification is pending.

- **Facebook capture follow-up (2026-12-21)** accepts weekday-prefixed and comma-separated dates, expanded relative labels, and privacy suffixes. It reads plain header spans, SVG titles, and visible portal tooltips scoped to one hover probe at a time. Clear persists capture and sent history immediately. Chromium mocks passed 36 timestamp cases, five DOM extraction cases, and immediate Clear persistence. Syntax and diff checks passed. Live Facebook verification is pending.

- **Explore dev platforms (2026-12-21)** Adds Facebook and Channel to the Platform filter and card badges, classifies Channel listings as social, and gives eligible Channel photos the social ranking boost. TypeScript, production build, diff, and host-pattern checks passed. Hosted verification is pending.

- **Curator queue v2 (2026-12-21)** adds URL-synced status and filters, cursor pagination, a review dialog, and curator-only queue and detail RPCs. Source intake still opens its existing route. TypeScript, Vite build, diff, SQL syntax, and visible-label checks passed. Chromium verified URL filter selection, debounced search, and Clear before the empty-state assertion hit the unavailable RPC. Hosted Dev integration returned HTTP 404 for the new RPC. The migration remains unapplied.

- **Broker listings (2026-12-21)** auto-publish after screening when brokerage is the only flag. Explore includes brokers by default, labels them on cards and details, and offers a URL-synced No brokerage only filter. TypeScript, production build, 87 ingest unit tests, the focused Chromium filter test, and diff and label checks passed. The migration remains unapplied and database integration verification is pending.

- **Needs review panel (2026-12-21)** uses curator-style tabs, filters, compact rows and keyboard-accessible review dialogs. Keep, Dismiss and Unpublish use the existing RPCs and share a pending-action lock. TypeScript, production build, targeted ESLint, diff and gradient and label checks passed. Vite warned about chunks over 500 kB. The updated Playwright scenario requires hosted Dev fixtures and was not run during local verification.

- **Curator and Needs review filter counts (2026-12-21)** update Platform and Issue counts from search and the other active filter. User report issue counts follow search. Selected options stay visible at zero. TypeScript, production build, and diff checks passed. Vite warned about chunks over 500 kB. The migration remains unapplied, and hosted integration and Playwright tests remain unrun.

- **Synthetic listing visibility (2026-12-21)** defaults Explore, Needs review, and Curation to real data and adds a dev-only Show test data control and Test labels. The migration gates public listing detail and filters queue counts and facets before pagination. TypeScript, production build, diff, PostgreSQL syntax parsing, and 2 local unit tests passed. Hosted integration and Playwright verification remain pending with the migration unapplied.

- **Facebook dates and seen-only expiry (2026-12-21)** captures GraphQL and React timestamps before falling back to DOM and hover. Eligible undated captures keep a null posted date, show when they were seen, and expire 23 days after the Kolkata seen date. Both extension syntax checks, Fetch/XHR/NDJSON/Fiber fixtures, TypeScript, the production build, all 17 Chrome-push unit tests, and diff checks passed. Vite warned about chunks over 500 kB. The migration remains unapplied, and live Facebook coverage and database behavior remain unverified.

- **Rent on request (2026-12-21)** scores unpriced rental extracts and lets qualifying posts enter the existing publication checks. Sparse posts and missed rent amounts stay queued. Explore shows “Ask for rent” when base rent is unknown, including listings with other monthly charges. TypeScript, the production build, and diff checks passed. The ingest suite passed 90 of 91 tests. The existing hosted publication test failed on its timestamp assertion. The migration remains unapplied.

- **PG rent on request (2026-12-21)** lets detailed unpriced PG posts enter the existing publication checks without a sharing count. Sparse PGs and posts with missed rent amounts stay queued. The new regression failed without PG scoring and passed with it. TypeScript, all 19 Chrome Push unit tests, and diff checks passed. Hosted verification is pending.

- **Reddit feed capture (2026-12-21)** fetches missing post text, gallery photos, and timestamps before sending. HTTP 429 stops detail requests and the captured batch still sends. Syntax and diff checks passed. Three Chromium mocks passed for gallery enrichment, rate-limit fallback, and a later feed scan supplying the body.

- **Expired listing lifecycle (2026-12-21)** adds the Expired curator issue after 29 days and keeps expired saves available in My Hunt with a flat badge and photo placeholder. Daily cleanup queues both photo variants for retryable Storage deletion seven days after listing expiry, keeps listing metadata, and clears pending ingest-backed curator rows after 36 days. TypeScript, production build, 44 relevant Vitest tests, SQL and PL/pgSQL parsing, and diff checks passed. Vite warned about chunks over 500 kB. The migration remains unapplied, and hosted integration and Playwright verification remain pending.

- **Curator Expired tab (2026-12-21)** groups pending and needs-changes submissions posted more than 29 days ago in Expired, with a separate count and the existing issue chip. TypeScript, production build, all four expiry lifecycle unit tests, and diff checks passed. Vite warned about chunks over 500 kB. The hosted Dev regression received HTTP 400 for the new status. Chromium verified tab selection, filters, and search URL updates, then reached the queue load error. Both hosted checks need a rerun after the migration is applied.

- **Curator comments and dismissal (2026-12-21)** adds editable comments, a saved comment snippet and dialog display, and one-click dismissal from Pending, Comments, and Expired. Dismissed items have their own tab and retain saved comments. TypeScript, production build, targeted ESLint, and diff checks passed. Vite warned about chunks over 500 kB. The migration remains unapplied. Hosted Dev rejected the new Dismissed filter, and Chromium saved a comment and opened Comments but stopped at the missing comment snippet from the current RPC. Rerun both regressions after migration.

- **Sparse no-rent imports (2026-12-21)** saves low-detail posts as Incomplete with the Insufficient details label and no share request. Missed or unverified rent amounts stay Pending under Rent missing. Rich unpriced Aundh 1BHK and SWAMI GIRLS PG fixtures still auto-publish. TypeScript, the production build, all 20 Chrome Push unit tests, and diff checks passed. Vite warned about chunks over 500 kB. Hosted verification is pending.

- **Explore inline Needs review (2026-12-21)** reuses Curator queue styles and shows review evidence, dates, actions, status, and errors on each row. Unpublish confirmation stays inline. TypeScript, production build, targeted ESLint, and diff checks passed. Chromium passed against hosted Dev fixtures, covering test-data visibility, filter counts, keyboard Keep, report Dismiss, and Unpublish confirmation and cancellation. Vite warned about chunks over 500 kB.
- **Explore bulk review actions (2026-12-21)** adds filter-scoped Keep all, Dismiss all, and eligible Unpublish all with inline confirmation, a shared action lock, four concurrent RPC calls at most, and progress and result counts. TypeScript, production build, targeted ESLint, and diff checks passed. Both Chromium scenarios passed against hosted Dev in separate runs after intermittent fixture connection errors. The bulk scenario covered keyboard confirmation and cancellation, test-data visibility, claim exclusion, and all three bulk actions using isolated synthetic rows. Vite warned about chunks over 500 kB.

- **RentMeUp Bangalore private collector (2026-12-22)** adds a six-hour Vault-backed ingest-poll action. It skips archived IDs, validates Bangalore detail metadata, and writes listing data and photo URLs only to the private archive through service-role SQL functions. The allowed public page returned nine unique links and two sampled details passed city validation. All 14 focused unit tests passed. Disposable PostgreSQL and the local Edge entrypoint verified archive access denial, repeat-run skipping, timestamp preservation, and Pune rejection. TypeScript, targeted ESLint, and the production build passed with the existing Vite chunk-size warning. Hosted Dev awaits the migration and ingest-poll redeploy. The broader ingest run passed 105 tests and reported the pending archive RPC migration and two unrelated listing-quality integration failures.

- **Frontend performance Wave 1 (2026-12-22)** introduces responsive WebP and lazy image loading, lazy routes with Explore prefetch and guarded chunk recovery, static cache headers, early connection and font hints, and shared city-summary caching with fresh request and review queues. Entry JS fell from 862.18 to 594.32 kB and CSS from 297.72 to 81.56 kB. The 462 kB hero is now 172 kB desktop or 80 kB mobile, city images fell from 1,286 to 182 kB, and placeholders from 1,859 to 63 kB. TypeScript, changed-file ESLint, build, and local Pages checks passed. Chromium matched hero geometry and found zero console errors, broken images, or horizontal overflow on Home, Explore, listing detail, and sign-in in successful runs at 1440x900 and 390x844. The read-only suite reported 17 passes, one pass on retry, and five hosted Dev failures. The baseline reproduced catalog, commute, and connection failures.

- **API and detail performance Wave 2 (2026-12-22)** moves Explore budget, approved-photo filtering, and catalog sorts into SQL, caches commute by page, and loads all detail hubs in one RPC. Home and Similar Listings skip pins. Detail starts photos alongside listing data and defers MapLibre and Similar Listings until near the viewport. TypeScript, changed-file ESLint, the production build, three focused unit tests, and disposable PostgreSQL/PostGIS checks passed. The build emits MapLibre in a separate 300.49 kB gzip chunk. Chromium verified the Explore SQL payload, disjoint commute page requests, parallel detail and photo requests, and deferred map mounting. Hosted integration and the remaining browser assertions await migration `20261222060000_perf_wave2_discover_and_commute.sql`.

- **Facebook capture link recovery (2026-12-22)** recovers post permalinks from GraphQL and supported Facebook photo and listing links. The capture bar reports coverage before sending. Migration `20261222070000_fb_duplicate_link_heal.sql` accepts linked recaptures, updates the original ingest item and curator request, clears `source_link_missing`, and reruns publication checks. TypeScript, changed-file ESLint, the production build, 108 ingest unit tests, and five Chromium tests passed. Disposable PostgreSQL passed the inbox, duplicate, and publication-gate scenarios with a fixture for the final listing write. Hosted integration awaits the migration and `chrome-push` and `ingest-poll` redeploys.

- **Recent Capture Pushes (2026-12-22)** records each Chrome capture batch, backfills historical inbox sessions using two-minute gaps, and shows live drain and curator outcomes on the dev dashboard. The latest 25 batches refresh every 15 seconds and follow the Source filter. TypeScript, changed-file ESLint, production build, 122 Vitest tests excluding hosted suites, 10 Chromium tests, and rollback-only PostgreSQL checks passed. The 1440px and 390px dashboard tests found zero console errors and page overflow. Vite reported its existing chunk-size warning. An initial unfiltered Vitest run reached hosted Dev through existing fixtures before it was stopped. Hosted fixture cleanup was not verified. The migration and chrome-push redeploy are pending.

- **Half-BHK and 1 RK layouts (2026-12-22)** parses decimal layouts as base integers, keeps full layouts in generated flat titles, and distinguishes decimal rent offers during multi-listing checks. Portal and extraction titles use 1 RK or Studio when the layout is zero. Listing surfaces and the existing Explore filter show renter-facing labels, including for legacy titles. TypeScript, changed-file ESLint, the production build, 75 focused Vitest tests, and diff checks passed. Vite reported its existing chunk-size warning. Verification was local. Deploying the fix requires ingest-poll, chrome-push, and extract.

- **Chrome drain scheduling and budget pause (2026-12-22)** claims up to 25 posts each minute with six rolling workers and a 90-second work deadline. The daily LLM cap is 1,500. Budget deferrals refund the claim and resume at Kolkata midnight. Transient inbox errors wait two minutes, and photo moderation and scoring retry HTTP 429 once. TypeScript, changed-file ESLint, the production build, 117 focused Vitest tests, and rollback-only PostgreSQL checks passed. Vite reported its existing chunk-size warning. Hosted throughput remains unmeasured. Rollout requires migration `20261230010000_restore_chrome_push_drain_1m.sql` and redeploying `chrome-push` and `ingest-poll`.

- **Curation Queue Reduction Wave 3 (2026-12-22)** adds 24 verified Pune/PCMC locality pins and expands aliases for seven existing areas. Sale-only posts are rejected before extraction. Incomplete hides sparse unpriced extracts at seven days while preserving their analytics outcome. A read-only hosted Dev preview found 29 sale reclassifications and 84 exact, fresh locality backfills, including 62 to new localities. Backfilled items stay Incomplete for recheck. TypeScript, changed-file ESLint, 120 focused Vitest tests, and rollback-only PostgreSQL/PostGIS checks passed, including migration idempotency and analytics reconciliation. Migration and deployment are pending.

- **Bengaluru geo and essentials seed (2026-12-22)** adds a disabled Bengaluru catalog with 84 pinned localities, 10 hubs, 88 operational metro stations, and 80 OSRM routes. Commute activation and POI links are city-scoped. Waitlist and RentMeUp archive writes use the canonical Bengaluru slug. Disposable PostgreSQL/PostGIS verified seed replay, Pune isolation, mixed-city rejection, anonymous visibility, both city exports, and analytics rollup. TypeScript, changed-file ESLint, 70 focused Vitest tests, and two Chromium analytics checks passed. Hosted migrations, deployment, analytics refresh, and live Geoapify and Overpass imports are pending.

- **Chrome capture wrong-city safeguard (2026-12-23)** adds a keyboard-accessible warning for conflicting page hints, including both supported Pune subreddits. The drain compares post text with both cities' locality catalogs and records clear mismatches as `skipped_prefilter` with `wrong_city` before extraction, link recovery, or publication. The existing schema supports the stage and flag. Verification was local. All 100 focused Vitest tests and 19 Chromium extension tests passed, along with TypeScript, changed-file ESLint, the extension syntax check, and the production build. Vite reported its existing chunk-size warning.

- **Channel ROI Analytics (2026-12-23)** adds an hourly developer snapshot and a sortable dashboard card for Facebook groups, Reddit subreddits and WhatsApp channels. Chrome extension 0.2.1 captures Facebook group metadata, and the Edge Function accepts both old and new payloads. Scratch PostgreSQL 17.5 passed the historical backfill, outcome partition, link healing, analytics reconciliation and RPC authorization checks. One six-row RPC lookup took about 0.5 ms locally. A separate migration replay with PostGIS verified scheduling through a cron fixture. Local verification passed 67 focused Vitest tests, 32 Chromium tests at desktop and mobile sizes, TypeScript, changed-file ESLint, the extension syntax check and the production build. Vite reported its existing chunk-size warning.

- **Skeleton wave loaders (2026-12-23)** share decorative placeholders across public, signed-in and dev routes while keeping cached results visible during refresh. The primitives total 1,160 bytes gzipped before minification. The production entry JS and CSS grew by 1,087 gzip bytes versus `2e2c37f`, with zero new dependencies. TypeScript, changed-file ESLint, the production build, 15 focused Vitest tests, 12 loader Chromium tests and nine Chromium regressions passed. At 1440×900 and 390×844, the loader suite verified geometry, a CLS score of at most 0.02, zero horizontal overflow, buddies anchor alignment, cached filters, paginated search, reduced motion, and pending modal dismissal. Vite reported its existing large-chunk warning.

- **Explore route skeleton (2026-12-23)** renders eight responsive cards while the Discovery chunk downloads. Chromium held the module and then the listings RPC to verify the fallback matched the loading card geometry within 1px and had zero focusable placeholders, real IDs, or horizontal overflow at 1440px and 390px. TypeScript, changed-file ESLint, 2 focused Vitest tests, all 14 skeleton Chromium tests, and the production build passed. Entry assets grew by 662 gzip bytes (320 JS and 342 CSS) versus `4f6efa3`, with no new dependencies. Vite reported its existing large-chunk warning.

- **NoBroker Bengaluru ingestion (2026-12-23)** adds two six-hour sources using the shared NoBroker parser, with up to ten flats pages, twelve PG locality searches and a 40-item processing cap per expanded run. Both citywide searches, flats page two and all twelve seeded PG locality URLs returned HTTP 200 and parsed 20 unique candidates each. The targeted PostgreSQL 17.5 fixture passed migration replay, Pune source isolation, Bengaluru claims, removal rechecks and RPC grants. TypeScript, changed-file ESLint, 101 focused Vitest tests and diff checks passed. Hosted migration and Edge Function deployment are pending.

- **City-scoped Reddit Chrome capture (2026-12-23)** routes Bengaluru and general Pune subreddits to city-specific push sources and preserves the two legacy Pune handles. The extension recognizes the two compound Bengaluru subreddit names in its wrong-city prompt. Channel ROI groups pending and processed Reddit captures by city and subreddit. TypeScript, changed-file ESLint, extension syntax, seven local extension DOM-stub cases, and all 69 focused Vitest tests passed. Disposable PostgreSQL 17.5 verified migration replay, source lookup, enqueue and ROI attribution. Full migration replay with PostgreSQL 19/PostGIS verified claim, deduplication, queue holds under RLS, publication, and ROI authorization. Hosted migration and Edge deployment are pending.

- **Bengaluru MagicBricks and NextFlat ingestion (2026-12-23)** adds city-scoped sources with six-hour and hourly cadences and the existing 40-item cap per expanded poll. Live MagicBricks Bangalore base, fresh and fresh page two each returned HTTP 200 and parsed 30 candidates. NextFlat Bengaluru pages one and two each returned HTTP 200 and parsed 20 source-dated candidates. Both connectors extracted localities and listing-matched photo URLs. TypeScript, changed-file ESLint, 162 focused Vitest tests and whitespace checks passed. Disposable PostgreSQL 17.5 verified migration replay, Bengaluru claims and leases, Pune isolation, NextFlat date rechecks, NoBroker removal handling and RPC grants. Hosted migration and Edge Function deployment are pending.

- **Hyderabad expansion Slice 1 (2026-12-23)** seeds 85 localities, 10 hubs, 57 operational metro stations, and 82 locality-to-metro driving routes from a local OSRM 26.11.0 matrix. Three locality pins snapped to their stations and use the existing straight-line fallback. The shared city configuration supports Hyderabad geocoding, ingest claims, and operator POI and commute tooling. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 verified migration replay, bounds, Pune and Bengaluru seed isolation, and a service-role claim, society cache round trip, save, and publication. Anonymous and authenticated callers could not read the published fixture while Hyderabad was disabled. A rollback-only flag change made the fixture and its hubs visible. TypeScript, changed-file ESLint, 192 focused Vitest tests, and fixture runs of the POI and commute scripts passed. Hosted migration and Edge Function deployment are pending.

- **Hyderabad expansion Slice 2 (2026-12-23)** adds four Hyderabad portal sources, three city-scoped Chrome capture sources, MagicBricks photo routing and Channel ROI attribution. Expanded polls use the shared 40-item cap. All 20 live search requests returned HTTP 200 without redirects. NoBroker Flats pages one and two, the PG citywide search and all 12 PG locality searches each parsed 20 candidates. MagicBricks parsed 30 candidates on each of the base, fresh and fresh page-two searches, with matched photos on 22, 22 and 13 candidates respectively. Both NextFlat pages parsed 20 source-dated candidates, with photos on 15 and 18 respectively.
- The 0.2.2 extension adds Hyderabad to the city picker and mismatch prompt. Chrome-push checks the selected city against the other two locality catalogs before extraction. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 verified two applications of the migration, four Hyderabad polling claims, capture enqueue and publication for Facebook, WhatsApp and Reddit, linkless holds under RLS, Facebook link recovery eligibility, both NoBroker removal rechecks, NextFlat date rechecks and Channel ROI attribution. TypeScript, changed-file ESLint, 211 focused Vitest tests, 23 Chromium extension tests including picker layout at 300 px, 17 targeted Node extension scenarios and diff checks passed. Independent audit and hosted rollout are pending.

- **Hyderabad capture audit fixes (2026-12-23)** give an own-city locality match priority and accept an explicit capture-city mention when it is the only city named as a listing location. Secunderabad remains Hyderabad locality evidence. The seed qualifies the spaced Chandan Nagar and Rajendra Nagar aliases and removes bare BHEL while keeping its colony and township variants. All four B1 and four W1 examples reached deduplication, including cases covered with the original aliases. A mixed-city Secunderabad case passed, and the HYD-to-BLR post with HSR Layout still rejected under Hyderabad and Pune alongside the existing wrong-city regressions. TypeScript and `git diff --check` passed. All 260 Vitest tests across four files and 26 Chromium extension tests passed, including Switch, Continue and Cancel on r/hyderabadrentals. Hosted rollout is pending.

- **Hyderabad public discovery (2026-12-23)** adds Hyderabad to Home, Explore, listing detail and the Channel ROI city filter. Home shares the featured cards, white section, top-anchored previews and detail dialog across all three cities. Search Buddies remains Pune-only. Disposable PostgreSQL 17.5 with PostGIS verified two applications of the flag migration, anonymous summary, discovery and detail visibility, commute hub retrieval, and geo-reader access to 85 localities, 10 hubs and 57 metro stations. Both Hyderabad Chromium checks used the disposable database through a local RPC adapter and verified Home skeletons, previews, details, Explore pins and hub search at 1440×900 and 390×844 with 0px horizontal overflow and zero console or page errors. TypeScript, changed-file ESLint, 16 focused Vitest tests and the production build passed. Vite reported its existing large-chunk warning. The live anonymous city summary confirmed Hyderabad was enabled on 24 Dec 2026.
- The hosted Home, Explore and skeleton regression run passed 27 of 35 tests. Six of the eight failing cases also failed on the unchanged baseline at `82fdd7d`, including the existing Explore gradient assertion. Both Channel ROI browser tests and the desktop Featured Pune test passed in the focused rerun. The Explore commute pagination case passed when rerun alone.

- **Fair photo enrichment and Home detail accessibility (2026-12-23)** gives each eligible city and source pair a turn before considering its next listing, defaults to 20 listings, and schedules the worker every 10 minutes. MagicBricks enrichment searches up to five pages in both base and fresh city feeds and keeps property-matched photos from partial results. The Home detail dialog blocks background interaction, wraps keyboard focus, restores focus to the opening link on Escape, and dismisses when the logo returns to the top of Home. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 replayed 97 prior migrations and verified the new migration with and without a cron fixture. All 13 city and source pairs appeared in the first round against 180 seeded NoBroker listings. TypeScript, changed-file ESLint, the production build, 53 focused Vitest tests, two local Chromium viewport checks, and whitespace checks passed. Vite reported its existing large-chunk warning. Hosted throughput remains unmeasured.
- **MagicBricks photo queue (2026-12-23).** When both photo searches succeed and return no matching photo, enrichment records `no_photo_found` so later listings can advance. A failed search without a matching photo leaves the listing eligible for retry. The missing-rejection test reproduced the bug before the fix. All 47 photo-guard unit tests passed after the fix.

- **Public Explore source tags (2026-12-23).** Explore cards show Social media or Rental site using the developer platform when available and the published source hostname otherwise. The three-tag row includes the developer Test tag when applicable. All 27 focused Vitest tests and both Chromium tests passed. Chromium verified both anonymous labels against hosted Dev at 1440 and 390 px. TypeScript, changed-file ESLint, and the production build passed. Vite reported its existing large-chunk warning. The change is local.

- **Ingested listing galleries (2026-12-23).** Chrome push and photo enrichment score up to six candidates, skip duplicate image bytes, and attach up to three approved photos in room-first quality order. Position zero supplies the cover. Scheduled enrichment defaults to 15 listings and still selects only listings with zero photo rows. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 verified migration replay, service-role grants, duplicate and cap enforcement, public gallery order and cover, queue eligibility, and cleanup of all three positions. TypeScript, changed-file ESLint, and all 256 focused Vitest tests passed. Hosted rollout and batch timing remain pending.

- **Curator approval dates (2026-12-24).** Approving an undated post or one older than 29 days without a confirmation date uses the current Kolkata date. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 reproduced the original rejection, replayed the new migration twice with unchanged function permissions, and passed all 11 SQL cases covering expiry, explicit stale and future dates, and automated publication. TypeScript, 222 focused Vitest tests, and whitespace checks passed. The existing lifecycle SQL fixture returned `HUNT_SOURCE_UNAVAILABLE` at its initial saved-listing check on both the baseline and the updated database. Migration `20261223120000_curator_approve_default_confirm_date.sql` is live in production (commit `027067f`).

- **Mumbai, Chennai and Delhi NCR expansion Slice 1 (2026-12-24).** Seeds 77, 70 and 93 localities, ten employment hubs per city, and 69, 40 and 69 operational metro stations. The three cities stay disabled for public inventory and use the existing straight-line metro fallback. Shared ingest and operator tooling recognize six cities and normalize Delhi NCR aliases. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 passed eight check groups covering replay, existing-city isolation, bounds, aliases, ingest publication and public access. TypeScript, changed-file ESLint, 254 focused Vitest tests, six-city synthetic commute and POI CLI runs, and whitespace checks passed. The live backend migration history confirms this seed was applied. On 24 Dec 2026, its anonymous summary returned all three cities with public access disabled.

- **Mumbai, Chennai and Delhi NCR expansion Slice 2 (2026-12-24).** Seeds 11 portal sources and nine city-scoped Chrome-push sources. Live probes with the shared portal headers returned 79 direct HTTP 200 responses with parsed candidates. Delhi NCR uses canonical NoBroker URLs for Delhi, Gurgaon and Noida, five MagicBricks markets, and the Gurugram and Noida NextFlat feeds. NextFlat Chennai redirected to its generic flats page and was excluded. Multi-market searches interleave candidates before the 40-item cap. Chrome Capture 0.3.0 adds six city choices and Switch, Continue and Cancel prompts.
- Disposable PostgreSQL 17.5 with PostGIS 3.5.3 reproduced the missing claims before the migration, then passed two replays with preserved source rows, function owners and grants. Portal claims and rechecks passed, and all six cities passed Chrome enqueue, publication, linkless holds, Facebook link recovery and Channel ROI checks. TypeScript, changed-file ESLint, extension syntax, 291 focused Vitest tests, 38 Chromium tests and whitespace checks passed. Chromium measured two picker rows and zero horizontal overflow at 300 px. On 24 Dec 2026, the live backend migration history showed the source migration applied. Supabase listed Chrome push v30, ingest poll v45, and photo enrichment v21 as active. The repository manifest confirms Chrome Capture 0.3.0 is available to load unpacked.

- **Six-city expansion audit fixes B1 and W1–W4 (2026-12-24).** Only Pune wanted-seeker posts can write to Search Buddies, with an explicit Pune slug. Chrome capture ignores Old Madras Road, Mumbai and Bombay road names, and Delhi Public School as city evidence. The Chennai locality seed keeps qualified OMR names. The seed adds 13 Mumbai aliases and five Delhi NCR aliases and qualifies Bengaluru’s JB Nagar alias to resolve its collision with Mumbai. TypeScript, whitespace checks, and all 303 focused Vitest tests passed across three files. Disposable PostgreSQL 17.5 with PostGIS 3.5.3 passed eight rollback-only seed check groups, matched 24 of 24 expected locality labels, and found zero cross-city collisions and zero duplicate Mumbai labels, including after normalization. The highest commute pair count was 930 in Delhi NCR. The deployment check covered the two expansion migration versions listed in the live backend history.

### 2026-12-18 · Remaining pages (`/faq`, `/support`, `/waitlist`, `404`), UI polish, and +78 live Pune listings

- **Remaining pages & wiring:** Following a 3-model editorial design council, Codex (`gpt-6.2-sol`, `low`) created [Faq.tsx](src/pages/Faq.tsx), [Support.tsx](src/pages/Support.tsx), [NotFound.tsx](src/pages/NotFound.tsx), [pages.css](src/pages/pages.css), and [pages-ui.spec.ts](tests/pages/pages-ui.spec.ts), upgraded [Waitlist.tsx](src/waitlist/Waitlist.tsx) (preserving form fields, `/api/waitlist` submission, and mobile-first ordering), and wired routes/links in [App.tsx](src/App.tsx), [Navbar.tsx](src/components/Navbar.tsx), and [Home.tsx](src/home/Home.tsx). Applied quick review polish on `.fullbtn` contrast in [detail.css](src/discover/detail.css), `/support` headline/step-number alignment and equal-height columns, and `Sign in` / `☰` button order in [Navbar.tsx](src/components/Navbar.tsx).
- **Live supply expansion:** Executed live `ingest-poll` + vetted queue publish (`+78` priced, non-broker Pune listings across Telegram, MagicBricks, NoBroker, and FlatMate, filtering out a ₹35.75L outlier), bringing live Pune supply to **207 real URL-backed vacancies** + **84 OSM directory PGs** (**291 total**) and **14 real Search Buddies**, and triggered `enrich-photos`.
- **Observed verification:** `npm run lint`, `npx tsc --noEmit`, `npm run build`, and all **13/13** Playwright tests (`pages-ui.spec.ts`, `waitlist.spec.ts`, `home.spec.ts`) passed with **0px horizontal overflow**, **0 console errors**, and **0 instances of messaging-app branding** at `1440×900` and `390×844`.
- **1-click Google Sign-In (`/choose`) & interactive `/support` v2:** Codex (`gpt-6.2-sol`, `low`) refactored [Choose.tsx](src/auth/Choose.tsx) and [choose.css](src/auth/choose.css) to a single 1-click **Continue with Google** screen with return-intent banners and quiet `After sign-in` destination pills (22/22 sign-in, homepage, and tenant workspace Playwright tests passed), and built [20261218110000_support_tickets.sql](supabase/migrations/20261218110000_support_tickets.sql) (`private.support_tickets` + `public.submit_support_ticket` RPC, pushed to hosted Dev) + redesigned [Support.tsx](src/pages/Support.tsx) with 4-topic progressive disclosure, `SUP-XXXXXX` reference confirmation, self-service shortcuts, and safety guardrail (10/10 Playwright tests passed, `0px` overflow at `1440×900` & `390×844`, `0` console errors, `0` `"private messaging"`).
- **Flagship `/post` & `/post?intent=flatmate` redesign (Council #8):** Following a 3-model flagship design lab, Codex (`gpt-6.2-sol`, `low`) ported the 5-chapter Guided Architectural Chapter Desk into [PostRoom.tsx](src/post/PostRoom.tsx), [post-room.css](src/post/post-room.css), [TenantAccess.tsx](src/post/TenantAccess.tsx), [post.css](src/post/post.css), [Hunt.tsx](src/hunt/Hunt.tsx), and [HuntMap.tsx](src/hunt/HuntMap.tsx) with Roman-numeral progressive chapters (`I–V`), collapsible AI autofill, matte-framed live proof stage, `4/4 ready` progress indicator, and full live autofill/publish/photo APIs. Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, and **9/9** Playwright tests ([post-requests-ui.spec.ts](tests/post/post-requests-ui.spec.ts) & [connect.spec.ts](tests/connect/connect.spec.ts)) with `0px` horizontal overflow, `0` console errors, and `0` `"private messaging"` at `1440×900` and `390×844`.
- **Flagship `/import` (AI Import) redesign (Architectural Receipt Desk):** Following an 8-variant 3-model design lab, Codex (`gpt-6.2-sol`, `low`) ported the winning 3-zone Architectural Receipt Desk into [Import.tsx](src/import/Import.tsx), [import.css](src/import/import.css), and [Hunt.tsx](src/hunt/Hunt.tsx) (collapsible top source drawer, ruled `01–03` review & 5 honest charges canvas, sticky right receipt & readiness rail) while preserving 100% of production draft loading/saving, private source image upload/crop/GPS/expiry, AI extraction, curation preview, and saved-lead access. Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, and **14/14** Playwright tests ([import-ui.spec.ts](tests/import/import-ui.spec.ts) & [import.spec.ts](tests/import/import.spec.ts)) with `0px` horizontal overflow, `0` console errors, `0` CSS gradients, and `0` `"private messaging"` at `1440×900` and `390×844`.
- **My Hunt popup modals (Manual Lead Precision Split Modal & Listing Detail popups):** Following a 3-model modal lab, Codex (`gpt-6.2-sol`, `low`) created [ManualLeadModal.tsx](src/hunt/ManualLeadModal.tsx) and [manual-lead-modal.css](src/hunt/manual-lead-modal.css) and updated [Hunt.tsx](src/hunt/Hunt.tsx), [hunt.css](src/hunt/hunt.css), and [App.tsx](src/App.tsx). Clicking `+ Add manual lead` (or visiting `/hunt/new`) opens the two-pane Astra Precision Split Modal with live honest-cost receipt directly over `My Hunt`, clicking manual leads reopens the pre-filled edit modal in place, and clicking Explore favourites (`source_ref`) opens the existing Listing Detail popup directly over `My Hunt`. Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, and **12/12** focused Playwright tests ([hunt-ui.spec.ts](tests/hunt/hunt-ui.spec.ts) & [hunt.spec.ts](tests/hunt/hunt.spec.ts)) with `0px` horizontal overflow, `0` console errors, `0` CSS gradients, and `0` `"private messaging"` at `1440×900` and `390×844`.
- **Supabase Analytics, Google Profile Sync & Realtime Live Viewers:** Codex (`gpt-6.2-sol`, `low`) created [20261218160000_analytics_and_profiles.sql](supabase/migrations/20261218160000_analytics_and_profiles.sql) (`private.user_profiles` auto-synced & backfilled from `auth.users`, 30-min session-deduped `private.analytics_events` + `private.listing_view_counts`, and `public.track_event` / `public.listing_view_count` / `public.hot_listings` RPCs — pushed to hosted Dev `cbrdkbgfgrricmimeaed`), plus [track.ts](src/analytics/track.ts), [useListingEngagement.ts](src/analytics/useListingEngagement.ts), and updates in [App.tsx](src/App.tsx), [ListingDetail.tsx](src/discover/ListingDetail.tsx), and [detail.css](src/discover/detail.css) adding zero-cookie route view tracking and Supabase Realtime Presence (`● X viewing now` + `X views`). Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, local Postgres checks, and [engagement.integration.test.ts](tests/discover/engagement.integration.test.ts) + [engagement.spec.ts](tests/discover/engagement.spec.ts) (`0px` overflow at `390px`).
- **`/explore` Social/Portal Source & Has-Contact Filters + `/faq` & `Cities` Polish:** Codex (`gpt-6.2-sol`, `low`) added [20261218170000_source_and_contact_filters.sql](supabase/migrations/20261218170000_source_and_contact_filters.sql) (pushed to hosted Dev `cbrdkbgfgrricmimeaed`, verified live `discover()` HTTP 200: `111` Social & direct, `85` Portals, `64` Has contact) and updated [ExploreControls.tsx](src/discover/ExploreControls.tsx), [catalog.ts](src/discover/catalog.ts), [explore.css](src/discover/explore.css), [navbar.css](src/components/navbar.css), and [explore.spec.ts](tests/discover/explore.spec.ts) with a 1-click **Social & direct** command-bar pill and **Source & contact** drawer controls (`Social & direct (free)`, `Portals`, `Has contact number`). Followed by quick spacing polish on `/faq` ([pages.css](src/pages/pages.css)) and flush `62px` scrolled-bar `#popular-cities` landing ([Navbar.tsx](src/components/Navbar.tsx), [home.css](src/home/home.css)).
- **Multi-photo upload (up to 4 photos) on `/post`:** Codex (`gpt-6.2-sol`, `low`) created [20261218180000_multi_room_photos.sql](supabase/migrations/20261218180000_multi_room_photos.sql) (slot `position 0..3` per listing, ordered `gallery` in `listing_photos` — applied to hosted Dev `cbrdkbgfgrricmimeaed`) and updated [tenant-media.ts](supabase/functions/_shared/tenant-media.ts) (deployed `tenant-media` Edge Function), [PostRoom.tsx](src/post/PostRoom.tsx), [RoomPhoto.tsx](src/post/RoomPhoto.tsx), [post-room.css](src/post/post-room.css), [ListingDetail.tsx](src/discover/ListingDetail.tsx), and [data.ts](src/connect/data.ts) with cover selection, per-photo removal, and ordered multi-photo detail gallery while keeping `/import` at 1 photo. Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, **8/8** browser tests ([post-requests-ui.spec.ts](tests/post/post-requests-ui.spec.ts)), **18/18** photo-guard tests, and [connect.integration.test.ts](tests/connect/connect.integration.test.ts) (`0px` overflow at `1440×900` & `390×844`).
- **All 36 Pune localities, `/explore` generic Location filter & portal URL-slug BHK extraction:** Codex (`gpt-6.2-sol`, `low`) added [20261218190000_add_pune_localities.sql](supabase/migrations/20261218190000_add_pune_localities.sql) (`8` newly mapped localities including Wadgaon Sheri → `61` total Pune localities on hosted Dev `cbrdkbgfgrricmimeaed`), shared [puneLocalities.ts](src/puneLocalities.ts) wired across [Home.tsx](src/home/Home.tsx), [PostSearch.tsx](src/buddies/PostSearch.tsx), and [ExploreControls.tsx](src/discover/ExploreControls.tsx) / [Discovery.tsx](src/discover/Discovery.tsx) / [explore.css](src/discover/explore.css) (replacing IT-hub-only `Near office` with a searchable **Location** picker covering all localities, IT hubs, free-text search, and custom pin), and updated [connectors.ts](supabase/functions/_shared/ingest/connectors.ts) + [normalize.ts](supabase/functions/_shared/ingest/normalize.ts) to extract BHK from portal URL slugs (backfilled **31** live listings on hosted Supabase). Verified `npm run lint`, `npx tsc --noEmit`, `npm run build`, **8/8** Explore Playwright tests ([explore.spec.ts](tests/discover/explore.spec.ts)), **2/2** picker tests ([post-search-ui.spec.ts](tests/buddies/post-search-ui.spec.ts)), and **31/31** ingest unit tests ([ingest.unit.test.ts](tests/ingest/ingest.unit.test.ts)).
- **`/account` Page & Delete Account + `/explore` Map Fullscreen/Icon Rail & Highest-Price Sorts + Site Polish:** Codex (`gpt-6.2-sol`, `low`) created [Account.tsx](src/account/Account.tsx), [account.css](src/account/account.css), [20261218210000_account_settings_and_delete.sql](supabase/migrations/20261218210000_account_settings_and_delete.sql), [delete-account/index.ts](supabase/functions/delete-account/index.ts), and [account-ui.spec.ts](tests/account/account-ui.spec.ts) (applied migration + deployed `delete-account` Edge Function to hosted Dev `cbrdkbgfgrricmimeaed`), and upgraded [Discovery.tsx](src/discover/Discovery.tsx), [ExploreControls.tsx](src/discover/ExploreControls.tsx), [explore.css](src/discover/explore.css), [detail.css](src/discover/detail.css), and [explore.spec.ts](tests/discover/explore.spec.ts) with Highest monthly/move-in sorts, fullscreen map popup (with top-right `×`), bottom-right map icon stack (Drop office pin / Reset map clearing pin / Fullscreen), and Hide map above `+ / −` (**10/10** Explore + **2/2** Account Playwright tests passed). Followed by quick UX polish: Google display name & aligned `1240px` inner width in `<Navbar />`, `All filters` moved last, plain mousewheel map zoom across all 3 maps, consent-only `DisclaimerModal`, exact-size centered `See all Pune homes` card, and `ListingDetail` popup bar cleanup (`Open full page` in new tab).

### 2026-12-17 · Homepage UX polish, `/post-search`, Explore performance, and unified production `<Navbar />`

- **Batch 1 — Homepage & Explore UX/performance (commit `e7d33ed`):** Codex (`gpt-6.2-sol`, `low`) implemented the 10-card Featured Homes in Pune carousel + 11th `See all Pune homes →` tile (`src/home/Listings.tsx`, `src/home/home.css`), dual-POV `Find a flatmate` band with `Post a spare room →` (`/post?intent=flatmate` prefill), first-visit aggregator disclaimer modal (`src/components/DisclaimerModal.tsx`), dedicated `/post-search` 4-chapter flat-search composer (`src/buddies/PostSearch.tsx`, `tests/buddies/post-search-ui.spec.ts`), and Explore map/detail performance fixes (`src/discover/Discovery.tsx`, `DiscoveryMap.tsx`, `ListingDetail.tsx`, `explore.css`: memoized 215+ markers, `initialCard` placeholderData + `60s` detail cache + hover/pin prefetch, `.mini .heart` click-interception fix, single-pin RPC lookup, 4-column no-map grid, and smooth card `Map` zoom-in). All targeted Playwright suites (`home.spec.ts`, `post-search-ui.spec.ts` 14/14, `explore.spec.ts` + `detail.spec.ts` 8/8, and 37/37 disclaimer regression checks), `eslint .`, `tsc --noEmit`, and `vite build` passed.
- **Unified production `<Navbar />`:** Codex (`gpt-6.2-sol`, `low`) implemented the shared auth-dependent navbar in [Navbar.tsx](src/components/Navbar.tsx) and [navbar.css](src/components/navbar.css) across all six route shells (`Home.tsx`, `ExploreControls.tsx`, `ListingDetail.tsx`, `Hunt.tsx`, `Choose.tsx`, `Waitlist.tsx`) with `@scope (...) to (.ghj-nav-root)` CSS isolation. Features adaptive smoked glass over the homepage hero transitioning to frosted warm ivory on scroll and solid ivory on inner pages, circular `☰` menu + translucent `Sign in` pill for guests, right-side favourites heart (`♡` + saved count) + compact account pill for signed-in users, slim `266px` bento popover (`AI Import`, `Post a Room`, `Post your search`, `Requests` w/ pending badge, `FAQ`, `Support`, `Sign out`), keyboard navigation, and mobile drawer.
- **Observed verification:** `npm run lint`, `npx tsc --noEmit`, `npm run build`, and all **35/35** Playwright UI tests across `home.spec.ts`, `explore.spec.ts`, `detail.spec.ts`, `post-search-ui.spec.ts`, `post-requests-ui.spec.ts`, `hunt-ui.spec.ts`, and `choose-ui.spec.ts` passed with **0px horizontal overflow** and **0 instances of messaging-app branding** at `1440×900` and `390×844`.

### 2026-12-16 · Warm editorial 1:1 UI integration (All 7 of 7 screens)

Following locked single-screen HTML templates, Codex ported all seven screens one-by-one with scoped CSS (`'House'` variable font extracted to `public/fonts/House.woff2`, zero messaging-app branding, zero invented stock images, hosted Dev strictly read-only):

- **Pass 1 — Homepage (`/`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `04-astra-split-storytelling.html` across `src/home/{Home.tsx,Listings.tsx,People.tsx,home.css}`, `src/App.tsx`, `public/images/*`, and `tests/homepage/home.spec.ts`. Side-by-side Playwright audit at `1440×900` and `390×844` confirmed exact section order, live Pune count, `House` font (`89.28px` hero), `0px` horizontal overflow, `0` broken images, and `0` console errors.
- **Pass 2 — Explore Pune (`/explore`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `04-council.html` across `src/discover/{Discovery.tsx,DiscoveryMap.tsx,ExploreCard.tsx,ExploreControls.tsx,ExploreIcon.tsx,explore.css}` and `tests/discover/explore.spec.ts`. Side-by-side verification confirmed left-hand MapLibre GL map (`Drop office pin`, `Reset map`, floating legend), single-row filter bar, live cost-ledger cards, `Hide map` 3-column grid toggle, `0px` overflow desktop & mobile, and `0` console errors.
- **Pass 3 — Property Detail Modal & Standalone Pages (`/explore?open=...`, `/listing/:id`, `/place/:id`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `07-council-a.html` across `src/discover/{ListingDetail.tsx,DetailIcon.tsx,DetailLocation.tsx,DetailReceipt.tsx,detail.css}` and `tests/discover/detail.spec.ts`. All **8/8** read-only Playwright tests passed, and side-by-side screenshot verification confirmed the centered `864×864` (`60vw × 96vh`) modal over `/explore`, exact `388px / 388px` 50/50 split (`01 The home` + `02 The honest receipt`), source-only `Go to original post ↗` visibility, MapLibre commute tether, standalone `.fp-grid` + sticky `.rail`, `0px` overflow at `1440×900` and `390×844`, and `0` console errors.
- **Pass 4 — My Hunt (`/hunt`, `/hunt/new`, `/hunt/:id`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `my-hunt.html` across `src/hunt/{Hunt.tsx,HuntMap.tsx,Comparison.tsx,charges.tsx,LeadCosts.tsx,hunt.css}` and `tests/hunt/hunt-ui.spec.ts`. After a 1-line `GeoJSON` type-annotation fix in `src/hunt/HuntMap.tsx`, `npm run lint`, `npm run build`, all **6/6** Playwright tests, and side-by-side visual verification passed with `0px` overflow and `0` console errors.
- **Pass 5 — AI Import (`/import`, `/import/:id?`, `/curator/intake/:id?`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `import.html` across `src/import/{Import.tsx,ImportCharges.tsx,import.css}` and `tests/import/import-ui.spec.ts`. All **4/4** read-only Playwright tests and side-by-side visual checks confirmed the `493px / 627px` (`44/56`) split, espresso/gold `.cost-card`, 3 source tabs, city chips, image crop/GPS handling, `0px` overflow desktop & mobile, and `0` console errors.
- **Pass 6 — Post a Room & Intro Requests (`/post`, `/requests`):** (`gpt-6.2-astra`, `medium`) 1:1 port of `post-and-requests.html` across `src/post/{PostRoom.tsx,RoomPhoto.tsx,TenantAccess.tsx,post.css}`, `src/connect/Requests.tsx`, and `tests/post/post-requests-ui.spec.ts`. All **4/4** read-only Playwright tests and side-by-side visual checks confirmed the `62/38` split, `.autofill` card, sticky live preview card, `.ws-tabs` badge, `My posted rooms` + `Incoming private intro requests` inbox, `0px` overflow, and `0` console errors.
- **Pass 7 — Sign In & Role Picker (`/choose`, `/auth/callback`):** (`gpt-6.2-sol`, `medium`) 1:1 port of `auth-choose.html` across `src/auth/{Choose.tsx,choose.css}` and `tests/auth/choose-ui.spec.ts`. All **7/7** read-only Playwright tests and side-by-side visual checks confirmed pixel-identical Step 1/Step 2 warm gold-accent cards, Google OAuth, intent-based return hints, dev-only test account form, `0px` overflow, and `0` console errors.
- **Combined 7-screen regression & production deploy:** `eslint .`, `tsc --noEmit && vite build` (`999ms`), and all **29/29** combined read-only Playwright tests across all seven screens passed with `0px` overflow and `0` console errors. Deployed to Cloudflare Pages production (`https://gharjanahai.com`, build `https://c3418f3f.gharjanahai.pages.dev`) and verified HTTP 200 delivery across routes, `House.woff2` (`font/woff2`), and hero/city assets.

### 2026-12-16 · Automated ingestion Step 3A (`pg_cron` fix, 53 Pune localities, zero-LLM portals)

- **Implementation & live-HTML verification loop:** Codex (`gpt-6.2-sol`, `low`) created [20261216140000_ingest_automation_and_localities.sql](supabase/migrations/20261216140000_ingest_automation_and_localities.sql) and updated [normalize.ts](supabase/functions/_shared/ingest/normalize.ts), [connectors.ts](supabase/functions/_shared/ingest/connectors.ts), and [ingest.unit.test.ts](tests/ingest/ingest.unit.test.ts). Live-HTML verification caught three real-world portal mismatches (NoBroker PG omitting JSON-LD `ItemList`, FlatMate PG requiring `/pg/<id>` instead of 404 `/flat/<id>`, and FlatMate `/flatmates-in-pune` returning room-seekers rather than vacancies); Codex (`gpt-6.2-sol`, `low`) applied all three fixes and passed **27/27** ingestion unit tests, `lint`, and `build`.
- **Live deployment & observed poll:** Pushed the migration and deployed `ingest-poll` to hosted Dev (`cbrdkbgfgrricmimeaed`). Direct invocation of `select private.trigger_ingest_poll()` succeeded with HTTP 200 (resolving the `gjh_ingest_writer` Vault `_crypto_aead_det_decrypt` cron failure) and pulled **35 new queued listings** across `magicbricks_pune` (14), `flatmate_pg_pune` (10), `nobroker_pg_pune` (9), and Telegram (2) at zero LLM cost for all portal items. Publishing brought live Pune supply to **124 real URL-backed vacancies** (53 rooms, 46 full flats, 25 PG vacancies) + **86 OSM directory PGs** = **210 real live listings** across **53 Pune localities** and **9 active automated sources**.

### 2026-12-16 · Photo pipeline, NSFW moderation & photo-first ranking (Step 3B)

- **Implementation:** Codex (`gpt-6.2-sol`, `low`) created [20261216150000_photo_pipeline_and_ranking.sql](supabase/migrations/20261216150000_photo_pipeline_and_ranking.sql), [photo-guard.ts](supabase/functions/_shared/photo-guard.ts), and [photo-guard.unit.test.ts](tests/ingest/photo-guard.unit.test.ts), and updated [tenant-media](supabase/functions/_shared/tenant-media.ts) and [connectors.ts](supabase/functions/_shared/ingest/connectors.ts). The migration extends `private.room_photos` for platform-fetched and tenant photos (`source_origin`, `quality_score`, `moderation_status`), exposes approved photos for curated vacancies via `listing_photos()`, adds service-role `attach_ingested_photo()` and expired-listing cleanup RPCs, and updates `public.discover()` to rank verified good-photo listings (`quality_score >= 3`) first on default browse/homepage while preserving cursor pagination. `tenant-media` now gates uploads through OpenAI's free `omni-moderation-latest` image moderation API.
- **Verification & live rollout:** All **33/33** unit tests, `lint`, and `build` passed. Pushed the migration and deployed `tenant-media` and `ingest-poll` to hosted Dev (`cbrdkbgfgrricmimeaed`). Attached **14 vetted, EXIF-stripped WebP room/apartment photo pairs** (`188 KB` thumbs + `724 KB` details = `912 KB` total, ~13 KB/thumbnail; rejecting text flyers and poor-quality shots) via `attach_ingested_photo()` to `tenant-listing-photos` Storage and verified live rendering on `https://gharjanahai.com` (Homepage Featured Homes, Explore Pune, and Property Detail modal).

### 2026-12-16 · Automated `enrich-photos` Edge Function & detail title polish (Step 3C)

- **Implementation:** Codex (`gpt-6.2-sol`, `low`) created [20261216153000_enrich_photos_rpcs.sql](supabase/migrations/20261216153000_enrich_photos_rpcs.sql), [enrich-photos.ts](supabase/functions/_shared/enrich-photos.ts), and [enrich-photos/index.ts](supabase/functions/enrich-photos/index.ts), registered hourly `pg_cron` job `gharjanahai-enrich-photos` (`15 * * * *`), added 3 pure enrichment unit tests in [photo-guard.unit.test.ts](tests/ingest/photo-guard.unit.test.ts), and polished trailing locality duplication in [ListingDetail.tsx](src/discover/ListingDetail.tsx).
- **Observed live verification:** All **36/36** unit tests, `lint`, and `build` (`981ms`) passed. Pushed the migration, deployed `enrich-photos` to hosted Dev (`cbrdkbgfgrricmimeaed`), and redeployed the frontend to Cloudflare Pages (`https://98e853c5.gharjanahai.pages.dev` / `https://gharjanahai.com`). Direct invocation of `select private.trigger_enrich_photos()` returned HTTP 200 with `{"cleaned":0,"processed":12,"attached":4,"flagged_nsfw":0,"rejected_quality":1,"skipped":7,"errors":0}` — bringing live verified photo-backed Pune listings to **18** with ongoing automated hourly moderation, quality gating, and expired-photo cleanup.

### 2026-12-16 · Search Buddies `wanted_seeker` routing & source-linked cards (Step 3D)

- **Implementation:** Codex (`gpt-6.2-sol`, `low`) created [20261216160000_search_buddies_source_routing.sql](supabase/migrations/20261216160000_search_buddies_source_routing.sql) and updated [runner.ts](supabase/functions/_shared/ingest/runner.ts), [ingest.unit.test.ts](tests/ingest/ingest.unit.test.ts), [data.ts](src/buddies/data.ts), and [People.tsx](src/home/People.tsx). Clean `wanted_seeker` posts with a matched Pune locality (skipping channel promo spam) now route into deduplicated, source-linked Search Buddies via `upsert_ingested_buddy()` while retaining `rejected_intent` accounting on `ingest_items`. `list_search_buddies('pune')` returns up to 12 active cards ranked real-first; source-linked buddy cards render **View post ↗** alongside their Reddit/Telegram source label while native/demo cards retain private **Connect**.
- **Observed live verification:** All **37/37** unit tests (`ingest.unit.test.ts` 28/28, `photo-guard.unit.test.ts` 9/9), `eslint .`, and `tsc --noEmit && vite build` (`884ms`) passed. Pushed the migration, deployed `ingest-poll` to hosted Dev (`cbrdkbgfgrricmimeaed`), seeded **6 verified real Pune seekers** (4 from `r/PuneFlat_Flatmates`, 2 from `@pune_flats_pg_Room`) via `upsert_ingested_buddy()`, and deployed the frontend to Cloudflare Pages production (`https://31f1d583.gharjanahai.pages.dev` / `https://gharjanahai.com`). Live read-only Playwright verification on `https://gharjanahai.com/` confirmed 9 rendered Search Buddy cards (6 real Pune seekers ranked first with `View post ↗` permalinks + 3 demo cards below with `Connect`), `0px` horizontal overflow, `0` console errors, and `0` occurrences of `"private messaging"`.

### 2026-12-16 · Security audit hardening, recommendation ranking, clean Telegram photos & 52-locality Geoapify refresh (Pass 4)

- **Independent security & bug audit:** Claude Opus 5.5 (`medium`) audited the full codebase read-only (`0` Critical, `4` High, `9` Medium findings).
- **Backend ranking, security fixes & cloud commutes (Pass 4A/4C/4D):** Codex (`gpt-6.2-sol`, `low`) created [20261216170000_ranking_security_and_commute_rpc.sql](supabase/migrations/20261216170000_ranking_security_and_commute_rpc.sql), [20261216173000_catalog_card_source_url.sql](supabase/migrations/20261216173000_catalog_card_source_url.sql), [20261216174500_rank_priced_before_unpriced.sql](supabase/migrations/20261216174500_rank_priced_before_unpriced.sql), and [commute-matrix.ts](supabase/functions/_shared/commute-matrix.ts), and updated [photo-guard.ts](supabase/functions/_shared/photo-guard.ts), [tenant-media.ts](supabase/functions/_shared/tenant-media.ts), [enrich-photos.ts](supabase/functions/_shared/enrich-photos.ts), [runner.ts](supabase/functions/_shared/ingest/runner.ts), and [config.jsonc](supabase/config.jsonc):
  - **Recommendation ranking (`rank_score` in `public.discover()`):** Priced listings (`+50`) with clean unwatermarked photos (`+60`), deposit/multi-charge completeness (`+10`), and metadata (`+5`) rank highest, followed by priced watermarked portal photos (`+20`), priced text-only ledger cards, unpriced listings (capped below every priced listing), and OSM directory PGs (`0`). Also exposes `source_url` directly on `catalog_card()` (eliminating N+1 detail fetches) and builds map pins on page 1 only (`cursor_value is null`).
  - **Security & reliability fixes:** Fail-closed OpenAI moderation on BOTH thumbnail and detail variants in `tenant-media`, streaming byte-cap enforcement for chunked uploads (820 KB), transient `moderation_unavailable` retry without permanent NSFW flagging, `no_photo_found` recording + Telegram-first photo queue (dropping `flatmate` to prevent batch stalls), HTTPS CDN host allowlist + secret-length validation in `enrich-photos`, restored buddy `contact_channel` and length constraints, humanized buddy tags, and `verify_jwt: false` for `cleanup-imports`.
- **Frontend ranking, footer disclaimer, buddy inbox & headers (Pass 4B):** Codex (`gpt-6.2-sol`, `low`) updated [Listings.tsx](src/home/Listings.tsx), [Home.tsx](src/home/Home.tsx), [home.css](src/home/home.css), [Discovery.tsx](src/discover/Discovery.tsx), [catalog.ts](src/discover/catalog.ts), [Requests.tsx](src/connect/Requests.tsx), and added [public/_headers](public/_headers). Homepage Featured Homes now excludes watermarked NoBroker/MagicBricks portals (kept searchable on `/explore`), `Find a flatmate` loads up to 12 rooms so Female & Male tabs both populate, Explore defaults to **Recommended** with explicit **Freshest first** date sort, `/requests` adds a **My flat searches** inbox (`accept`/`decline`/`delete`), and the footer displays the non-profit aggregation & instant-removal disclaimer.
- **Observed live rollout & verification:**
  - All **46/46** unit tests (`ingest.unit.test.ts` 28/28, `photo-guard.unit.test.ts` 18/18), `eslint .`, `tsc --noEmit && vite build` (`1.05s`), and **11/11** targeted Playwright UI tests passed.
  - Applied all 3 migrations and deployed `enrich-photos`, `tenant-media`, `ingest-poll`, and `cleanup-imports` to hosted Dev (`cbrdkbgfgrricmimeaed`).
  - Executed cloud Geoapify Route Matrix refresh via `enrich-photos` (`action: "refresh_commutes"`): HTTP 200, **`936` motorbike + car baseline cells** published atomically (`version e5f28792-cfc6-417b-a63a-e06dda5e934e`) covering all 52 mapped Pune localities × 9 IT hubs.
  - Published **5 additional priced, photo-backed Telegram listings** and ran Telegram-first `enrich-photos` batches (HTTP 200, `0` errors), bringing clean unwatermarked Telegram photos to **7** live listings (24 real photo-backed Pune listings total across 129 real published vacancies + 86 OSM directory PGs = **215 real live listings**).
  - Deployed frontend + `_headers` to Cloudflare Pages production (`https://79ca83f0.gharjanahai.pages.dev` / `https://gharjanahai.com`) and verified live security headers (`X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`), `0` console errors, `0` N+1 `listing_detail` calls, `0` NoBroker cards on Homepage, `0px` horizontal overflow, and clean unwatermarked photos leading Homepage & `/explore`.

### 2026-12-15–16 · Real Pune supply scale-up and expanded automated channels

- **Supply growth (20 → 89 real URL-backed Pune vacancies + OSM directory PGs).** Published 41 queued real `ingest-poll` vacancies (NoBroker, Telegram, FlatMate) plus 17 verified manual browser-capture offers from Pune Reddit and Facebook groups (preserving exact post permalinks). Added two additional active public Pune Telegram channels (`@pune_rooms_rental` and `@pune_pg_flats`) to `private.ingest_sources` (6 active automated sources total), executed live `ingest-poll` runs, and published 11 more verified vacancies (52 rooms, 32 full flats, 5 PG vacancies = **89 real published vacancies** live alongside OSM PG pins).
- **Pipeline audit for Step 3.** Isolated the `pg_cron` job failure (`private.trigger_ingest_poll()` owned by `gjh_ingest_writer` lacks Vault `_crypto_aead_det_decrypt` permission), cataloged 44 real extracted listings currently held on `locality_unmatched` pending additional Pune localities/aliases and substring matching, and verified HTTP 200 SSR responses for MagicBricks Pune Flats, FlatMate Flatmates/PGs, and NoBroker PGs.

### 2026-12-13 · Automated ingestion foundation (P0/P1) and homepage data RPCs

- **Backend ingestion pipeline.** Codex (`gpt-6.2-astra`, via T3 Code orchestration) implemented the `ingest_sources` / `ingest_runs` / `ingest_clusters` / `geocoded_societies` / `ingest_items` schema, deduplication and locality-matching RPCs, and the `ingest-poll` Edge Function supporting public Telegram `t.me/s/` channels, zero-LLM portal connectors (`flatmate_pune` `__NEXT_DATA__`, `nobroker_pune` JSON-LD `ItemList`), and Reddit OAuth scaffolding. Codex also added homepage RPCs (`city_summary`, `featured_vacancies`, and `search_buddies`) for live city counts and flatmate discovery. Local checkpoint commit `c8c1989`.
- **Observed checks.** `npm run lint` and `npm run build` passed cleanly prior to `c8c1989`, and live `ingest-poll` invocations against hosted Dev (`cbrdkbgfgrricmimeaed`) returned HTTP 200 across `pune_loksevak`, `pune_flats_pg_Room`, `flatmate_pune`, and `nobroker_pune`.

### 2026-12-12 · Live launch, Geoapify refresh, Google OAuth, and browser QA polish

- **Real Pune supply and OSM cleanup.** The participant seeded 20 verified, fresh, URL-backed Pune vacancies across 13 neighborhoods (11 Reddit, 2 Facebook, and 7 Telegram with exact `t.me/pune_loksevak/<id>` message links). They mapped 65 nearby OpenStreetMap PGs within 5 km to named Pune localities, hid 44 duplicate or irrelevant college and non-PG entries, leaving 84 clean Pune PGs, and corrected a misleading Kharadi Facebook room title.
- **Cloudflare Pages deployment.** The participant deployed the frontend and `/api/waitlist` Pages Function with production secrets configured. Live smoke checks returned HTTP 200 for `GET /`, `/waitlist`, and `/auth/callback`. Invalid and valid waitlist POSTs returned 400 and 200 respectively. The participant removed the smoke row. [Live app](https://gharjanahai.com)
- **Google OAuth.** The participant configured the Supabase Auth `site_url`, the `/auth/callback` redirect allowlist, and the Google OAuth provider via `supabase config push`. In Chrome, live sign-in, guest save-and-resume, and idempotent re-save passed with zero console errors.
- **Live Geoapify commute refresh.** The participant ran `scripts/refresh-commutes.ts` for 24 Pune localities and nine IT hubs. All 432 motorbike and car free-flow baseline cells were populated with zero nulls in atomic version `ed703391-cd1b-4cba-abdd-6614c67e7709`. The live anonymous `commute_context` RPC returned real baselines for 20/20 real vacancies and nearby PGs.
- **Browser QA and Flow 5.** Codex, invoked through T3 Code orchestration and Codex Desktop, clarified approximate-area distances and displayed `Unknown` for totals when every charge was unknown. The pass enabled `cooperativeGestures: true` on maps, placed commute attribution in a single discovery-card footer, added a My Hunt link to detail headers, compacted the mobile header, centered the waitlist card, put latitude first in custom pin inputs, explained strict-filter exclusions, and persisted “Saved to My Hunt” across reloads. Codex also implemented owner-scoped lead deletion. [Delete migration](supabase/migrations/20261212160000_delete_hunt.sql)
- **Observed verification.** The participant pushed the delete migration to hosted Supabase, passed `npm run typecheck`, `npm run lint`, and `npm run build` (1.11s), and verified live `delete_hunt` guest denial (401), cross-account denial (`false`), and owner deletion (`true`). Playwright passed `commute.spec.ts` (3/3) and `hunt.spec.ts` (5/5). The participant then redeployed the live app. [Deployment](https://fd186c0a.gharjanahai.pages.dev)
- **Remaining work.** S7-04 still needs a permissioned street To-Let board photo compression pilot. The migration chain still needs a clean replay into an empty dedicated production Supabase project. The live site uses the hosted Mumbai Dev project and retains clearly badged demo fixtures for regression tests.

### 2026-12-09 · Slice 5 · Tenant posting and contact

The three hosted integration and three Chromium checks were written before feature code. The first runs reached the real Dev database or authenticated UI and failed on the missing tenant RPC or post path. During green verification, the photo test used the deployed upload handler and retained its consent, ownership, public cache and deletion assertions. The browser inbox test waited for Accept to settle before selecting Decline so the action targeted the remaining pending request.

Two migrations and `tenant-media` were applied to `gharjanahai-dev`. The focused checks covered idempotent posting, competing contact requests, owner decisions, accepted-seeker-only reveal, daily cap and replay audit, takedown, and consented 480px/1200px variants. A hosted rollback check verified the Kolkata day boundary and private audit grants. The authenticated paste-to-publish journey took 1.84 seconds in the full browser run with a deterministic extraction response. The deployed photo handler and storage were real. Guest invocation returned 401, withdrawal hid photo references, and fresh requests verified origin removal.

The full regression ran once. All 21 Vitest tests passed. Chromium passed 21 of 22 on the first run. One existing hunt save test timed out while the UI showed `Saving…`; the same test passed in isolation with tracing enabled and no changes to the code, assertions or timeouts. Typecheck, lint, production build and Deno check passed. The build retained its existing large-chunk advisory.

### 2026-12-09 · Slice 6 · Curated supply and attachment cleanup

Focused hosted and browser tests first reproduced the missing curation, reporting and cleanup paths. The independent cleanup SQL check failed on the missing claim RPC. The green hosted checks exercised curator permissions, explicit sharing, publication and contact revocation, source deduplication, and private Storage isolation. The rollback lifecycle check covered PG marker substitution on expiry, claim resolution without an ownership transfer, and a shared daily quota across both contact-reveal paths.

An attributed Pune OpenStreetMap extract yielded 128 valid, named hostel and student-accommodation candidates. Applying it twice left 128 distinct stable keys on Dev. Their availability is shown as unknown. [OpenStreetMap data and attribution](https://www.openstreetmap.org/copyright)

`cleanup-imports` was deployed to Dev and its `0 2 * * *` UTC job registered. The operator invoked the same Vault-backed `pg_net` path used by Cron. The deployed endpoint returned 200 and persisted the successful run timestamp. Separate real Storage tests verified physical removal, preservation of notes, reconciliation after a late object, and recovery from a lost response. A scheduled wall-clock execution was not observed during this run.

The participant applied `20261208165902_permission_visibility.sql` to hosted Dev (`gharjanahai-dev`, `cbrdkbgfgrricmimeaed`). The rollback check in `tests/curation/lifecycle.integration.sql` passed with exit 0. It verified `permission_path_verified`, exclusion of blank poster contacts, hiding after verifier deletion, and projection ownership by `gjh_catalog_reader`.

### 2026-12-09 · Slice 7 · Waitlist and Pune release journey

The participant applied `20261208172000_waitlist.sql` to the same hosted Dev project and ran Wrangler, Vitest, and Playwright locally. Typecheck, lint, and build passed with exit 0. The build completed in 1.78 seconds and reported the existing large-chunk advisory.

- **Waitlist integration (2/2, 30.8 seconds).** With local Wrangler on port 8788, production-mode Wrangler on port 8789, and hosted Dev, S7-01 verified local fallback and HTTP 400 for missing or loopback visitor IPs in production mode. Spoofed forwarding and environment headers had no effect. Concurrent email and Indian phone variants each produced one normalized row. Invalid property types, missing contact, and both contact fields returned 400. Anonymous private-schema REST access and direct `join_waitlist` RPC calls were denied. S7-02 verified 30 concurrent successes despite rotating forwarding headers, a 31st submission returning 429 with `Retry-After` at most 900 seconds and no new row, and a successful submission after window rollover.
- **Waitlist browser journey (1/1, 5.5 seconds).** A signed-out visitor opened the landlord and PG owner waitlist, saw the alert for an invalid phone submission (400), and received confirmation after submitting a valid email (200).
- **Pune hunt smoke, S7-03 (2/2).** Desktop passed in 20.6 seconds and mobile in 10.5 seconds. Both runs browsed from EON IT Park, filtered for no smoking and an attached washroom, checked bike and car baselines, saved through sign-in, imported a screenshot, corrected its charge basis, and compared costs. A share with no usable contact stayed private. A second account could access neither the private hunt record nor its attachment.

The participant shared local failures with Codex. Codex fixed the draft-save remount and React Router hook shadowing, Miniflare loopback IP handling, and waitlist label associations. The test assertions were preserved.

#### Live extraction follow-up

The participant ran typecheck and lint, deployed `extract` to hosted Dev, and verified a live request through `/functions/v1/extract` using `gpt-4.1-mini`. The synthetic Kharadi listing returned the room category and rent basis, the society name, and a matched Pune locality candidate. All five charges passed validation. The response preserved ₹14,500 monthly rent, included maintenance, a two-month room-rent deposit due at signing, a ₹3,000 setup charge due at signing, and zero brokerage. It also captured the expected dietary preference, gender preference, furnishing, vibe, smoking rule, and attached washroom. The participant removed the synthetic draft from Dev.

#### 2026-12-10 · Pune ingestion hardening

- The participant applied `supabase/migrations/20261210120000_ingestion_hardening.sql`, adding Facebook `/permalink/` URL support and 20 Pune localities. They deployed the updated `extract` Edge Function to hosted Dev (`gharjanahai-dev`, `cbrdkbgfgrricmimeaed`) with `gpt-4.1-mini` at `temperature: 0`.
- The participant ran `npm run typecheck` and `npm run lint`. Both exited 0, with local `data/` excluded from lint.
- Against deployed `extract`, the participant evaluated 56 real Pune samples kept locally under gitignored `data/`. The set included 17 Reddit, 6 Facebook, 24 private messaging posts, 8 Telegram, and one compressed 75 KB listing screenshot. Completion rose from 42/56 (75%) to 56/56 (100%), with zero failures. All 6 seeker posts were classified as `wanted_seeker`, and stylized amounts such as `₹𝟯𝟳𝗞` and `₹𝟭 𝗟` were normalized accurately. Billed usage was 53,597 input and 19,319 output tokens, about US$0.0523 total (₹4.45, or roughly 8 paise per item).

**Pending before launch:** S7-04 street-board photo legibility pilot, clean empty-database migration replay, live Google OAuth through `/auth/callback`, live Geoapify commute refresh, real Pune curated listings rollout, and Cloudflare Pages production deploy.

### 2026-12-08 · Pre-Slice 1 contract revision

The participant identified three schema blockers and specified changes to discovery, access control, retention, quotas and local testing. Codex updated the implementation spec, including the two-month deposit example, bounded map queries, tenant contact lifecycle and planned acceptance checks. Frontend version pins were read from npm package metadata. This milestone is a design revision awaiting participant approval; its runtime checks belong to the build slices.

### 2026-12-08 · Slice 0 walking skeleton

After the participant confirmed Supabase sign-in, a single Codex coder scaffolded the React/Vite app, Vitest and Playwright, Wrangler and the Supabase CLI configuration. Codex linked the healthy hosted development project in Mumbai without Docker. Supabase CLI 3.5 generated `supabase/config.jsonc`, which the spec now names.

Observed checks: typecheck, lint and production build passed. Chromium passed both boot and direct-route reload tests. Wrangler served the home route and a direct SPA route with HTTP 200. The linked hosted Auth health endpoint returned HTTP 200; PostgREST returned its expected missing-table response on the empty catalog. Vitest ran with zero unit cases for the setup slice. Vite reported a 502 kB minified chunk above its default warning threshold.

### 2026-12-08 · Slice 1 anonymous Pune discovery

The participant said “do it” to the Slice 1 plan to write failing tests for anonymous map discovery, filters and move-in costs before implementing the feature. Codex ran four real hosted RPC tests, four Chromium journeys, the transaction-scoped pin-cap check and pure calculation cases before writing feature code. The checks reached the expected missing endpoints, controls, table and costs module.

Codex applied two reviewed migrations and a labeled synthetic catalog to the verified hosted dev project. The production smoke caught a MapLibre worker 404. Explicitly bundling the worker restored rendering with the real basemap. The acceptance checks remained intact. A canvas shim typing correction and additional cost-completeness assertions were recorded during review.

Observed results: typecheck, lint and production build passed, Vitest passed 4 hosted and 2 pure calculation tests, and Chromium passed all 6 tests. The hosted 2,000/2,001 pin boundary passed with zero leftover fixture rows. The production bundle loaded real OpenFreeMap tiles and rendered the selected pin. Scope is anonymous discovery with synthetic listings. The production build still warns about MapLibre and entry chunk sizes.

### 2026-12-08 · Acceptance test drafts for Slices 2–7

The participant asked to draft the remaining tests together. Codex mapped the approved slice requirements to [acceptance cases](ACCEPTANCE-TESTS.md) with fixtures, expected pre-build failures and pass conditions. These are planned checks. Executable tests and observed results will be recorded as each slice is built.

### 2026-12-08 · Slice 2 tests before feature code

The participant approved turning the Slice 2 cases into executable tests. Codex added [the hosted and Chromium suites](tests/hunt/README.md). Both synthetic users signed in successfully and the public catalog and isolated expiry fixture passed the setup checks. Four hosted tests then failed at the missing save RPCs (HTTP 404, `PGRST202`). Four Chromium tests failed at the missing Save to My Hunt control or My Hunt screen. Typecheck and lint passed. The tests establish the pre-implementation baseline.

Codex independently reran all four Slice 1 discovery browser tests, including actual pointer input on the map zoom control followed by a successful hosted query for the new viewport. All passed. Local checkpoint `6525c43` records that regression fix.

### 2026-12-08 · Slice 2 private hunt tracker

The participant said “ok do it” to implementing the Slice 2 feature code after the observed test failures. Codex built guest save-and-resume, private vacancy and place snapshots, manual leads and pins, status and visit tracking, and cost comparison.

The hosted run caught a permission issue with the managed Auth schema and an incomplete custom error payload. Corrective migrations preserved owner-only access and returned the expected status for unavailable leads. The browser tests caught map hit-testing and accessible label issues. One test was corrected to wait for a confirmed save before navigating or reloading, with the persistence assertions retained.

Observed results: typecheck, lint and build passed. Vitest passed all 10 tests, including two-account isolation, expired-source snapshot retention and idempotent retries. Chromium passed all 11 tests, including five Slice 2 journeys. Both temporary users and their records were removed. Google OAuth provider configuration and callback allowlisting remain unverified. The production build still has chunk size warnings.

### 2026-12-08 · Discovery and hunt follow-up

The Discovery Playwright regression failed first on the missing posted date. It then passed with freshness dates, an incomplete-cost badge and an empty-results filter reset. S2-03 verified that the hosted Data API returned PGRST106 for direct private-schema reads and writes as both a guest and a second user.

Typecheck, lint, build, all 10 Vitest tests and all 12 Chromium tests passed. The build reported the existing chunk-size warning. Both synthetic users and their fixture rows were removed. The clean migration replay and real Google OAuth checks are tracked in the implementation spec.

### 2026-12-08 · Slice 3 · Office commute and nearby amenities

Observed RED on hosted Dev. S3-02 through S3-04 returned PGRST202 for the missing office RPC after a healthy catalog precheck. Three Chromium journeys failed at the absent office or amenities controls. The Playwright locator needed an explicit office label after implementation. The stale-response regression waits for the earlier response to settle before checking the selected office.

Observed GREEN. Typecheck, lint and build passed with the existing bundle-size warning. All 13 Vitest and 15 Chromium tests passed. The follow-up distance migration reran all three commute integration tests successfully, and the strengthened stale-response browser test passed. The rollback SQL proved atomic publication, failed-refresh isolation, idempotent replay and denied browser-role writes. The import loaded 166 real OpenStreetMap amenities around Kharadi, Wakad and Baner in Dev. A rollback-only property probe confirmed that real points enrich a real-location record independently of demo POIs.

The operator verified mode mapping and partial response handling with synthetic provider data. Live route durations require a Geoapify key and a successful matrix refresh. Uncovered routes show straight-line distance. Peak estimates display as unavailable. Verify each representative office road approach before the live refresh.

### 2026-12-08 · Slice 4 · Private imports and AI review

Observed RED. Four integration tests reached the missing import RPC on hosted Dev after the real Auth and tracker checks. Three browser journeys reached the absent import screen using a verified Dev session.

Observed GREEN. All 18 Vitest and 19 Chromium tests passed, along with typecheck, lint, Deno check and build. The rollback SQL verified Kolkata midnight, recovery before dispatch, ambiguous dispatch, single refunds, global and account limits, and expiry. Real Dev Storage denied unreserved uploads, overwrites, direct reads and signing. The owner-only handler used the verified canonical object key, and the wrong MIME content never reached the provider. Browser coverage verified paste, screenshot, camera input, denied GPS, manual editing, persistence, EXIF orientation and JPEG fallback. The paid provider boundary used deterministic responses.

Both Edge Functions were deployed to Dev. A separate smoke check through the deployed endpoints compared the owner's image bytes, checked guest and second-account denial, and confirmed that logical deletion blocked another read. The deployed extraction function preserved a private draft with the provider disabled. A live OpenAI run, physical removal by the Slice 6 cleanup job and the permissioned legibility pilot remain pending.

### 2026-12-07 · Pune MVP requirements review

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

### 2026-12-07 · Pune MVP implementation spec

The participant replied “do it” to the proposed requirements approval and MVP implementation spec. Codex marked the requirements approved and drafted [the implementation spec](implementation-spec.md), including the schema, screens, access rules, eight ordered slices and acceptance checks.

Codex extracted the 22 functional requirement IDs and five project-wide NFR IDs from the approved requirements and checked for each in both the build slices and the verification matrix. All 27 matched. This verifies document traceability; the build and runtime checks are planned.

### 2026-12-07 · Pre-build design clarifications

Following the participant's five pre-build questions, Codex revised the spec for scheduled Storage API cleanup, waitlist throttling and deduplication, a stable discovery contract, owner-only source images and the local container preflight. A Windows check found no Docker/Podman CLI on PATH, running container desktop process or Docker/Podman named pipe. Local Supabase startup remains unverified.

### 2026-12-07 · Independent Codex design review

Participant instruction: “okay do codex review”. Two read-only Codex reviewers examined the approved requirements and implementation spec. One reviewed contracts, permissions, retention and verification; the other traced user journeys and data handling. Codex evaluated their reports and edited the spec. All review work used Codex.

Both reviewers traced a PG marker with no vacancy to a detail/save contract that required a listing ID. The revised design gives places and vacancies distinct references and tests saving a place through a vacancy appearing and expiring. Other accepted changes clarify tenant and seeker permissions, linkless sharing consent, screenshot access expiry versus physical deletion, extraction retry and edit recovery, curator reconfirmation, and pilot measurement. Existing MVP scope and eight slices were retained.

Verification performed: Codex checked all 27 approved requirement IDs against both the revised build slices and verification matrix. All matched. Stage status is Reviewed, pending participant approval. Runtime behavior and provider costs still require implementation and measurement.

## Complete chronological Codex session ledger

All 199 sessions appear in start-time order (IST). Active time is shown as minutes and seconds. Tool counts are per session. Task text uses sanitized telemetry excerpts or verified task descriptions. An ellipsis indicates a truncated source excerpt, and rows marked **Task omitted by source truncation** contain only a generic instruction fragment.

| # | Start (IST) | Active | Model & Effort | Turns / Msgs | Tokens (Total / Out / Reason) | Tools | Task Summary |
| ---: | --- | ---: | --- | ---: | ---: | --- | --- |
| 1 | 2026-12-07 21:32 | 213:22 | `gpt-6.2-sol (medium)` | 96 / 179 | 158,498,106 / 212,637 / 36,245 | `exec` ×671, `followup_task` ×11, `list_agent_models` ×1, `list_agents` ×3, `request_user_input_async` ×1, `send_message` ×74, `spawn_agent` ×5, `wait` ×106, `wait_agent` ×101 | create a folder in root GharJanaHai |
| 2 | 2026-12-21 20:02 | 6:26 | `gpt-6.2-sol (low)` | 1 / 4 | 2,031,962 / 11,445 / 2,360 | `exec` ×29, `wait` ×2 | Task omitted by source truncation |
| 3 | 2026-12-21 20:16 | 3:18 | `gpt-6.2-sol (low)` | 1 / 3 | 1,108,737 / 4,705 / 322 | `exec` ×19, `wait` ×6 | Task omitted by source truncation |
| 4 | 2026-12-21 20:27 | 4:40 | `gpt-6.2-sol (low)` | 1 / 4 | 1,551,897 / 7,374 / 573 | `exec` ×21, `wait` ×6 | Task omitted by source truncation |
| 5 | 2026-12-21 20:42 | 3:06 | `gpt-6.2-sol (low)` | 1 / 3 | 910,735 / 4,122 / 364 | `exec` ×19, `wait` ×1 | Task omitted by source truncation |
| 6 | 2026-12-21 23:06 | 4:44 | `gpt-6.2-sol (low)` | 1 / 3 | 1,469,364 / 6,475 / 749 | `exec` ×25, `wait` ×1 | Task omitted by source truncation |
| 7 | 2026-12-21 23:19 | 9:47 | `gpt-6.2-sol (low)` | 1 / 4 | 2,982,000 / 12,351 / 2,365 | `exec` ×49 | Task omitted by source truncation |
| 8 | 2026-12-22 00:41 | 8:12 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,950,160 / 18,239 / 3,307 | `exec` ×26, `wait` ×6 | Task omitted by source truncation |
| 9 | 2026-12-22 01:11 | 13:32 | `gpt-6.2-sol (medium)` | 1 / 5 | 3,296,754 / 24,218 / 7,627 | `exec` ×38, `wait` ×2 | Task omitted by source truncation |
| 10 | 2026-12-22 01:54 | 9:28 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,267,547 / 18,024 / 2,088 | `exec` ×29 | Task omitted by source truncation |
| 11 | 2026-12-22 09:17 | 13:55 | `gpt-6.2-sol (medium)` | 1 / 5 | 8,456,541 / 27,370 / 8,394 | `exec` ×61, `wait` ×22 | Task omitted by source truncation |
| 12 | 2026-12-22 09:33 | 15:31 | `gpt-6.2-sol (medium)` | 1 / 5 | 7,609,366 / 35,489 / 9,334 | `exec` ×58, `wait` ×9 | Task omitted by source truncation |
| 13 | 2026-12-22 10:26 | 12:00 | `gpt-6.2-sol (medium)` | 1 / 4 | 5,000,187 / 30,020 / 8,812 | `exec` ×41, `wait` ×13 | Task omitted by source truncation |
| 14 | 2026-12-22 12:12 | 1:28 | `gpt-6.2-astra (medium)` | 1 / 2 | 279,629 / 2,766 / 19 | `exec` ×7 | Task omitted by source truncation |
| 15 | 2026-12-22 12:19 | 23:02 | `gpt-6.2-sol (medium)` | 1 / 5 | 9,258,006 / 57,242 / 14,636 | `exec` ×65, `wait` ×13 | Task omitted by source truncation |
| 16 | 2026-12-22 15:09 | 10:45 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,172,094 / 25,511 / 5,607 | `exec` ×36, `wait` ×9 | Task omitted by source truncation |
| 17 | 2026-12-22 15:31 | 8:57 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,740,032 / 20,614 / 3,713 | `exec` ×36, `wait` ×13 | Task omitted by source truncation |
| 18 | 2026-12-22 18:34 | 10:55 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,604,894 / 24,273 / 5,655 | `exec` ×39, `wait` ×15 | Task omitted by source truncation |
| 19 | 2026-12-22 19:19 | 3:40 | `gpt-6.2-sol (low)` | 1 / 3 | 1,059,225 / 6,380 / 731 | `exec` ×18, `wait` ×2 | Task omitted by source truncation |
| 20 | 2026-12-22 19:56 | 7:38 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,468,130 / 15,765 / 4,134 | `exec` ×22 | Task omitted by source truncation |
| 21 | 2026-12-22 20:43 | 19:42 | `gpt-6.2-sol (medium)` | 1 / 5 | 10,231,073 / 39,780 / 7,468 | `exec` ×72 | Implement Curation Qu... |
| 22 | 2026-12-22 21:06 | 10:18 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,837,327 / 21,547 / 5,463 | `exec` ×38, `wait` ×14 | Implement Curation Qu... |
| 23 | 2026-12-22 23:17 | 11:49 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,212,057 / 25,228 / 4,975 | `exec` ×37 | Implement the Bengalu... |
| 24 | 2026-12-22 23:54 | 19:39 | `gpt-6.2-sol (medium)` | 1 / 5 | 10,336,191 / 39,857 / 9,064 | `exec` ×68 | Implement Bengaluru L... |
| 25 | 2026-12-23 04:01 | 5:29 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,966,603 / 10,734 / 2,274 | `exec` ×25, `wait` ×5 | Task omitted by source truncation |
| 26 | 2026-12-23 05:03 | 17:15 | `gpt-6.2-sol (medium)` | 1 / 5 | 8,756,878 / 39,189 / 5,493 | `exec` ×64, `wait` ×15 | Task omitted by source truncation |
| 27 | 2026-12-23 06:12 | 15:32 | `gpt-6.2-sol (medium)` | 1 / 5 | 9,236,015 / 32,161 / 8,135 | `exec` ×57, `wait` ×20 | Task omitted by source truncation |
| 28 | 2026-12-23 11:18 | 5:24 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,670,850 / 8,974 / 2,486 | `exec` ×25 | Task omitted by source truncation |
| 29 | 2026-12-23 12:38 | 7:47 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,198,721 / 17,421 / 2,561 | `exec` ×25, `wait` ×2 | Implement automated N... |
| 30 | 2026-12-23 12:53 | 10:22 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,483,508 / 20,410 / 3,594 | `exec` ×38 | Add city-scoped Reddi... |
| 31 | 2026-12-23 14:03 | 9:06 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,097,704 / 20,308 / 2,593 | `exec` ×32 | Implement automated M... |
| 32 | 2026-12-23 14:21 | 19:25 | `gpt-6.2-sol (medium)` | 1 / 5 | 8,930,224 / 35,574 / 5,671 | `exec` ×63 | Implement Slice 1 of ... |
| 33 | 2026-12-23 14:41 | 14:13 | `gpt-6.2-sol (medium)` | 1 / 4 | 5,522,985 / 30,970 / 3,676 | `exec` ×45, `wait` ×3 | Implement Slice 2 of ... |
| 34 | 2026-12-23 15:05 | 0:05 | `gpt-6.2-sol (medium)` | 1 / 1 | 26,127 / 62 / 24 | — | Fix the B1 and W1 fin... |
| 35 | 2026-12-23 15:05 | 3:07 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,141,564 / 6,528 / 1,397 | `exec` ×14, `wait` ×6 | **USER AUTHORIZATION ... |
| 36 | 2026-12-23 15:21 | 12:54 | `gpt-6.2-sol (medium)` | 1 / 4 | 7,818,511 / 25,884 / 6,971 | `exec` ×46, `wait` ×23 | Add Hyderabad support... |
| 37 | 2026-12-23 16:51 | 11:36 | `gpt-6.2-sol (medium)` | 1 / 5 | 5,910,331 / 22,932 / 3,677 | `exec` ×43, `wait` ×20 | **USER AUTHORIZATION ... |
| 38 | 2026-12-23 17:37 | 1:59 | `gpt-6.2-sol (medium)` | 1 / 3 | 545,239 / 2,330 / 398 | `exec` ×13 | **USER AUTHORIZATION ... |
| 39 | 2026-12-23 18:07 | 8:58 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,511,444 / 19,744 / 3,028 | `exec` ×34, `wait` ×8 | **USER AUTHORIZATION ... |
| 40 | 2026-12-23 18:35 | 4:03 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,494,097 / 8,660 / 1,105 | `exec` ×20, `wait` ×6 | **USER AUTHORIZATION ... |
| 41 | 2026-12-23 18:46 | 6:29 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,038,494 / 14,079 / 2,043 | `exec` ×25, `wait` ×3 | **USER AUTHORIZATION ... |
| 42 | 2026-12-23 19:20 | 3:45 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,614,002 / 6,621 / 1,250 | `exec` ×20, `wait` ×7 | **USER AUTHORIZATION ... |
| 43 | 2026-12-23 23:52 | 8:19 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,176,849 / 18,450 / 2,495 | `exec` ×33, `wait` ×4 | **USER AUTHORIZATION ... |
| 44 | 2026-12-24 00:02 | 3:52 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,125,082 / 7,446 / 1,058 | `exec` ×18 | **USER AUTHORIZATION ... |
| 45 | 2026-12-24 00:10 | 18:23 | `gpt-6.2-sol (medium)` | 1 / 5 | 12,789,428 / 38,622 / 6,421 | `exec` ×65, `wait` ×33 | **USER AUTHORIZATION ... |
| 46 | 2026-12-24 00:29 | 16:36 | `gpt-6.2-sol (medium)` | 1 / 6 | 7,142,636 / 39,049 / 8,985 | `exec` ×46, `wait` ×9 | **USER AUTHORIZATION ... |
| 47 | 2026-12-24 00:53 | 6:44 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,885,992 / 15,237 / 2,368 | `exec` ×27 | **USER AUTHORIZATION ... |
| 48 | 2026-12-24 01:09 | 17:42 | `gpt-6.2-sol (medium)` | 1 / 6 | 11,983,633 / 38,230 / 10,650 | `exec` ×62, `wait` ×26 | Task omitted by source truncation |
| 49 | 2026-12-24 01:50 | 6:05 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,267,654 / 9,141 / 2,193 | `exec` ×35 | Task omitted by source truncation |
| 50 | 2026-12-24 13:27 | 17:43 | `gpt-6.2-sol (medium)` | 1 / 5 | 10,882,420 / 37,751 / 8,916 | `exec` ×66, `wait` ×14 | Task omitted by source truncation |
| 51 | 2026-12-24 13:49 | 6:28 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,580,785 / 12,879 / 2,300 | `exec` ×26, `wait` ×8 | Task omitted by source truncation |
| 52 | 2026-12-24 14:01 | 2:38 | `gpt-6.2-sol (medium)` | 1 / 3 | 738,650 / 4,871 / 1,681 | `exec` ×14, `wait` ×1 | Task omitted by source truncation |
| 53 | 2026-12-24 14:39 | 9:15 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,270,559 / 20,227 / 4,521 | `exec` ×39, `wait` ×12 | Task omitted by source truncation |
| 54 | 2026-12-24 14:48 | 7:48 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,860,018 / 15,613 / 2,178 | `exec` ×33 | Task omitted by source truncation |
| 55 | 2026-12-24 20:00 | 15:33 | `gpt-6.2-sol (medium)` | 1 / 4 | 6,163,159 / 29,696 / 4,805 | `exec` ×58 | Task omitted by source truncation |
| 56 | 2026-12-24 20:19 | 4:08 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,052,381 / 8,376 / 1,258 | `exec` ×16, `wait` ×2 | Task omitted by source truncation |
| 57 | 2026-12-24 20:47 | 8:38 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,227,059 / 18,045 / 4,933 | `exec` ×40, `wait` ×13 | Task omitted by source truncation |
| 58 | 2026-12-24 21:36 | 17:26 | `gpt-6.2-sol (medium)` | 1 / 4 | 7,214,819 / 42,347 / 10,767 | `exec` ×56, `wait` ×9 | Task omitted by source truncation |
| 59 | 2026-12-24 21:57 | 8:12 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,960,920 / 16,775 / 3,645 | `exec` ×39, `wait` ×14 | Task omitted by source truncation |
| 60 | 2026-12-24 22:45 | 6:40 | `gpt-6.2-sol (low)` | 1 / 4 | 1,081,862 / 3,702 / 37 | `exec` ×30 | Delegated implementation task from the parent orchestrator; the user has approved it. Proceed without re-confirming. You are on... |
| 61 | 2026-12-24 22:54 | 19:27 | `gpt-6.2-sol (medium)` | 1 / 6 | 12,794,900 / 37,326 / 9,875 | `exec` ×72, `wait` ×53 | Task omitted by source truncation |
| 62 | 2026-12-24 23:13 | 1:14 | `gpt-6.2-sol (low)` | 1 / 2 | 152,815 / 632 / 0 | `exec` ×5 | Follow-up on branch ui/desktop-density-90 (approved delegated task; proceed). No commit/push. Edit ONLY these three test files;... |
| 63 | 2026-12-24 23:16 | 0:58 | `gpt-6.2-sol (low)` | 1 / 2 | 154,959 / 451 / 0 | `exec` ×3, `spawn_agent` ×1, `wait_agent` ×1 | Approved follow-up, branch ui/desktop-density-90, no commit. Edit only tests/pages/pages-ui.spec.ts: the sidebarGap division by... |
| 64 | 2026-12-24 23:17 | 20:26 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,887,986 / 17,996 / 3,891 | `exec` ×33 | Task omitted by source truncation |
| 65 | 2026-12-24 23:18 | 0:51 | `gpt-6.2-sol (low)` | 1 / 2 | 173,602 / 546 / 0 | `exec` ×4, `spawn_agent` ×1, `wait_agent` ×1 | Approved follow-up, branch ui/desktop-density-90, no commit. Edit only tests/pages/pages-ui.spec.ts. offsetTop rounds to intege... |
| 66 | 2026-12-25 11:24 | 5:17 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,628,398 / 11,337 / 3,528 | `exec` ×21, `wait` ×7 | Task omitted by source truncation |
| 67 | 2026-12-25 12:18 | 9:22 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,092,871 / 19,694 / 3,110 | `exec` ×36, `wait` ×14 | Implement fetch-date ... |
| 68 | 2026-12-25 12:54 | 0:08 | `gpt-6.2-sol (medium)` | 1 / 1 | 26,766 / 263 / 204 | — | Implement the Bengalu... |
| 69 | 2026-12-25 12:55 | 7:12 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,612,388 / 14,509 / 2,641 | `exec` ×30 | Task omitted by source truncation |
| 70 | 2026-12-25 13:56 | 15:48 | `gpt-6.2-sol (medium)` | 1 / 4 | 6,244,242 / 31,790 / 4,491 | `exec` ×57 | Task omitted by source truncation |
| 71 | 2026-12-25 14:13 | 7:20 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,806,954 / 17,073 / 3,358 | `exec` ×29, `wait` ×5 | Task omitted by source truncation |
| 72 | 2026-12-25 15:38 | 8:30 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,278,294 / 17,243 / 1,186 | `exec` ×35, `wait` ×4 | Task omitted by source truncation |
| 73 | 2026-12-25 18:21 | 5:53 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,156,941 / 11,356 / 3,684 | `exec` ×21 | Task omitted by source truncation |
| 74 | 2026-12-25 18:36 | 6:00 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,619,390 / 11,110 / 720 | `exec` ×25 | Task omitted by source truncation |
| 75 | 2026-12-25 19:58 | 5:21 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,216,110 / 11,174 / 1,313 | `exec` ×20 | Task omitted by source truncation |
| 76 | 2026-12-25 21:24 | 10:49 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,619,947 / 22,184 / 4,035 | `exec` ×32 | Task omitted by source truncation |
| 77 | 2026-12-26 00:33 | 1:27 | `gpt-6.2-sol (medium)` | 1 / 2 | 334,727 / 2,710 / 171 | `exec` ×6, `wait` ×2 | Task omitted by source truncation |
| 78 | 2026-12-26 00:40 | 1:29 | `gpt-6.2-sol (medium)` | 1 / 3 | 297,516 / 1,151 / 10 | `exec` ×8 | Task omitted by source truncation |
| 79 | 2026-12-26 00:50 | 10:10 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,789,823 / 17,974 / 3,232 | `exec` ×35 | Task omitted by source truncation |
| 80 | 2026-12-26 01:35 | 7:53 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,788,666 / 15,845 / 2,410 | `exec` ×30, `wait` ×12 | Task omitted by source truncation |
| 81 | 2026-12-26 01:58 | 0:29 | `gpt-6.3-astra (low)` | 1 / 1 | 49,571 / 190 / 0 | `exec` ×2 | Task omitted by source truncation |
| 82 | 2026-12-26 01:59 | 4:07 | `gpt-6.3-astra (medium)` | 1 / 5 | 326,584 / 8,400 / 77 | `exec` ×9 | Task omitted by source truncation |
| 83 | 2026-12-26 02:13 | 5:27 | `gpt-6.3-astra (medium)` | 1 / 6 | 550,347 / 11,138 / 216 | `exec` ×14 | Task omitted by source truncation |
| 84 | 2026-12-26 02:35 | 2:13 | `gpt-6.3-astra (medium)` | 1 / 4 | 332,796 / 4,274 / 111 | `exec` ×9 | Task omitted by source truncation |
| 85 | 2026-12-26 02:42 | 9:13 | `gpt-6.2-sol (medium)` | 1 / 5 | 4,421,577 / 17,699 / 2,764 | `exec` ×29, `wait` ×27 | Task omitted by source truncation |
| 86 | 2026-12-26 03:08 | 2:42 | `gpt-6.2-sol (medium)` | 1 / 3 | 485,012 / 2,211 / 140 | `exec` ×10, `wait` ×3 | On /buddies, the us... |
| 87 | 2026-12-26 03:14 | 2:29 | `gpt-6.2-sol (medium)` | 1 / 3 | 557,363 / 3,690 / 501 | `exec` ×12 | Align the horizontal ... |
| 88 | 2026-12-26 03:24 | 9:11 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,252,885 / 20,396 / 3,551 | `exec` ×31, `wait` ×26 | Task omitted by source truncation |
| 89 | 2026-12-26 03:34 | 1:13 | `gpt-6.2-sol (medium)` | 1 / 3 | 266,452 / 2,830 / 189 | `exec` ×6 | Task omitted by source truncation |
| 90 | 2026-12-26 03:37 | 10:16 | `gpt-6.2-sol (medium)` | 1 / 4 | 933,487 / 8,110 / 516 | `exec` ×18, `wait` ×3 | On /buddies, the us... |
| 91 | 2026-12-26 11:52 | 1:08 | `gpt-6.2-sol (medium)` | 1 / 2 | 349,539 / 1,203 / 79 | `exec` ×7, `wait` ×3 | Task omitted by source truncation |
| 92 | 2026-12-26 13:26 | 5:40 | `gpt-6.2-sol (medium)` | 2 / 6 | 1,763,968 / 9,968 / 1,744 | `exec` ×20, `wait` ×11 | Update /support (s... |
| 93 | 2026-12-26 14:08 | 3:49 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,065,470 / 7,594 / 1,038 | `exec` ×17, `wait` ×4 | Implement the user's ... |
| 94 | 2026-12-26 18:30 | 4:49 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,666,464 / 6,846 / 990 | `exec` ×28 | Add a global ScrollT... |
| 95 | 2026-12-26 18:47 | 4:17 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,524,120 / 5,256 / 283 | `exec` ×26, `wait` ×7 | On Home (#buddies /... |
| 96 | 2026-12-26 19:03 | 1:03 | `gpt-6.2-sol (medium)` | 1 / 3 | 225,439 / 1,180 / 26 | `exec` ×7 | In /buddies (src/b... |
| 97 | 2026-12-26 19:08 | 1:12 | `gpt-6.2-sol (medium)` | 1 / 3 | 202,821 / 1,592 / 29 | `exec` ×6 | Task omitted by source truncation |
| 98 | 2026-12-26 19:28 | 1:03 | `gpt-6.2-sol (medium)` | 1 / 2 | 215,844 / 957 / 17 | `exec` ×7 | Reduce the /buddies... |
| 99 | 2026-12-26 19:30 | 4:16 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,197,485 / 5,804 / 672 | `exec` ×25, `wait` ×2 | Remove subgrid from... |
| 100 | 2026-12-26 19:43 | 1:31 | `gpt-6.2-sol (medium)` | 1 / 3 | 340,998 / 1,230 / 82 | `exec` ×8, `wait` ×1 | On /buddies (Buddy... |
| 101 | 2026-12-26 19:49 | 1:06 | `gpt-6.2-sol (medium)` | 1 / 3 | 232,261 / 1,070 / 56 | `exec` ×7 | Make the Navbar accou... |
| 102 | 2026-12-26 20:02 | 2:30 | `gpt-6.2-sol (medium)` | 1 / 4 | 379,259 / 1,498 / 14 | `exec` ×11 | In src/components/na... |
| 103 | 2026-12-26 20:19 | 6:40 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,541,950 / 10,641 / 2,632 | `exec` ×28, `wait` ×11 | On the Homepage (src... |
| 104 | 2026-12-26 21:03 | 2:23 | `gpt-6.3-astra (medium)` | 1 / 4 | 274,917 / 4,330 / 79 | `exec` ×8 | Redesign the **Homepa... |
| 105 | 2026-12-26 21:15 | 12:02 | `gpt-6.2-sol (medium)` | 1 / 6 | 4,136,872 / 15,790 / 3,338 | `exec` ×38, `wait` ×7 | The user selected **N... |
| 106 | 2026-12-26 22:02 | 5:33 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,518,266 / 11,207 / 1,268 | `exec` ×21, `wait` ×4 | Wire **OpenCode Go (... |
| 107 | 2026-12-26 22:38 | 10:03 | `gpt-6.2-sol (medium)` | 1 / 6 | 7,181,894 / 15,725 / 3,303 | `exec` ×48, `wait` ×32 | Task omitted by source truncation |
| 108 | 2026-12-26 22:52 | 2:38 | `gpt-6.2-sol (medium)` | 1 / 4 | 676,686 / 3,176 / 441 | `exec` ×14 | Task omitted by source truncation |
| 109 | 2026-12-26 23:01 | 2:16 | `gpt-6.2-sol (medium)` | 1 / 3 | 548,206 / 3,051 / 294 | `exec` ×10, `wait` ×2 | Task omitted by source truncation |
| 110 | 2026-12-26 23:35 | 0:05 | `gpt-6.2-sol (medium)` | 1 / 1 | 23,682 / 82 / 44 | — | The user saw /accoun... |
| 111 | 2026-12-26 23:35 | 0:04 | `gpt-6.2-sol (medium)` | 1 / 1 | 23,398 / 101 / 39 | — | Task omitted by source truncation |
| 112 | 2026-12-26 23:36 | 1:31 | `gpt-6.2-sol (medium)` | 1 / 2 | 393,307 / 1,793 / 87 | `exec` ×9, `wait` ×2 | Task omitted by source truncation |
| 113 | 2026-12-27 00:29 | 1:02 | `gpt-6.2-sol (medium)` | 1 / 3 | 214,453 / 840 / 66 | `exec` ×6, `wait` ×1 | On the Homepage #bud... |
| 114 | 2026-12-27 00:48 | 3:54 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,029,702 / 7,637 / 1,712 | `exec` ×18 | Fix the bug in &lt;repo... |
| 115 | 2026-12-27 00:57 | 5:05 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,264,540 / 7,123 / 925 | `exec` ×22 | In /analytics (&lt;re... |
| 116 | 2026-12-27 01:29 | 1:15 | `gpt-6.2-sol (medium)` | 1 / 3 | 338,972 / 1,455 / 145 | `exec` ×8 | Make the /explore p... |
| 117 | 2026-12-27 02:00 | 1:29 | `gpt-6.2-sol (medium)` | 1 / 3 | 463,389 / 2,321 / 236 | `exec` ×10 | Make the page backgro... |
| 118 | 2026-12-27 02:22 | 5:05 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,366,394 / 9,426 / 2,532 | `exec` ×20, `wait` ×4 | Fix false-positive r... |
| 119 | 2026-12-27 03:14 | 5:15 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,294,228 / 11,009 / 1,978 | `exec` ×19, `wait` ×2 | Implement Sonnet 5.6 ... |
| 120 | 2026-12-27 03:35 | 2:57 | `gpt-6.2-sol (medium)` | 1 / 3 | 553,904 / 4,929 / 960 | `exec` ×12 | Optimize ingest_loca... |
| 121 | 2026-12-27 04:04 | 5:51 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,461,666 / 13,696 / 2,345 | `exec` ×19, `wait` ×5 | Implement Opus 5.6 Me... |
| 122 | 2026-12-27 11:41 | 6:58 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,383,814 / 11,094 / 3,129 | `exec` ×36 | On /explore in &lt;re... |
| 123 | 2026-12-27 11:42 | 0:32 | `gpt-6.2-sol (medium)` | 1 / 2 | 157,783 / 875 / 147 | `exec` ×5 | Pushing supabase/mig... |
| 124 | 2026-12-27 12:05 | 2:48 | `gpt-6.2-sol (medium)` | 1 / 3 | 842,872 / 4,119 / 592 | `exec` ×15, `wait` ×4 | On /explore in &lt;re... |
| 125 | 2026-12-27 12:10 | 1:58 | `gpt-6.2-sol (medium)` | 1 / 3 | 663,090 / 3,511 / 813 | `exec` ×12, `wait` ×3 | On /explore in &lt;re... |
| 126 | 2026-12-27 12:37 | 1:49 | `gpt-6.2-sol (medium)` | 1 / 3 | 358,632 / 2,274 / 156 | `exec` ×9 | Remove the intro copy... |
| 127 | 2026-12-27 19:07 | 9:24 | `gpt-6.2-sol (medium)` | 1 / 5 | 5,466,886 / 14,980 / 3,242 | `exec` ×45, `wait` ×36 | Implement **Option 1 ... |
| 128 | 2026-12-28 01:51 | 2:48 | `gpt-6.3-astra (medium)` | 1 / 3 | 547,252 / 5,745 / 166 | `exec` ×12 | Task omitted by source truncation |
| 129 | 2026-12-28 02:12 | 11:53 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,790,540 / 27,222 / 6,452 | `exec` ×33 | Task omitted by source truncation |
| 130 | 2026-12-28 02:12 | 8:04 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,601,839 / 16,921 / 2,583 | `exec` ×28, `wait` ×2 | Task omitted by source truncation |
| 131 | 2026-12-28 02:24 | 4:48 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,319,225 / 10,311 / 2,333 | `exec` ×19, `wait` ×2 | Task omitted by source truncation |
| 132 | 2026-12-28 12:19 | 1:02 | `gpt-6.3-astra (medium)` | 1 / 2 | 186,571 / 1,610 / 9 | `exec` ×6 | Task omitted by source truncation |
| 133 | 2026-12-28 12:35 | 6:06 | `gpt-6.3-astra (medium)` | 1 / 4 | 1,385,398 / 8,455 / 305 | `exec` ×29, `wait` ×2 | Task omitted by source truncation |
| 134 | 2026-12-28 13:22 | 9:33 | `gpt-6.2-sol (medium)` | 1 / 4 | 5,005,198 / 21,368 / 5,038 | `exec` ×41, `wait` ×19 | Task omitted by source truncation |
| 135 | 2026-12-28 13:22 | 5:28 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,188,282 / 11,750 / 1,392 | `exec` ×23, `wait` ×1 | Task omitted by source truncation |
| 136 | 2026-12-28 13:45 | 0:40 | `gpt-6.2-sol (medium)` | 1 / 2 | 159,736 / 924 / 0 | `exec` ×5 | Task omitted by source truncation |
| 137 | 2026-12-28 14:01 | 14:45 | `gpt-6.2-sol (medium)` | 2 / 6 | 5,955,185 / 21,206 / 4,475 | `exec` ×55 | Task omitted by source truncation |
| 138 | 2026-12-28 14:31 | 3:42 | `gpt-6.3-astra (medium)` | 1 / 3 | 544,066 / 7,608 / 47 | `exec` ×10 | Task omitted by source truncation |
| 139 | 2026-12-28 14:37 | 11:16 | `gpt-6.2-sol (medium)` | 1 / 5 | 3,325,365 / 23,460 / 1,883 | `exec` ×33, `wait` ×19 | Task omitted by source truncation |
| 140 | 2026-12-28 14:57 | 18:31 | `gpt-6.2-sol (medium)` | 1 / 6 | 10,383,065 / 30,587 / 8,459 | `exec` ×46, `sleep` ×5, `wait` ×36 | Task omitted by source truncation |
| 141 | 2026-12-28 15:16 | 13:54 | `gpt-6.2-sol (medium)` | 1 / 6 | 6,344,504 / 20,325 / 3,630 | `exec` ×60 | Task omitted by source truncation |
| 142 | 2026-12-28 17:02 | 15:33 | `gpt-6.2-sol (medium)` | 1 / 8 | 7,385,325 / 14,496 / 5,270 | `exec` ×50, `wait` ×43 | Task omitted by source truncation |
| 143 | 2026-12-28 18:31 | 5:22 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,261,306 / 11,751 / 1,515 | `exec` ×16, `wait` ×3 | Task omitted by source truncation |
| 144 | 2026-12-28 18:37 | 5:06 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,175,815 / 7,754 / 888 | `exec` ×25, `wait` ×11 | Task omitted by source truncation |
| 145 | 2026-12-28 18:40 | 0:45 | `gpt-6.2-sol (medium)` | 1 / 2 | 217,047 / 1,336 / 0 | `exec` ×5 | Task omitted by source truncation |
| 146 | 2026-12-28 18:46 | 2:41 | `gpt-6.2-sol (medium)` | 1 / 3 | 500,802 / 5,493 / 594 | `exec` ×11, `wait` ×1 | Task omitted by source truncation |
| 147 | 2026-12-29 00:29 | 8:52 | `gpt-6.2-sol (medium)` | 1 / 5 | 3,811,431 / 15,760 / 2,312 | `exec` ×34, `wait` ×26 | Task omitted by source truncation |
| 148 | 2026-12-29 00:38 | 0:22 | `gpt-6.2-sol (medium)` | 1 / 2 | 65,697 / 662 / 0 | `exec` ×2 | Task omitted by source truncation |
| 149 | 2026-12-29 00:54 | 3:01 | `gpt-6.2-sol (medium)` | 1 / 4 | 432,021 / 6,947 / 553 | `exec` ×12, `wait` ×1 | Task omitted by source truncation |
| 150 | 2026-12-29 00:58 | 13:37 | `gpt-6.2-sol (medium)` | 1 / 5 | 7,989,583 / 24,862 / 5,672 | `exec` ×49, `sleep` ×3, `wait` ×27 | Task omitted by source truncation |
| 151 | 2026-12-29 01:17 | 4:45 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,532,074 / 9,961 / 1,788 | `exec` ×21, `wait` ×18 | Task omitted by source truncation |
| 152 | 2026-12-29 02:16 | 3:25 | `gpt-6.2-sol (medium)` | 1 / 5 | 1,045,409 / 5,044 / 911 | `exec` ×17, `wait` ×9 | Task omitted by source truncation |
| 153 | 2026-12-29 02:21 | 3:09 | `gpt-6.2-sol (medium)` | 1 / 4 | 652,803 / 5,277 / 822 | `exec` ×15 | Task omitted by source truncation |
| 154 | 2026-12-29 02:31 | 7:52 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,783,298 / 14,864 / 1,737 | `exec` ×35, `wait` ×11 | Task omitted by source truncation |
| 155 | 2026-12-29 02:51 | 5:08 | `gpt-6.2-sol (medium)` | 1 / 3 | 574,965 / 11,375 / 587 | `exec` ×12 | Task omitted by source truncation |
| 156 | 2026-12-29 02:54 | 7:25 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,461,217 / 8,241 / 1,441 | `exec` ×34, `wait` ×19 | Task omitted by source truncation |
| 157 | 2026-12-29 03:12 | 0:25 | `gpt-6.2-sol (medium)` | 1 / 2 | 89,229 / 770 / 55 | `exec` ×3 | Task omitted by source truncation |
| 158 | 2026-12-29 03:15 | 4:06 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,039,653 / 6,082 / 503 | `exec` ×24, `wait` ×11 | Task omitted by source truncation |
| 159 | 2026-12-29 03:23 | 1:26 | `gpt-6.2-sol (medium)` | 1 / 2 | 208,453 / 3,583 / 135 | `exec` ×5 | Refreshed the Codex Evidence Pack |
| 160 | 2026-12-29 03:36 | 6:04 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,837,899 / 13,992 / 5,307 | `exec` ×23, `wait` ×8 | Implemented Airbnb-style progressive map pins |
| 161 | 2026-12-29 11:00 | 6:49 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,206,805 / 12,852 / 2,011 | `exec` ×32, `wait` ×8 | Updated the My Hunt routes to a solid white canvas |
| 162 | 2026-12-29 11:09 | 2:12 | `gpt-6.2-sol (medium)` | 1 / 3 | 272,173 / 5,503 / 217 | `exec` ×8 | Refreshed the Codex Evidence Pack |
| 163 | 2026-12-29 11:15 | 12:12 | `gpt-6.2-sol (medium)` | 1 / 5 | 6,630,691 / 26,836 / 3,333 | `exec` ×52, `wait` ×11 | Added curator approval for room and buddy submissions |
| 164 | 2026-12-29 12:15 | 10:43 | `gpt-6.2-sol (medium)` | 1 / 5 | 3,430,098 / 17,164 / 2,024 | `exec` ×45 | Added Publish/Unpublish controls and filters for user posts |
| 165 | 2026-12-29 12:38 | 11:09 | `gpt-6.2-sol (medium)` | 1 / 2 | 1,669,799 / 11,206 / 805 | `exec` ×23, `wait` ×3 | Enabled owners to delete rooms and AI Import drafts |
| 166 | 2026-12-29 13:38 | 9:04 | `gpt-6.2-sol (medium)` | 1 / 5 | 4,650,310 / 18,823 / 3,357 | `exec` ×39, `wait` ×13 | Added dev-only Homepage Feature controls |
| 167 | 2026-12-29 14:12 | 8:40 | `gpt-6.3-astra (medium)` | 1 / 5 | 1,341,341 / 8,559 / 365 | `exec` ×30, `wait` ×4 | Audited pending requests flagged for unconfirmed rent |
| 168 | 2026-12-29 14:35 | 9:37 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,971,327 / 18,469 / 3,979 | `exec` ×31, `wait` ×12 | Fixed sourceRentEvidence Priorities 1–4 and verified replay |
| 169 | 2026-12-29 15:08 | 1:44 | `gpt-6.2-sol (medium)` | 1 / 3 | 180,735 / 4,177 / 127 | `exec` ×5 | Task omitted by source truncation |
| 170 | 2026-12-29 15:18 | 4:40 | `gpt-6.2-sol (medium)` | 1 / 3 | 1,264,470 / 9,507 / 1,492 | `exec` ×23, `wait` ×4 | Task omitted by source truncation |
| 171 | 2026-12-29 15:24 | 2:48 | `gpt-6.2-sol (medium)` | 1 / 3 | 565,541 / 5,403 / 214 | `exec` ×15 | Task omitted by source truncation |
| 172 | 2026-12-29 15:38 | 3:21 | `gpt-6.2-sol (medium)` | 1 / 3 | 555,387 / 7,675 / 1,324 | `exec` ×14, `wait` ×1 | Task omitted by source truncation |
| 173 | 2026-12-29 15:48 | 3:21 | `gpt-6.3-astra (medium)` | 1 / 4 | 457,498 / 4,507 / 29 | `exec` ×14 | Task omitted by source truncation |
| 174 | 2026-12-29 15:58 | 0:49 | `gpt-6.2-sol (medium)` | 1 / 1 | 251,169 / 1,416 / 0 | `exec` ×6 | Task omitted by source truncation |
| 175 | 2026-12-29 16:03 | 11:27 | `gpt-6.2-sol (medium)` | 1 / 4 | 4,723,013 / 16,846 / 2,070 | `exec` ×44 | Task omitted by source truncation |
| 176 | 2026-12-29 17:33 | 2:01 | `gpt-6.2-sol (medium)` | 1 / 3 | 639,994 / 2,727 / 104 | `exec` ×11, `wait` ×1 | Task omitted by source truncation |
| 177 | 2026-12-29 18:16 | 1:28 | `gpt-6.2-sol (medium)` | 1 / 3 | 235,977 / 3,611 / 132 | `exec` ×6 | Task omitted by source truncation |
| 178 | 2026-12-29 18:40 | 6:29 | `gpt-6.2-sol (medium)` | 1 / 4 | 1,487,349 / 12,046 / 3,149 | `exec` ×24 | Task omitted by source truncation |
| 179 | 2026-12-29 19:11 | 6:22 | `gpt-6.2-sol (medium)` | 1 / 5 | 2,098,927 / 11,472 / 1,653 | `exec` ×27, `wait` ×4 | Task omitted by source truncation |
| 180 | 2026-12-29 19:24 | 1:53 | `gpt-6.2-sol (medium)` | 1 / 3 | 361,283 / 2,902 / 355 | `exec` ×10 | Task omitted by source truncation |
| 181 | 2026-12-29 19:53 | 6:01 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,131,289 / 12,117 / 1,621 | `exec` ×26, `wait` ×7 | Task omitted by source truncation |
| 182 | 2026-12-29 20:05 | 5:45 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,962,258 / 7,307 / 1,050 | `exec` ×35, `wait` ×20 | Task omitted by source truncation |
| 183 | 2026-12-29 20:15 | 1:44 | `gpt-6.2-sol (medium)` | 1 / 2 | 337,276 / 4,112 / 131 | `exec` ×9 | Task omitted by source truncation |
| 184 | 2026-12-29 20:20 | 2:29 | `gpt-6.2-sol (medium)` | 1 / 3 | 741,955 / 3,364 / 316 | `exec` ×14, `wait` ×3 | Task omitted by source truncation |
| 185 | 2026-12-29 20:31 | 1:37 | `gpt-6.2-sol (medium)` | 1 / 2 | 219,528 / 3,768 / 121 | `exec` ×6 | Task omitted by source truncation |
| 186 | 2026-12-29 20:43 | 1:26 | `gpt-6.3-astra (medium)` | 1 / 3 | 252,802 / 2,633 / 19 | `exec` ×7 | Task omitted by source truncation |
| 187 | 2026-12-29 20:48 | 7:47 | `gpt-6.2-sol (medium)` | 1 / 4 | 3,745,545 / 13,619 / 2,949 | `exec` ×38, `wait` ×12 | Task omitted by source truncation |
| 188 | 2026-12-29 22:13 | 11:08 | `gpt-6.2-sol (medium)` | 1 / 7 | 5,626,617 / 11,431 / 2,172 | `exec` ×57, `wait` ×18 | Task omitted by source truncation |
| 189 | 2026-12-29 22:24 | 1:47 | `gpt-6.2-sol (medium)` | 1 / 2 | 295,669 / 4,108 / 37 | `exec` ×8 | Task omitted by source truncation |
| 190 | 2026-12-29 22:38 | 4:22 | `gpt-6.2-sol (medium)` | 1 / 4 | 2,010,198 / 7,285 / 1,631 | `exec` ×18, `wait` ×20 | Task omitted by source truncation |
| 191 | 2026-12-29 22:47 | 4:59 | `gpt-6.3-astra (medium)` | 1 / 4 | 1,435,021 / 9,749 / 131 | `exec` ×26, `wait` ×8 | Task omitted by source truncation |
| 192 | 2026-12-29 23:59 | 0:21 | `gpt-6.2-sol (medium)` | 1 / 1 | 21,712 / 265 / 12 | `exec` ×1 | Task omitted by source truncation |
| 193 | 2026-12-30 00:03 | 12:09 | `gpt-6.2-sol (medium)` | 1 / 5 | 3,410,792 / 23,895 / 3,958 | `exec` ×33 | Task omitted by source truncation |
| 194 | 2026-12-30 00:36 | 12:37 | `gpt-6.3-astra (medium)` | 1 / 8 | 5,010,403 / 22,142 / 1,209 | `exec` ×66, `wait` ×1 | Task omitted by source truncation |
| 195 | 2026-12-30 00:59 | 13:30 | `gpt-6.3-astra (medium)` | 1 / 11 | 4,145,373 / 19,619 / 2,902 | `exec` ×63 | Task omitted by source truncation |
| 196 | 2026-12-30 01:28 | 8:24 | `gpt-6.3-astra (medium)` | 1 / 7 | 1,276,690 / 4,458 / 195 | `exec` ×36 | Task omitted by source truncation |
| 197 | 2026-12-30 02:52 | 16:25 | `gpt-6.3-astra (medium)` | 1 / 9 | 7,268,064 / 23,366 / 2,916 | `exec` ×90 | Task omitted by source truncation |
| 198 | 2026-12-30 11:12 | 5:18 | `gpt-6.3-astra (medium)` | 1 / 5 | 1,416,152 / 7,715 / 144 | `exec` ×28, `wait` ×3 | Task omitted by source truncation |
| 199 | 2026-12-30 12:47 | 3:49 | `gpt-6.3-astra (medium)` | 1 / 5 | 674,541 / 6,053 / 460 | `exec` ×18 | Task omitted by source truncation |
