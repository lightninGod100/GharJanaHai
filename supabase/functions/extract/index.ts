import { createExtractHandler } from '../_shared/import-handlers.ts'
import { readExtractionSettings } from '../_shared/import-gateway.ts'

Deno.serve(createExtractHandler({
  url:Deno.env.get('SUPABASE_URL') ?? '',
  publishableKey:Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  ...readExtractionSettings(name => Deno.env.get(name)),
}))
