# GharJanaHai

**Live app** [gharjanahai.pages.dev](https://gharjanahai.pages.dev)

GharJanaHai helps renters find flats, rooms, and PGs, see the full move-in
cost, and compare commutes before visiting. Built for GeeksforGeeks × OpenAI
Build with Codex.

## What renters can do

- **Explore six cities.** Browse source-linked rentals in Pune, Bengaluru,
  Hyderabad, Mumbai, Chennai, and Delhi NCR. All six cities are live in
  production, and Home shows current listing counts.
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
- The **Curation City filter** scopes review, incomplete intake, and reports.
  **Channel ROI analytics** tracks scanned, published, and wasted items by
  city and source channel. Pipeline Health Alerts on `/analytics` show
  timestamped issues for operators. A shared `<ErrorState>` component gives
  users consistent feedback and recovery actions when a page or section fails.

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

The [Codex Evidence Pack](CODEX-EVIDENCE.md) records lifecycle coverage,
engineering milestones, verification, and all 154 Codex sessions. See
[requirements](requirement.md) and the [implementation spec](implementation-spec.md) for scope and contracts.
