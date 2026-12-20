import { createIngestPollHandler } from '../_shared/ingest/runner.ts'

Deno.serve(createIngestPollHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  invocationSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  phonePepper: Deno.env.get('INGEST_PHONE_PEPPER') ?? '',
  openAIKey: Deno.env.get('OPENAI_API_KEY'),
  autoPublish: Deno.env.get('INGEST_AUTO_PUBLISH') === 'true',
  openAIModel: Deno.env.get('OPENAI_MODEL'),
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
  redditClientId: Deno.env.get('REDDIT_CLIENT_ID'),
  redditClientSecret: Deno.env.get('REDDIT_CLIENT_SECRET'),
}))
