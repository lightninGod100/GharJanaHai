import { createChromePushHandler } from '../_shared/chrome-push.ts'
import { readExtractionSettings } from '../_shared/import-gateway.ts'
import { readR2Config } from '../_shared/r2.ts'

Deno.serve(createChromePushHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  r2: readR2Config(name => Deno.env.get(name)),
  invocationSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  phonePepper: Deno.env.get('INGEST_PHONE_PEPPER') ?? '',
  ...readExtractionSettings(name => Deno.env.get(name)),
  autoPublish: Deno.env.get('INGEST_AUTO_PUBLISH') === 'true',
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
}))
