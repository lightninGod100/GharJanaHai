import { parseRentMeUpListingLinks, portalHeaders } from './connectors.ts'
import { fetchRentMeUpBackfillDetail, type RentMeUpArchive } from './rentmeup-backfill.ts'

const listingUrl = 'https://rentmeup.in/flats-and-rooms-in-bangalore'

export type RentMeUpArchiveStore = {
  knownIds(ids: string[]): Promise<string[]>
  upsert(rows: RentMeUpArchive[]): Promise<number>
}

export async function collectRentMeUpBangalore(
  archive: RentMeUpArchiveStore, fetcher: typeof fetch,
) {
  const response = await fetcher(listingUrl, {
    headers: portalHeaders, redirect: 'manual', signal: AbortSignal.timeout(12_000),
  })
  if (!response.ok) {
    await response.body?.cancel()
    throw new Error('RentMeUp Bangalore listing page unavailable')
  }
  const links = parseRentMeUpListingLinks(await response.text())
  if (!links.length) throw new Error('No RentMeUp Bangalore links found')

  const known = new Set(await archive.knownIds(links.map(link => link.id)))
  const pending = links.filter(link => !known.has(link.id))
  let archived = 0
  let skipped = 0
  let failed = 0
  const now = Date.now()
  for (let offset = 0; offset < pending.length; offset += 2) {
    if (offset) await new Promise(resolve => setTimeout(resolve, 250))
    const results = await Promise.allSettled(pending.slice(offset, offset + 2).map(link =>
      fetchRentMeUpBackfillDetail(link.id, fetcher, now, link)))
    const rows: RentMeUpArchive[] = []
    for (const result of results) {
      if (result.status === 'rejected') failed++
      else if (result.value.kind === 'archive' && result.value.city === 'bengaluru') rows.push(result.value.archive)
      else skipped++
    }
    if (rows.length) archived += await archive.upsert(rows)
  }
  return {
    status: failed ? 'partial' : 'ok',
    found: links.length, known: links.length - pending.length, archived, skipped, failed,
  }
}
