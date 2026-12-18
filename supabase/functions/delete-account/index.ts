import { createClient } from 'npm:@supabase/supabase-js@2.120.0'
import { bearer, cors, json } from '../_shared/import-gateway.ts'

type StorageObject = { bucket: string; name: string }

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)

  const token = bearer(request)
  if (!token) return json({ error: 'Sign in required.' }, 401)

  try {
    const url = Deno.env.get('SUPABASE_URL') ?? ''
    const options = { auth: { autoRefreshToken: false, persistSession: false } }
    const supabase = createClient(url, Deno.env.get('SUPABASE_ANON_KEY') ?? '', options)
    const { data: { user }, error: authError } = await supabase.auth.getUser(token)
    if (authError || !user) return json({ error: 'Sign in required.' }, 401)

    const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', options)
    const args = { p_user_id: user.id }
    const { data: objects, error: objectError } = await admin.rpc('account_storage_objects', args)
    if (objectError) throw objectError

    const buckets = new Map<string, string[]>()
    for (const { bucket, name } of objects as StorageObject[]) {
      const names = buckets.get(bucket) ?? []
      names.push(name)
      buckets.set(bucket, names)
    }
    for (const [bucket, names] of buckets) {
      for (let offset = 0; offset < names.length; offset += 100) {
        const { error } = await admin.storage.from(bucket).remove(names.slice(offset, offset + 100))
        if (error) throw error
      }
    }

    const { error: cleanupError } = await admin.rpc('cleanup_user_data', args)
    if (cleanupError) throw cleanupError
    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id)
    if (deleteError && deleteError.code !== 'user_not_found') throw deleteError
    return json({ ok: true })
  } catch {
    return json({ error: 'Account deletion could not be completed. Please try again.' }, 503)
  }
})
