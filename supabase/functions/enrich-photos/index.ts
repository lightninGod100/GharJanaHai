import { createEnrichPhotos } from '../_shared/enrich-photos.ts'

Deno.serve(createEnrichPhotos({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  anonKey: Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  ingestSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
  openAIKey: Deno.env.get('OPENAI_API_KEY') ?? '',
}))
