import { createCleanupHandler } from '../_shared/cleanup-imports.ts'
import { readR2Config } from '../_shared/r2.ts'

Deno.serve(createCleanupHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  r2: readR2Config(name => Deno.env.get(name)),
  invocationSecret: Deno.env.get('ATTACHMENT_CLEANUP_SECRET') ?? '',
}))
