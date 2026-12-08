import { createAttachmentHandler } from '../_shared/import-handlers.ts'

Deno.serve(createAttachmentHandler({
  url:Deno.env.get('SUPABASE_URL') ?? '',
  publishableKey:Deno.env.get('SUPABASE_ANON_KEY') ?? '',
  serviceKey:Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  openAIKey:'',
}))
