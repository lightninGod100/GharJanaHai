# Hosted Slice 4 verification

Use only the verified `gharjanahai-dev` project. The Deno runner executes the same handler factories as the deployed Edge Functions. Auth, database, RLS and Storage calls go to the real hosted dev project. Only the OpenAI request uses a deterministic provider response. The runner is loopback-only and the browser's Playwright intercept redirects only the two Edge Function URLs to it. The client bundle has no test endpoint or fixture switch.

## Environment

Keep the verified project URL and publishable key in `.env.local`. In ignored `.env.test.local`, use distinct disposable confirmed `@example.invalid` accounts for `S2_OWNER_EMAIL/PASSWORD`, `S2_OTHER_EMAIL/PASSWORD`, `S4_CURATOR_EMAIL/PASSWORD`, and `S4_QUOTA_EMAIL/PASSWORD`. The last pair isolates quota-cap checks from the browser journeys. Keep the Dev-only privileged key in `S4_SERVICE_ROLE_KEY` in the same ignored file. Never pass that key to Vite or to Playwright's browser context. Renew the synthetic account fixtures for full reruns if the ordinary test account hits the real daily user limit.

## Commands

Apply all Slice 4 migrations to Dev with the reviewed operator workflow. Run the quota acceptance in its rollback transaction:

```powershell
npx.cmd supabase db query --remote=cbrdkbgfgrricmimeaed --yes --file tests/import/quota.integration.sql
npx.cmd --yes deno check tests/import/edge-runner.ts supabase/functions/extract/index.ts supabase/functions/attachment/index.ts
```

Start the loopback test runner in a separate terminal:

```powershell
npx.cmd --yes deno run --allow-net="127.0.0.1:4184,cbrdkbgfgrricmimeaed.supabase.co" --allow-env="VITE_SUPABASE_URL,VITE_SUPABASE_PUBLISHABLE_KEY,S4_SERVICE_ROLE_KEY" --env-file=.env.local --env-file=.env.test.local tests/import/edge-runner.ts
```

Then run these from the repository:

```powershell
npm.cmd test -- tests/import/import.integration.test.ts
npm.cmd run test:e2e -- tests/import/import.spec.ts
```

Stop the runner after testing. The suites remove only their own confirmed object keys through the real Storage API. Remove the disposable Auth users after all reruns to clear their private draft and hunt fixtures. Keep the manifest tombstones for the later cleanup slice. The test SQL rolls back its fixed-date ledger and synthetic users.

## Hosted function setup

Deploy `extract` and `attachment` to the verified target. Both functions authenticate by validating the actual user's bearer JWT against Supabase Auth. In a hosted project whose gateway only supports legacy JWT validation, configure its gateway to pass requests through to the handler's explicit verification. Set the operator's `OPENAI_API_KEY` as a Supabase function secret before live AI use. The optional `OPENAI_MODEL` defaults to `gpt-6.1-terra`. A missing provider key leaves manual review available.

The provider runner validates `store: false`, strict JSON schema and the inline image payload. Expiry/deletion blocks authorization immediately. The real source image remains eligible for the scheduled Storage API cleanup introduced in Slice 6. Separate OpenAI processing retention applies when live extraction is enabled. [OpenAI data controls](https://developers.openai.com/api/docs/guides/your-data)
