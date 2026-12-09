import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { devEnv, devRef } from '../import/fixtures'

export function query<T>(sql: string): T[] {
  devEnv()
  const cli = resolve('node_modules/supabase/dist/supabase.js')
  const output = execFileSync(process.execPath, [cli, 'db', 'query', '--remote=' + devRef, sql, '--yes'], {
    encoding: 'utf8', timeout: 25_000,
  })
  return (JSON.parse(output) as { rows: T[] }).rows
}
