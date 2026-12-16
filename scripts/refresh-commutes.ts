import { randomUUID } from 'node:crypto'
import { readFile, writeFile } from 'node:fs/promises'

import { locations, provider, record, rows, type Route } from '../supabase/functions/_shared/commute-matrix.ts'

async function main() {
  const [manifestPath, output, fixturePath] = process.argv.slice(2)
  if (!manifestPath || !output) {
    throw new Error('Usage: node --experimental-strip-types scripts/refresh-commutes.ts manifest.json publish.sql [synthetic-responses.json]')
  }
  const raw: unknown = JSON.parse((await readFile(manifestPath, 'utf8')).replace(/^\uFEFF/, ''))
  if (!record(raw)) throw new Error('Expected a Pune office and locality manifest.')
  const first = Array.isArray(raw.rows) && raw.rows.length === 1 ? raw.rows[0] as unknown : null
  const manifest = record(first) && record(first.manifest) ? first.manifest : raw
  const origins = locations(manifest.localities, 'localities')
  const hubs = locations(manifest.hubs, 'hubs')
  const pairCount = origins.length * hubs.length
  if (pairCount > 1000) throw new Error('The Pune manifest exceeds Geoapify’s 1,000 pair request limit.')
  const key = process.env.GEOAPIFY_API_KEY
  if (!fixturePath && !key) throw new Error('Set GEOAPIFY_API_KEY before running a live route matrix refresh.')
  const fixtures: unknown = fixturePath ? JSON.parse((await readFile(fixturePath, 'utf8')).replace(/^\uFEFF/, '')) : null
  if (fixturePath && !record(fixtures)) throw new Error('Expected synthetic drive and motorcycle responses.')

  const routes: Route[] = []
  for (const [mode, travelMode] of [['car', 'drive'], ['motorbike', 'motorcycle']] as const) {
    const response = record(fixtures) ? fixtures[travelMode] : await provider(key!, origins, hubs, travelMode)
    routes.push(...rows(response, origins, hubs, mode))
  }

  const version = randomUUID()
  const demo = Boolean(fixturePath)
  const payload = JSON.stringify(routes).replaceAll("'", "''")
  const source = demo ? 'synthetic-test' : 'geoapify'
  const comment = demo ? '-- Synthetic only. Apply exclusively to GharJanaHai Dev.\n' : ''
  await writeFile(output, `${comment}select private.publish_commutes('${version}',${demo},'${source}','${payload}'::jsonb);\n`, { flag: 'wx' })
  console.log(`Prepared ${routes.length} ${demo ? 'synthetic' : 'Geoapify'} morning baseline cells for one atomic publication.`)
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : 'Route preparation failed. Existing cache remains active.')
  process.exitCode = 1
})
