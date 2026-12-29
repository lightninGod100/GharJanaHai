import postgres from 'npm:postgres@3.4.8'
import { readExtractionSettings } from '../_shared/import-gateway.ts'
import { createIngestPollHandler } from '../_shared/ingest/runner.ts'
import type { RentMeUpArchiveStore } from '../_shared/ingest/rentmeup-bangalore.ts'

const dbUrl = Deno.env.get('SUPABASE_DB_URL')
const sql = dbUrl ? postgres(dbUrl, { max: 1, idle_timeout: 5, connect_timeout: 5, prepare: false }) : null

// The private schema is outside PostgREST. Each archive call uses the service role for one transaction.
const rentMeUpArchive: RentMeUpArchiveStore | undefined = sql ? {
  knownIds: ids => sql.begin(async tx => {
    await tx.unsafe('set local role service_role')
    await tx.unsafe("set local statement_timeout = '5s'")
    const rows = await tx.unsafe<{ external_id: string }[]>(
      'select external_id from private.rentmeup_archive_known_ids($1::text[]) as known(external_id)',
      [tx.array(ids, 25)],
    )
    return rows.map(row => row.external_id)
  }),
  upsert: rows => sql.begin(async tx => {
    await tx.unsafe('set local role service_role')
    await tx.unsafe("set local statement_timeout = '5s'")
    const [result] = await tx.unsafe<{ archived: number }[]>(
      'select private.rentmeup_archive_upsert($1::text::jsonb) as archived',
      [JSON.stringify(rows)],
    )
    if (!result) throw new Error('Missing RentMeUp archive upsert result')
    return result.archived
  }),
} : undefined

Deno.serve(createIngestPollHandler({
  url: (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, ''),
  serviceKey: Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
  invocationSecret: Deno.env.get('INGEST_POLL_SECRET') ?? '',
  r2PublicUrl: Deno.env.get('R2_PUBLIC_URL'),
  phonePepper: Deno.env.get('INGEST_PHONE_PEPPER') ?? '',
  rentMeUpArchive,
  ...readExtractionSettings(name => Deno.env.get(name)),
  autoPublish: Deno.env.get('INGEST_AUTO_PUBLISH') === 'true',
  geoapifyKey: Deno.env.get('GEOAPIFY_API_KEY'),
  redditClientId: Deno.env.get('REDDIT_CLIENT_ID'),
  redditClientSecret: Deno.env.get('REDDIT_CLIENT_SECRET'),
}))
