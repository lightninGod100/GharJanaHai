import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { createCleanupHandler } from '../../supabase/functions/_shared/cleanup-imports'
import { auth, bucket, cleanObjects, devEnv, reviewed, rpc, sampleJPEG, testService } from '../import/fixtures'

let owner: Awaited<ReturnType<typeof auth>>
const objects: string[] = []
const invocationSecret = 'synthetic-cleanup-invocation-secret-1'

beforeAll(async () => { owner = await auth('OWNER') })
afterAll(async () => {
  if (!owner) return
  await cleanObjects(owner.session.user.id, objects)
  for (const key of objects) await rpc('delete_attachment', { p_key: key }, owner.session.access_token)
})

async function reserve(upload: boolean) {
  const jwt = owner.session.access_token
  const draft = await rpc('save_import', { p_data: { input_kind: 'screenshot', create_key: randomUUID() } }, jwt)
  expect(draft.status).toBe(200)
  const reservation = await rpc('reserve_attachment', { p_draft: draft.data.id, p_mime: 'image/jpeg' }, jwt)
  expect(reservation.status).toBe(200)
  const key = reservation.data.key as string
  objects.push(key)
  if (upload) {
    const result = await owner.client.storage.from(bucket).upload(key, sampleJPEG, { contentType: 'image/jpeg' })
    expect(result.error).toBeNull()
  }
  return { key, draft: draft.data.id as string }
}

function worker(backendFetch?: typeof fetch) {
  const env = devEnv() as ReturnType<typeof devEnv> & { S4_SERVICE_ROLE_KEY?: string }
  if (!env.S4_SERVICE_ROLE_KEY) throw new Error('Hosted Dev service fixture is required.')
  return createCleanupHandler({ url: env.url, serviceKey: env.S4_SERVICE_ROLE_KEY, invocationSecret, backendFetch })
}

function invoke(handler: ReturnType<typeof worker>, secret?: string) {
  return handler(new Request('https://verified-local-test.invalid/cleanup-imports', {
    method: 'POST',
    headers: secret ? { 'x-cleanup-secret': secret } : {},
  }))
}

async function tombstone(key: string) {
  const result = await rpc('delete_attachment', { p_key: key }, owner.session.access_token)
  expect(result.data).toBe(true)
  expect((await rpc('authorize_attachment', { p_key: key }, owner.session.access_token)).data).toBeNull()
}

it('S6 cleanup verifies invocation and leaves reviewed notes intact while purging a logically deleted image', async () => {
  const { key, draft } = await reserve(true)
  const jwt = owner.session.access_token
  const saved = await rpc('finish_import', { p_draft: draft, p_review: { ...reviewed, notes: 'Synthetic note survives' } }, jwt)
  expect(saved.status).toBe(200)
  await tombstone(key)
  const admin = testService()
  const unauthorized = await invoke(worker(), 'incorrect')
  expect(unauthorized.status).toBe(401)
  expect((await admin.storage.from(bucket).download(key)).error).toBeNull()
  expect((await invoke(worker(), invocationSecret)).status).toBe(200)
  expect((await admin.storage.from(bucket).download(key)).error).toBeTruthy()
  expect((await rpc('get_hunt', { p_id: saved.data.id }, jwt)).data.notes).toBe('Synthetic note survives')
  expect((await invoke(worker(), invocationSecret)).status).toBe(200)
}, 45_000)

it('S6 reconciles late Storage arrival and retries an ambiguous Storage outcome independently from successful keys', async () => {
  const late = await reserve(false)
  await tombstone(late.key)
  expect((await invoke(worker(), invocationSecret)).status).toBe(200)
  const admin = testService()
  // Service fixture models an upload that was authorized before tombstoning but arrived afterwards.
  expect((await admin.storage.from(bucket).upload(late.key, sampleJPEG, { contentType: 'image/jpeg' })).error).toBeNull()
  const success = await reserve(true)
  await tombstone(success.key)
  const uncertain = await reserve(true)
  await tombstone(uncertain.key)
  let lostOnce = false
  const transport: typeof fetch = async (input, init) => {
    const response = await fetch(input, init)
    if (!lostOnce && init?.method === 'DELETE' && typeof init.body === 'string' &&
        JSON.parse(init.body).prefixes?.includes(uncertain.key)) {
      // A genuine hosted Storage request happened. Only its response is lost in transit.
      lostOnce = true
      throw new DOMException('Synthetic lost response after real provider call', 'TimeoutError')
    }
    return response
  }
  const result = await invoke(worker(transport), invocationSecret)
  expect(result.status).toBe(503)
  expect(lostOnce).toBe(true)
  expect(await result.json()).toMatchObject({ removed: expect.any(Number), failed: 1 })
  expect((await admin.storage.from(bucket).download(success.key)).error).toBeTruthy()
  expect((await admin.storage.from(bucket).download(late.key)).error).toBeTruthy()
  expect((await rpc('authorize_attachment', { p_key: uncertain.key }, owner.session.access_token)).data).toBeNull()
  const trial = await admin.rpc('attachment_cleanup_status')
  expect(trial.error).toBeNull()
  expect(trial.data.oldest_overdue_seconds).toBeGreaterThanOrEqual(0)
  let retried = false
  const replayTransport: typeof fetch = async (input, init) => {
    if (init?.method === 'DELETE' && typeof init.body === 'string' && JSON.parse(init.body).prefixes?.includes(uncertain.key)) {
      retried = true
    }
    return fetch(input, init)
  }
  await expect.poll(async () => {
    const response = await invoke(worker(replayTransport), invocationSecret)
    return response.ok && retried
  }, { timeout: 20_000, interval: 1_000 }).toBe(true)
  expect((await admin.storage.from(bucket).download(uncertain.key)).error).toBeTruthy()
}, 60_000)
