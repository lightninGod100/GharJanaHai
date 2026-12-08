import { createClient } from '@supabase/supabase-js'
import { loadEnv } from 'vite'

export const devRef = 'cbrdkbgfgrricmimeaed'
export const devURL = `https://${devRef}.supabase.co`
export const bucket = 'hunt-source-private'
export const testEdge = 'http://127.0.0.1:4184'
// A genuine 16×8 JPEG made from a solid synthetic canvas.
export const sampleJPEG = Uint8Array.from(Buffer.from('/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAAIABADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD3+iiigD//2Q==','base64'))
export const reviewed = { title: 'Synthetic reviewed draft', category: 'room', city: 'Pune', point: [73.92,18.55],
  rent_basis: 'room', charges: [], notes: '', visit_date: null, status: 'shortlisted' }

export function devEnv() {
  const env = loadEnv('test', process.cwd(), ['VITE_SUPABASE_','S2_','S4_'])
  if (env.VITE_SUPABASE_URL?.replace(/\/$/,'') !== devURL ||
    !env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith('sb_publishable_')) throw Error('Verified hosted Dev required')
  return { ...env, url: devURL, anonKey: env.VITE_SUPABASE_PUBLISHABLE_KEY }
}

export async function auth(role: 'OWNER'|'OTHER'|'CURATOR'|'QUOTA') {
  const env = devEnv()
  const name = role === 'OWNER' || role === 'OTHER' ? `S2_${role}` : `S4_${role}`
  const email = (env as Record<string,string>)[`${name}_EMAIL`]
  const password = (env as Record<string,string>)[`${name}_PASSWORD`]
  if (!email?.endsWith('@example.invalid') || !password) throw Error(`Missing disposable ${role} auth fixture`)
  const client = createClient(devURL,env.anonKey,{ auth: { persistSession:false,autoRefreshToken:false } })
  const res = await client.auth.signInWithPassword({email,password})
  if (res.error || !res.data.session) throw Error(`Test authentication failed for ${role}: ${res.error?.code}`)
  const verified = await client.auth.getUser(res.data.session.access_token)
  if (verified.error || verified.data.user.id !== res.data.session.user.id) throw Error('Dev JWT verification failed')
  return { client,session:res.data.session }
}

async function result(response: Response) {
  const text = await response.text()
  return { status:response.status,data:text ? JSON.parse(text) : null }
}

export async function rpc(name: string, payload: object, jwt?:string) {
  const { anonKey } = devEnv()
  return result(await fetch(`${devURL}/rest/v1/rpc/${name}`, {
    method:'POST',headers:{ apikey:anonKey,'Content-Type':'application/json',...(jwt && {Authorization:`Bearer ${jwt}`}) },
    body:JSON.stringify(payload),signal:AbortSignal.timeout(15_000),
  }))
}

export function edge(path: 'extract'|'attachment', payload: object, jwt?:string) {
  return fetch(`${testEdge}/${path}`, {
    method:'POST',headers:{'Content-Type':'application/json',...(jwt && {Authorization:`Bearer ${jwt}`}) },
    body:JSON.stringify(payload), signal:AbortSignal.timeout(25_000),
  })
}

export function testService() {
  const env=devEnv() as ReturnType<typeof devEnv> & {S4_SERVICE_ROLE_KEY?:string}
  if (!env.S4_SERVICE_ROLE_KEY) throw Error('Missing privileged Dev fixture configuration')
  return createClient(devURL,env.S4_SERVICE_ROLE_KEY,{auth:{persistSession:false,autoRefreshToken:false}})
}

export async function cleanObjects(ownerId: string, keys: string[]) {
  if (!keys.length) return
  if (keys.some(key=>!key.startsWith(ownerId+'/'))) throw Error('Invalid test cleanup target')
  const admin=testService()
  const {error}=await admin.storage.from(bucket).remove([...new Set(keys)])
  if (error) throw Error('Could not clean this test run’s synthetic attachments.')
}

export async function metric(key:string) {
  const result=await fetch(`${testEdge}/metrics?key=${encodeURIComponent(key)}`)
  if (!result.ok) throw Error('Missing Deno test harness metrics.')
  return result.json()
}
