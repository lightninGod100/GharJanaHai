import { createCleanupHandler } from '../_shared/cleanup-imports.ts'

Deno.serve(createCleanupHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  invocationSecret: Deno.env.get('ATTACHMENT_CLEANUP_SECRET') ?? '',
}))
