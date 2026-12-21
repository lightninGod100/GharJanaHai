import { expect, it } from 'vitest'
import { flagLabel } from '../../src/curation/presentation'
import { createCleanupHandler } from '../../supabase/functions/_shared/cleanup-imports'

const secret = 'synthetic-cleanup-invocation-secret-1'
const paths = Array.from({ length: 102 }, (_, i) => `listing/photo-${i}.webp`)

function worker(storagePaths: string[], storageStatus = 200) {
  const batches: string[][] = []
  const acknowledgements: string[][] = []
  const handler = createCleanupHandler({
    url: 'https://abcdefghijklmnopqrst.supabase.co',
    serviceKey: 'sb_secret_test',
    invocationSecret: secret,
    backendFetch: async (input, init) => {
      const path = new URL(String(input)).pathname.split('/').at(-1)
      switch (path) {
        case 'claim_attachment_cleanup': return Response.json([])
        case 'record_attachment_cleanup_run': return Response.json({})
        case 'cleanup_expired_listing_assets':
          return Response.json({ storage_paths: storagePaths, photos_purged: storagePaths.length / 2, curator_cleared: 2 })
        case 'tenant-listing-photos':
          expect(init?.method).toBe('DELETE')
          batches.push(JSON.parse(String(init?.body)).prefixes)
          return Response.json([], { status: storageStatus })
        case 'finish_expired_listing_asset_cleanup':
          acknowledgements.push(JSON.parse(String(init?.body)).p_paths)
          return Response.json(true)
        default: throw new Error('Unexpected cleanup request')
      }
    },
  })
  return { batches, acknowledgements, response: handler(new Request('https://worker.invalid', {
    method: 'POST', headers: { 'x-cleanup-secret': secret },
  })) }
}

it('labels the curator expiry flag', () => {
  expect(flagLabel('expired')).toBe('Expired')
})

it('removes expired photo variants in chunks and reports cleanup counts', async () => {
  const { batches, acknowledgements, response } = worker(paths)
  const result = await response
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ expired_photos_purged: 51, expired_curator_cleared: 2 })
  expect(batches).toEqual([paths.slice(0, 100), paths.slice(100)])
  expect(acknowledgements).toEqual(batches)
})

it('skips Storage when no paths were returned', async () => {
  const { batches, response } = worker([])
  const result = await response
  expect(result.status).toBe(200)
  expect(await result.json()).toMatchObject({ expired_photos_purged: 0, expired_curator_cleared: 2 })
  expect(batches).toEqual([])
})

it('leaves failed Storage removals pending for retry', async () => {
  const { acknowledgements, response } = worker(paths.slice(0, 2), 503)
  const result = await response
  expect(result.status).toBe(503)
  expect(acknowledgements).toEqual([])
})
