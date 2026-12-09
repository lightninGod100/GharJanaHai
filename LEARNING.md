# GharJanaHai learnings

- An imported WhatsApp screenshot can yield a dead public listing if its only contact is removed. Check the contact path before publication.
- In Pune commute estimates, “bike” means a motorized two-wheeler. Verify the routing profile and distinguish baseline duration from peak traffic.
- Compress screenshots before upload, then check small digits for readability. A blurred rent or phone number makes the smaller file unusable.
- With MapLibre 6 and Vite, bundle the map worker explicitly and verify the production bundle with real tile requests. A successful basemap request alone cannot prove that listing pins render.
- Use a block body when a React effect calls `window.scrollTo`. Recent Chromium can return a promise, which React would otherwise treat as an effect cleanup.
- On hosted Supabase, our custom hunt function owner could not call `auth.uid()` through the managed Auth schema. The private actor helper reads the verified PostgREST request subject. Retest both owner access and cross-account denial whenever role grants change.
- PostgREST custom errors require a `headers` object in the detail JSON, even when it is empty. Omitting it turned a private-lead 404 into a 500 in integration tests.

- Mixed-width migration prefixes can sort follow-up SQL before the tables and roles it depends on. Verify the CLI order against an empty database and use fixed-width UTC timestamps for new versions.
- Scope revealed contact state to both the viewer and the listing so navigation cannot carry a previously revealed handle into another listing.
- Public photo withdrawal removes the listing reference immediately. A prior public download can remain cached for its advertised five-minute lifetime, so verify origin removal with a fresh URL.
