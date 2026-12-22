import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'

let directory: string
beforeEach(() => { directory = mkdtempSync(join(tmpdir(), 'gjh-city-geo-')) })
afterEach(() => { rmSync(directory, { recursive: true, force: true }) })

function run(script: string, args: string[], prelude?: string) {
  const preload = prelude ? ['--import', 'data:text/javascript,' + encodeURIComponent(prelude)] : []
  return spawnSync(process.execPath, [...preload, '--experimental-strip-types', 'scripts/' + script, ...args], {
    encoding: 'utf8',
    timeout: 5_000,
  })
}

it('exports only named and operational POIs within the selected bounds', () => {
  const input = join(directory, 'osm.json')
  const output = join(directory, 'poi.sql')
  const cafe = { type: 'node', lat: 12.97, lon: 77.61 }
  writeFileSync(input, JSON.stringify({ elements: [
    { ...cafe, id: 1, tags: { amenity: 'cafe', name: "Kaveri's Caf\u00e9" } },
    { ...cafe, id: 2, tags: { amenity: 'pharmacy', name: 'Proposed pharmacy' } },
    { ...cafe, id: 3, tags: { railway: 'station', name: 'Station (u/c)' } },
    { ...cafe, id: 4, tags: { amenity: 'cafe', name: '  ' } },
    { ...cafe, id: 5, tags: { amenity: 'pharmacy', name: 'New Pharmacy', construction: 'yes' } },
    { ...cafe, id: 6, lon: 73.95, lat: 18.55, tags: { amenity: 'cafe', name: 'Pune Caf\u00e9' } },
    { ...cafe, id: 7, type: 'way', center: { lat: 12.97, lon: 77.62 },
      lat: undefined, lon: undefined, tags: { shop: 'supermarket', 'name:en': ' ', name: 'Market Lane' } },
  ] }))

  const result = run('import-pois.ts', ['bengaluru', input, output])
  expect(result.status, result.stderr).toBe(0)
  const sql = readFileSync(output, 'utf8')
  expect(sql).toContain("select private.import_city_pois('bengaluru',")
  expect(sql).toContain("Kaveri''s Caf\u00e9")
  expect(sql).toContain('Market Lane')
  expect(sql.match(/"id":\d+/g)).toEqual(['"id":1', '"id":7'])

  const defaultOutput = join(directory, 'pune.sql')
  const defaultResult = run('import-pois.ts', [input, defaultOutput])
  expect(defaultResult.status, defaultResult.stderr).toBe(0)
  expect(readFileSync(defaultOutput, 'utf8')).toContain("select private.import_city_pois('pune',")
  expect(readFileSync(defaultOutput, 'utf8').match(/"id":\d+/g)).toEqual(['"id":6'])
})

it.each(['complete', 'remark', 'http error'])('writes Overpass output only after every slice succeeds (%s)', mode => {
  const output = join(directory, 'overpass.json')
  const prelude = `
    let call = 0;
    globalThis.fetch = async (url, { body }) => {
      const query = body.get('data');
      const quadrants = [
        '(12.750000,77.400000,12.975000,77.625000)',
        '(12.750000,77.625000,12.975000,77.850000)',
        '(12.975000,77.400000,13.200000,77.625000)',
        '(12.975000,77.625000,13.200000,77.850000)',
      ];
      const categories = ['marketplace', 'pharmacy', 'nightclub', 'cafe', 'fitness_centre', 'subway_entrance'];
      if (!query.includes(quadrants[call % 4]) || !query.includes(categories[Math.floor(call / 4)])) {
        throw new Error('Unexpected query: ' + query);
      }
      call++;
      if (call === 5 && ${JSON.stringify(mode)} === 'remark') return Response.json({ remark: 'runtime error', elements: [] });
      if (call === 5 && ${JSON.stringify(mode)} === 'http error') return new Response('', { status: 429 });
      return Response.json({ elements: [{ type: 'node', id: call }] });
    }
  `
  const result = run('import-pois.ts', ['--fetch', '--city', 'bengaluru', output], prelude)
  if (mode === 'complete') {
    expect(result.status, result.stderr).toBe(0)
    const extract = JSON.parse(readFileSync(output, 'utf8'))
    expect(extract.city).toBe('bengaluru')
    expect(extract.elements.map((element: { id: number }) => element.id)).toEqual(
      Array.from({ length: 24 }, (_, index) => index + 1),
    )
  } else {
    expect(result.status).toBe(1)
    expect(result.stderr).toContain('Overpass bengaluru pharmacy SW failed')
    expect(existsSync(output)).toBe(false)
  }
})

it('publishes the requested commute city and rejects a different manifest city', () => {
  const manifest = join(directory, 'manifest.json')
  const fixtures = join(directory, 'responses.json')
  const output = join(directory, 'publish.sql')
  writeFileSync(manifest, JSON.stringify({ rows: [{ manifest: {
    city: 'bengaluru',
    localities: [{ id: '00000000-0000-4000-8000-000000000001', point: [77.61, 12.97] }],
    hubs: [{ id: '00000000-0000-4000-8000-000000000002', point: [77.62, 12.98] }],
  } }] }))
  const matrix = { sources_to_targets: [[{ source_index: 0, target_index: 0, time: 600, distance: 1000 }]] }
  writeFileSync(fixtures, JSON.stringify({ drive: matrix, motorcycle: matrix }))

  const wrong = run('refresh-commutes.ts', [manifest, output, fixtures])
  expect(wrong.status).toBe(1)
  expect(wrong.stderr).toContain('Manifest city does not match')
  expect(existsSync(output)).toBe(false)

  const result = run('refresh-commutes.ts', ['--city', 'bengaluru', manifest, output, fixtures])
  expect(result.status, result.stderr).toBe(0)
  const sql = readFileSync(output, 'utf8')
  expect(sql).toContain("select private.publish_city_commutes('bengaluru',")
  expect(sql.match(/"mode":"\w+"/g)).toEqual(['"mode":"car"', '"mode":"motorbike"'])
})
