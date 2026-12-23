import { createEnrichPhotos } from '../_shared/enrich-photos.ts'
import { readR2Config } from '../_shared/r2.ts'

Deno.serve(createEnrichPhotos({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  r2: readR2Config(name => Deno.env.get(name)),
  anonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  ingestSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
  openAIKey: Deno.env.get('OPENAI_API_KEY') ?? '',
}))
