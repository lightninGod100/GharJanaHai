import { timingSafeEqual } from 'node:crypto'
import { isRecord, keyPattern, uuidPattern } from './import-gateway.ts'
import { createIngestedPhotoStorage } from './ingested-photo.ts'
import type { R2Config } from './r2.ts'

type CleanupConfig = {
  url: string
  serviceKey: string
  invocationSecret: string
  r2?: R2Config
  backendFetch?: typeof fetch
}

type Claim = { key: string; lease: string }

function matchesSecret(supplied: string | null, expected: string) {
  if (!supplied || expected.length < 32 || expected.length > 128 || supplied.length !== expected.length) return false
  const encoder = new TextEncoder()
  const received = encoder.encode(supplied)
  const secret = encoder.encode(expected)
  return received.length === secret.length && timingSafeEqual(received, secret)
}

function isClaim(value: unknown): value is Claim {
  return isRecord(value) && typeof value.key === 'string' && keyPattern.test(value.key) &&
    typeof value.lease === 'string' && uuidPattern.test(value.lease)
}

export function createCleanupHandler(config: CleanupConfig) {
  const http = config.backendFetch ?? fetch
  const headers = {
    'Content-Type': 'application/json',
    apikey: config.serviceKey,
    ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: `Bearer ${config.serviceKey}` }),
  }

  function postgrest(name: string, body: object) {
    return http(`${config.url}/rest/v1/rpc/${name}`, {
      method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(5_000),
    }).then((response) => {
      if (!response.ok) throw new Error('Cleanup queue is unavailable.')
      return response.json() as Promise<unknown>
    })
  }

  const { removeObjects } = createIngestedPhotoStorage(config, postgrest, http)

  async function remove(claim: Claim) {
    let acknowledged = false
    try {
      const response = await http(`${config.url}/storage/v1/object/hunt-source-private`, {
        method: 'DELETE', headers, body: JSON.stringify({ prefixes: [claim.key] }),
        signal: AbortSignal.timeout(6_000),
      })
      // Empty arrays mean nothing matched. The queue checks exact metadata absence as well.
      acknowledged = response.ok && Array.isArray(await response.json())
    } catch {
      // An unknown outcome stays retryable even if the provider already removed the blob.
    }
    try {
      return await postgrest('finish_attachment_cleanup', {
        p_key: claim.key, p_lease: claim.lease, p_removed: acknowledged,
      }) === true
    } catch {
      // Leave a timed lease behind so a later worker can recover.
      return false
    }
  }

  return async (request: Request) => {
    const noStore = { 'Cache-Control': 'no-store' }
    if (request.method !== 'POST') return Response.json({ error: 'Method not allowed' }, { status: 405, headers: noStore })
    if (!matchesSecret(request.headers.get('x-cleanup-secret'), config.invocationSecret)) {
      return Response.json({ error: 'Unauthorized' }, { status: 401, headers: noStore })
    }
    if (!config.serviceKey || !/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(config.url)) {
      return Response.json({ error: 'Cleanup not configured' }, { status: 503, headers: noStore })
    }

    let claimed = 0
    let removed = 0
    let failed = 0
    let expired_photos_purged = 0
    let expired_curator_cleared = 0
    try {
      // Bound runtime even when reopening a paused project with a large backlog.
      for (let batchNumber = 0; batchNumber < 3; batchNumber++) {
        const batch = await postgrest('claim_attachment_cleanup', { p_limit: 10 })
        if (!Array.isArray(batch) || batch.length > 10 || !batch.every(isClaim)) {
          throw new Error('Invalid cleanup queue response.')
        }
        claimed += batch.length
        for (let offset = 0; offset < batch.length; offset += 5) {
          const outcomes = await Promise.all(batch.slice(offset, offset + 5).map(remove))
          const successes = outcomes.filter(Boolean).length
          removed += successes
          failed += outcomes.length - successes
        }
        if (batch.length < 10) break
      }
      const queue = await postgrest('record_attachment_cleanup_run', { p_success: failed === 0 })
      if (!isRecord(queue)) throw new Error('Invalid cleanup metrics.')
      const expired = await postgrest('cleanup_expired_listing_assets', {})
      if (!isRecord(expired) || !Array.isArray(expired.storage_paths) ||
          !expired.storage_paths.every(path => typeof path === 'string' && path.length > 0) ||
          typeof expired.photos_purged !== 'number' || typeof expired.curator_cleared !== 'number') {
        throw new Error('Invalid expired listing cleanup response.')
      }
      expired_photos_purged = expired.photos_purged
      expired_curator_cleared = expired.curator_cleared
      for (let offset = 0; offset < expired.storage_paths.length; offset += 100) {
        const paths = expired.storage_paths.slice(offset, offset + 100)
        const { ok } = await removeObjects(paths)
        if (!ok || await postgrest('finish_expired_listing_asset_cleanup', { p_paths: paths }) !== true) {
          throw new Error('Expired listing photos could not be removed.')
        }
      }
      const summary = { claimed, removed, failed, ...queue, expired_photos_purged, expired_curator_cleared }
      console.info('Attachment cleanup', summary)
      return Response.json(summary, { status: failed ? 503 : 200, headers: noStore })
    } catch {
      const summary = { claimed, removed, failed, expired_photos_purged, expired_curator_cleared }
      console.error('Attachment cleanup could not complete', summary)
      return Response.json(summary, { status: 503, headers: noStore })
    }
  }
}
