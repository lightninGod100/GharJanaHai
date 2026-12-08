import { createExtractHandler } from '../_shared/import-handlers.ts'

Deno.serve(createExtractHandler({
  url:Deno.env.get('SUPABASE_URL') ?? '',
  publishableKey:Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  openAIKey:Deno.env.get('OPENAI_API_KEY') ?? '',
  openAIModel:Deno.env.get('OPENAI_MODEL'),
}))
