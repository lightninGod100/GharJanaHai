# Post-MVP Add-Ons (`GharJanaHai`)

Ideas intentionally kept out of the MVP scope, recorded cleanly so we can build them right after launch.

---

## 1. AI Search Assistant Bot

**Goal:** Let renters either type a natural-language request (e.g. *"1bhk in pune around viman nagar wadgaon sheri, budget under 15k"*) or tap quick guided questions (**Room type → City → Locality → Budget**) to immediately find real listings.

### Core User Flow
- **Free-text or guided chips:** Accepts raw queries (tolerating locality spelling typos like *vimman naagr* → *Viman Nagar*, *wadgao sheri* → *Wadgaon Sheri*) or step-by-step chip selections.
- **Follow-up when underspecified:** If key details are missing (e.g. *"need a flat in pune"*), asks 1 concise follow-up with clickable chips (room type, locality, budget) instead of forcing typing.
- **Two clear actions in every answer:**
  1. **Matching listing cards in chat** — clicking a card opens its individual listing page.
  2. **"View all matches on Explore →"** — constructs the exact `/explore?...` query URL with all extracted filters pre-applied.
- **Honest city handling:** If the user asks for a non-Pune city, explains Pune is live today and links to the city launch waitlist.

### 3-Layer Cost-Saving Pipeline
1. **Layer 0 — Zero-Cost Deterministic Guard & Chip Mode (`$0`):**
   - Rejects obvious spam, gibberish, URLs, prompt-injection patterns, and oversized inputs before touching any LLM.
   - Guided chip flows (Room type / City / Locality / Budget) resolve 100% deterministically with zero model calls.
2. **Layer 1 — Lightweight Gatekeeper + Structured Extractor (Cheap Fast Model, e.g. `gpt-4.1-nano` / `gpt-4o-mini`):**
   - Runs only on free-text queries that pass Layer 0.
   - Filters out spam and off-topic/non-rental queries politely so the main model is never wasted on invalid traffic.
   - In the same strict JSON-schema call, extracts `{ city, localities[], category, bhk, max_monthly, min_monthly, gender, source_type, near_office, missing_fields[] }`.
3. **Layer 2 — Grounded Supabase Search (No Hallucinated Listings):**
   - Normalizes localities against our 61 Pune localities + 9 IT hubs and queries real live listings via `discover_listings`.
   - Protected by per-IP / per-session rate limits in a Supabase Edge Function (`search-assistant`) + tight `max_tokens`.

### Open Decisions (When We Build It)
- **Placement:** Floating chat widget on Home & Explore, dedicated `/ask` page, or both.
- **Access:** Public with IP rate limit (e.g. 15–20 queries/hr) vs. signed-in users only.

---

## 2. Show Listing Source Platform on Cards

**Goal:** Display a clean source platform badge directly on listing cards (e.g. **Reddit**, **Facebook**, **NoBroker**, **MagicBricks**, **99acres**, **Direct / Tenant**) so renters can immediately tell at a glance where a listing came from before clicking.

### Notes
- Derive platform cleanly from `source_url` hostname (reusing the same hostname classification used by the Social & direct / Portals filter) or show **Direct post** for tenant-posted rooms and **OSM Directory** for directory PGs.
- Keep the badge subtle and scannable on `/explore` cards (and optionally on Homepage Featured Homes & Similar Listings tiles).

---

## 3. Rate Limiting & Abuse Hardening

**Goal:** Protect public anonymous RPCs and authenticated write forms from spam or scraping as traffic grows.

### Notes
- **In Postgres (₹0, anytime):** Reuse `private.usage_daily` to add per-user daily caps on room posts, flat searches, intro requests, and support tickets, plus a per-session burst cap on `track_event`.
- **With custom domain (Cloudflare Free):** Enable Cloudflare **Bot Fight Mode**, add a free **Rate Limiting Rule** (e.g. 60 req/min per IP), and optionally add Turnstile on public support/waitlist forms.

---

## 4. Recheck the Full Integration Suite Before a Broader Release

Deferred while other work proceeds. The 50 focused MagicBricks ingest tests and six listing-detail browser tests passed. The full suite reported 12 failed tests and four skipped after a setup timeout. An unchanged checkout was not tested, so the baseline is unconfirmed.

- Start the local import test service and configure the waitlist test binding before rerunning those suites.
- Investigate the hosted Supabase catalog, saved-listing, and homepage fixture failures. Rerun the commute suite after its setup request succeeds.
- Compare failures against an unchanged checkout using the same environment before classifying them as regressions. See the [Codex evidence pack](CODEX-EVIDENCE.md#2026-12-20--magicbricks-listing-identity-and-availability) for the original verification results.

---

## 5. Two-Stage Duplicate Decision Model (Cross-Platform Dedup)

**Goal:** Catch paraphrased cross-platform duplicates (e.g., same flat posted on Facebook, Reddit, and NoBroker with different wording) without flooding `/curator` with false positives.

### 2-Stage Pipeline
1. **Stage 1 — Free Deterministic Shortlist (`$0`):**
   - Exact URL match (already live in `/curator`) and phone-hash match handle obvious duplicates immediately.
   - Narrow candidate pairs to same locality + same category + same BHK/sharing + rent within ±10% posted within 14 days.
2. **Stage 2 — Lightweight LLM Decision Check (Borderline Pairs Only):**
   - Send only shortlisted candidate pairs (two concise extracted summaries + raw snippets) to a fast, cheap model (`gpt-4o-mini` / `gemini-flash`) returning `{ verdict: "duplicate" | "different" | "unsure", confidence, reason }`.
   - Flag high-confidence matches as **Possible duplicate** in `/curator` (or auto-merge once calibrated), while ignoring low-confidence coincidences like two unrelated ₹15k rooms in Wakad.

---

## 6. Hot Properties per City Section

**Goal:** Showcase the homes drawing the most renter interest in the selected city (e.g., on the Homepage or at the top of `/explore`) using recent views, saves, contact clicks, and listing freshness.

### Notes
- Rank listings per city using `listing_view`, saves, and `contact_click` over a rolling window. Weight the score by listing freshness, photo availability, and preference for direct or no-brokerage listings.
- Reuse the existing Homepage listing card and rail components to avoid duplicating card markup.
- Hide the rail for cities with too little engagement data and let the rest of the page display as usual.

---

## 7. WhatsApp as a Source for Listings

**Goal:** Add WhatsApp as a listing source across supported cities through public or community flatmate and rental groups, forwarded messages, or a WhatsApp-to-GharJanaHai submission flow.

### Notes
- Reuse the existing ingestion, locality matching, cost extraction, deduplication, and photo moderation/R2 pipeline.
- Respect WhatsApp's platform rules and keep private chats out of automated scraping. Consider curated community group capture via Chrome Capture on WhatsApp Web or opt-in intake via forwarding or a bot, with clear source attribution and contact privacy controls.
- Track WhatsApp separately in Channel ROI on `/analytics` and in the Platform filters on `/curator`.
