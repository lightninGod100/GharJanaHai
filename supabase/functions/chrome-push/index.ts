import { createChromePushHandler } from '../_shared/chrome-push.ts'
import { readR2Config } from '../_shared/r2.ts'

Deno.serve(createChromePushHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  r2: readR2Config(name => Deno.env.get(name)),
  invocationSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  phonePepper: Deno.env.get('INGEST_PHONE_PEPPER') ?? '',
  openAIKey: Deno.env.get('OPENAI_API_KEY'),
  autoPublish: Deno.env.get('INGEST_AUTO_PUBLISH') === 'true',
  openAIModel: Deno.env.get('OPENAI_MODEL'),
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
}))
