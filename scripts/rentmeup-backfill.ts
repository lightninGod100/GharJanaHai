import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { setTimeout as delay } from 'node:timers/promises'
import { fetchRentMeUpBackfillDetail, type RentMeUpArchive } from '../supabase/functions/_shared/ingest/rentmeup-backfill.ts'

const devRef = 'cbrdkbgfgrricmimeaed'
const { values } = parseArgs({ options: {
  'project-ref': { type: 'string', default: devRef },
  'start-id': { type: 'string', default: '1' },
  'end-id': { type: 'string', default: '2000' },
  apply: { type: 'boolean', default: false },
} })

function detailId(value: string) {
  const id = Number(value)
  if (!/^[1-9]\d*$/.test(value) || !Number.isSafeInteger(id)) throw new Error('Expected a positive numeric ID')
  return id
}

const projectRef = values['project-ref']
const startId = detailId(values['start-id'])
const endId = detailId(values['end-id'])
const invocationSecret = process.env.INGEST_POLL_SECRET
if (!/^[a-z]{20}$/.test(projectRef) || endId < startId) throw new Error('Invalid project ref or ID range')
if (values.apply && !invocationSecret) throw new Error('Set INGEST_POLL_SECRET for the target project')

function runSql(args: string[]) {
  const cli = resolve('node_modules/supabase/dist/supabase.js')
  return execFileSync(process.execPath, [cli, 'db', 'query', '--remote=' + projectRef, ...args], {
    encoding: 'utf8', timeout: 60_000, stdio: ['ignore', 'pipe', 'pipe'],
  })
}

function existingPuneIds() {
  const output = runSql(['--read-only',
    "select i.external_id from private.ingest_items i join private.ingest_sources s on s.id = i.source_id where s.handle = 'rentmeup_pune'",
  ])
  const { rows } = JSON.parse(output) as { rows: { external_id: string }[] }
  return new Set(rows.map(row => row.external_id))
}

function writeArchive(rows: RentMeUpArchive[]) {
  if (!rows.length) return
  const directory = mkdtempSync(join(tmpdir(), 'rentmeup-backfill-'))
  const file = join(directory, 'archive.sql')
  try {
    for (let offset = 0; offset < rows.length; offset += 50) {
      const payload = Buffer.from(JSON.stringify(rows.slice(offset, offset + 50)), 'utf8').toString('base64')
      writeFileSync(file, [
        'insert into private.rentmeup_archive (source, external_id, city, canonical_url, title, raw_description,',
        '  rent_inr, address, latitude, longitude, posted_at, photo_urls, json_ld)',
        'select source, external_id, city, canonical_url, title, raw_description,',
        '  rent_inr, address, latitude, longitude, posted_at, photo_urls, json_ld',
        "from jsonb_populate_recordset(null::private.rentmeup_archive, convert_from(decode('" + payload + "', 'base64'), 'UTF8')::jsonb)",
        'on conflict (source, external_id) do update set',
        '  city = excluded.city, canonical_url = excluded.canonical_url, title = excluded.title,',
        '  raw_description = excluded.raw_description, rent_inr = excluded.rent_inr, address = excluded.address,',
        '  latitude = excluded.latitude, longitude = excluded.longitude, posted_at = excluded.posted_at,',
        '  photo_urls = excluded.photo_urls, json_ld = excluded.json_ld, last_seen_at = now();',
      ].join('\n'), 'utf8')
      try {
        runSql(['--file', file, '--yes'])
      } catch {
        throw new Error('Archive upsert failed at batch starting with ID ' + rows[offset]?.external_id)
      }
    }
  } finally {
    rmSync(file, { force: true })
    rmdirSync(directory)
  }
}

async function ingestPune(ids: string[]) {
  for (const id of ids) {
    const response = await fetch('https://' + projectRef + '.supabase.co/functions/v1/ingest-poll', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-ingest-secret': invocationSecret ?? '' },
      body: JSON.stringify({ action: 'rentmeup_backfill', id }), signal: AbortSignal.timeout(120_000),
    })
    if (!response.ok) throw new Error('Pune ingest failed for ID ' + id + ' with HTTP ' + response.status)
    const result = await response.json() as { status: string }
    console.log(JSON.stringify({ puneId: id, outcome: result.status }))
  }
}

async function walk(knownIds: ReadonlySet<string>) {
  const started = Date.now()
  const cities = new Map<string, number>()
  const pune: string[] = []
  const archive: RentMeUpArchive[] = []
  const errors: { id: number; message: string }[] = []
  let missing = 0
  let consecutiveMissing = 0
  let eligiblePune = 0
  let lastId = startId
  let nextRequest = 0
  const fetcher: typeof fetch = async (input, init) => {
    const scheduled = Math.max(nextRequest, Date.now())
    nextRequest = scheduled + 250
    await delay(Math.max(0, scheduled - Date.now()))
    return fetch(input, init)
  }

  for (let first = startId; first <= endId; first += 2) {
    const ids = first === endId ? [first] : [first, first + 1]
    const results = await Promise.all(ids.map(async id => {
      try {
        return { id, detail: await fetchRentMeUpBackfillDetail(String(id), fetcher, started) }
      } catch (error) {
        return { id, error: error instanceof Error ? error.message : 'Request failed' }
      }
    }))
    for (const result of results) {
      lastId = result.id
      if (result.detail?.kind === 'missing') {
        missing++
        consecutiveMissing++
        continue
      }
      consecutiveMissing = 0
      if (!result.detail) {
        errors.push({ id: result.id, message: result.error })
        continue
      }
      const detail = result.detail
      cities.set(detail.city, (cities.get(detail.city) ?? 0) + 1)
      if (detail.kind === 'archive') archive.push(detail.archive)
      if (detail.kind === 'pune') {
        eligiblePune++
        if (!knownIds.has(detail.candidate.external_id)) pune.push(detail.candidate.external_id)
      }
    }
    if (Math.floor(lastId / 100) !== Math.floor((first - 1) / 100)) console.error('Scanned through RentMeUp ID ' + lastId)
    if (results.some(result => result.error === 'RentMeUp HTTP 429' || result.error === 'RentMeUp HTTP 403')) break
    if (lastId > 1005 && consecutiveMissing >= 30) break
  }

  console.log(JSON.stringify({
    mode: values.apply ? 'apply' : 'dry-run', startId, lastId, cities: Object.fromEntries(cities),
    eligiblePune, alreadyIngestedPune: eligiblePune - pune.length, newPune: pune.length, newPuneIds: pune,
    bangalore: archive.length, missing, errorCount: errors.length, errors, runtimeSeconds: (Date.now() - started) / 1_000,
  }, null, 2))
  if (values.apply) {
    writeArchive(archive)
    await ingestPune(pune)
  }
  if (errors.length) process.exitCode = 1
}

try {
  await walk(existingPuneIds())
} catch (error) {
  // The CLI may include submitted SQL in its error output.
  console.error(error instanceof Error && !('stderr' in error) ? error.message : 'Supabase CLI read failed')
  process.exitCode = 1
}
