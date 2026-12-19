# GharJanaHai

**Live app** · [gharjanahai.pages.dev](https://gharjanahai.pages.dev)

GharJanaHai is a map-first Pune finder for flats, flatmates, and paying
guest (PG) accommodation. It helps renters screen for deal-breakers, see
what they would actually pay, and compare the commute to work. My Hunt
is a private tracker for rental leads in any city.

Built for the GeeksforGeeks × OpenAI Build with Codex submission.

## What you can do

- **Browse Pune on a map.** Explore source-linked vacancies and OpenStreetMap
  PG locations. Approximate locations are labeled, and PG markers show when
  availability is unknown.
- **Filter for deal-breakers.** Require confirmed matches for preferences such
  as no smoking or an attached washroom. Active strict filters exclude listings
  whose relevant details are unknown.
- **Compare real costs.** The `listing_charges` model records rent,
  maintenance, deposit, setup fees, and brokerage separately. It distinguishes
  amounts that are included, zero, or unknown, and shows what's due at signing,
  later, or monthly.
- **Compare commutes.** Select one of nine Pune IT hubs to see precomputed
  Geoapify road distance and motorbike and car times. Coverage gaps show
  straight-line distance, and peak-time estimates are marked unavailable.
- **Find the nearest metro.** See the nearest operational station, with
  cached OSRM road distances for 60 Pune localities and a labeled straight-line
  fallback.
- **Browse what's similar.** Explore scrolls continuously, can show only
  listings with photos, and each full listing page suggests nine similar homes.
- **Keep a private shortlist in My Hunt.** Save a listing and resume after
  Google sign-in, or add a lead from any city. Paste a listing or upload a
  screenshot for extraction with `gpt-4.1-mini`, then review and edit the draft.
  Track visits, compare costs, and remove leads when you're done.
- **Post a room and control contact sharing.** Tenants can post a vacancy and
  decide which requests to accept. The contact reveal is scoped to the seeker
  whose request was accepted.
- **Join the owner waitlist.** Landlords and PG owners can register interest
  with an email address or Indian phone number.

## Architecture and security

- **Frontend.** React, TypeScript, Vite, and MapLibre. Cloudflare Pages serves
  the app and the `/api/waitlist` Pages Function.
- **Backend.** Supabase in Mumbai (`ap-south-1`) provides Postgres/PostGIS,
  Google OAuth, private Storage, and Edge Functions. A scheduled workflow
  cleans up expired import attachments.
- **Access control.** Sensitive tables live in the `private` schema. The app
  uses narrowly scoped `SECURITY DEFINER` RPCs with least-privilege owners.
  Owner checks and row-level policies protect My Hunt, including lead deletion.
  AI extraction runs server-side. Test accounts and test listings carry an
  `is_test` flag, so QA data never appears in public browse.
- **Supply.** Scheduled ingestion reads public Telegram channels and Pune
  portals (MagicBricks, NoBroker, FlatMate, NextFlat). Local helper tools
  backfill source-matched Reddit and MagicBricks listing photos and capture
  Facebook group posts for review. [Photo sync](scripts/sync-reddit-photos.ts) ?
  [Capture extension](tools/fb-capture-extension/README.md)
- **Resilience.** An error boundary catches render and map-loading failures and
  resets when the URL changes, so Back and Forward recover the page.

## Local development

Use Node.js 22.13+ (22.x) or Node.js 24 LTS. Copy `.env.example` to
`.env.local` and set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` for your development project. These are public
client values. Keep provider and service credentials in server-side secrets.

```sh
npm install
npm run dev
```

```sh
npm run typecheck
npm run lint
npm run build
```

## Verification

The recorded Playwright run passed 38 tests across six suites at 1440px,
820px, and 390px. Lint and TypeScript checks also passed.

## Project files

- [CODEX-EVIDENCE.md](CODEX-EVIDENCE.md) records Codex contributions, observed checks, and remaining launch work.
- [DESIGN-DECISIONS.md](data/DESIGN-DECISIONS.md) explains the product and architecture choices.
- [requirement.md](requirement.md) defines the product scope.
- [implementation-spec.md](implementation-spec.md) covers implementation, access contracts, and verification.
- [AGENTS.md](AGENTS.md) gives repository instructions for coding agents.
- [LEARNING.md](LEARNING.md) captures engineering lessons from the build.
