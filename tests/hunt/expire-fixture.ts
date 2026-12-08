import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { devRef, room } from './fixtures'

// Requires the developer's Supabase CLI login. SQL never alters shared catalog fixtures.
export function expireSyntheticVacancy(id: string) {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id) || id === room.id) {
    throw new Error('Refusing to expire a non-namespaced vacancy.')
  }

  const filter = `id = '${id}'::uuid and is_demo and title like 'S2 lifecycle %'`
  const directory = mkdtempSync(join(tmpdir(), 'gharjanahai-s2-'))
  const sql = join(directory, 'expire-demo-vacancy.sql')
  try {
    writeFileSync(sql, `
update private.listings set expires_at = now() - interval '1 second' where ${filter};
select case when exists (
  select 1 from private.listings where ${filter} and expires_at < now()
) then 's2_expiry_confirmed' else 's2_expiry_not_confirmed' end as result;
`)
    const result = execFileSync(process.execPath, [
      'node_modules/supabase/dist/supabase.js', 'db', 'query',
      `--remote=${devRef}`, '--yes', '--output-format=json', '--file', sql,
    ], { encoding: 'utf8', timeout: 20_000 })
    if (!result.includes('s2_expiry_confirmed')) {
      throw new Error('No dedicated Slice 2 vacancy matched the expiry control.')
    }
  } finally {
    try {
      unlinkSync(sql)
    } finally {
      rmdirSync(directory)
    }
  }
}
