# Slice 2 hosted acceptance tests

Use only the verified Supabase development project `cbrdkbgfgrricmimeaed`. Both suites check the URL, real Auth and the public catalog before exercising the new contracts. A missing fixture, invalid JWT, inaccessible endpoint or browser startup error is a setup failure. Before Slice 2 is implemented, `save_hunt` and `save_listing` are expected to return PostgREST `PGRST202` and the browser save and tracker entry points are expected to be absent.

## Fixtures

1. Configure the dev project URL and publishable key in ignored `.env.local`. The public catalog must have the standard Kharadi room and Baner PG place from Slice 1.
2. In the same dev project, use an authorized operator to create two disposable, email-confirmed password users with unique `@example.invalid` addresses. Set `S2_OWNER_EMAIL`, `S2_OWNER_PASSWORD`, `S2_OTHER_EMAIL` and `S2_OTHER_PASSWORD` in ignored `.env.test.local`. Store keys and fixture passwords locally.
3. Provision one additional synthetic, published Pune vacancy with a valid synthetic contact path, a unique v4 UUID, `is_demo = true`, and a title starting with `S2 lifecycle `. Use longitude/latitude `[74.06, 18.71]` within the dedicated test extent `[74.05, 18.70, 74.07, 18.72]`, outside the standard catalog test viewport. Set `S2_EXPIRABLE_VACANCY_ID` to that ID. The lifecycle test uses a logged-in Supabase CLI with write access to expire only that dedicated synthetic row after the private snapshot is saved.

## Run from the project directory

```powershell
npm.cmd test -- tests/hunt/hunt.integration.test.ts
npm.cmd run test:e2e -- tests/hunt/hunt.spec.ts
```

After each run, use an authorized operator to delete only the run's dedicated vacancy and its path and remove both disposable Auth users with their test rows. Use fresh accounts and a fresh lifecycle fixture for a rerun. The suites use synthetic titles, notes and charge data. Browser cases start with separate contexts and no real user activity.
