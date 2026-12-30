# GharJanaHai

[Open GharJanaHai](https://gharjanahai.com) · [Codex Evidence Pack](CODEX-EVIDENCE.md)

GharJanaHai helps renters compare flats, rooms and PGs in Pune, Bengaluru,
Hyderabad, Mumbai, Chennai and Delhi NCR. Check move-in costs and commute
times before booking a visit.

## What renters can do

- **Explore live listings.** Browse source-linked rentals on a map or in a
  list. Home shows current listing counts for each city.
- **Compare complete costs.** Separate rent, maintenance, deposit, setup
  fees, and brokerage. Strict filters require confirmed details, such as an
  attached washroom. Approximate pins and unconfirmed PG availability are
  labeled.
- **Check the trip and neighborhood.** Compare precomputed Geoapify road
  distances and free-flow motorbike and car times to employment hubs where
  covered. See the nearest operational metro station and OpenStreetMap
  nearby essentials. Clearly labeled straight-line distances cover gaps.
- **Organize a search in any city.** My Hunt privately tracks saved homes,
  visits, and costs. Paste a post or upload a screenshot for AI extraction
  with `gpt-4.1-mini`, then review the draft before saving.
- **Find house-hunting buddies.** Browse six-city Buddies posts, filter by
  location and budget, and connect with people looking for a place to share.
- **Share feedback.** Submit a testimonial with a 1–5 star rating. Approved
  testimonials appear on the homepage.

## How listings get there

- Scheduled ingestion collects listings from supported rental portals, including
  NoBroker, MagicBricks, and NextFlat, and from configured public channels.
  [Chrome Capture v0.3.0](tools/fb-capture-extension/README.md) adds a six-city
  picker and warns when the page suggests a different city.
- The ingest photo pipeline ranks up to three approved, distinct photos per
  listing, prioritizes rooms and interiors, and stores images in Cloudflare R2
  when configured. Position zero provides the cover.
- Curators review submissions and reports by city. Operators can refresh
  Analytics and Channel ROI separately to see how many listings each source
  contributes and check pipeline health.

## Stack and access

React, TypeScript, Vite, and MapLibre run on Cloudflare Pages. Supabase provides
Postgres/PostGIS, Google OAuth, private Storage, and Edge Functions. Private
tables are accessed through scoped RPCs and row-level policies. My Hunt
belongs to the signed-in renter, and direct tenant contact is shared only
after approval.

## Run locally

Use Node.js 22.13+ (22.x) or Node.js 24 LTS. Copy `.env.example` to
`.env.local` and set `VITE_SUPABASE_URL` and
`VITE_SUPABASE_PUBLISHABLE_KEY` for your development project.

```sh
npm install
npm run dev
npm run typecheck
npm run lint
npm run build
npx vitest run src/cities.test.ts src/discover/catalog.test.ts tests/unit/commute-pages.test.ts
```

Use explicitly named Vitest files for local checks. Some integration suites
write fixtures to hosted Dev.

## Submission evidence

For the GeeksforGeeks × OpenAI **Build with Codex: One-Month Challenge**,
the [Codex Evidence Pack](CODEX-EVIDENCE.md) documents the eight development
stages, release milestones, verification results and session ledger.
See the [requirements](requirement.md) and [implementation spec](implementation-spec.md)
for scope and contracts.
