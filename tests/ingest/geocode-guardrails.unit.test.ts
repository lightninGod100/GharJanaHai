import { describe, expect, test, vi } from 'vitest'
import { resolveIngestLocality, resolvePin, resolvePlaceFallback } from '../../supabase/functions/_shared/ingest/geocode.ts'

const magadiRoad = { id: 'magadi-road', name: 'Magadi Road', aliases: [], lng: 77.55535, lat: 12.97563 }

describe('ingest geocoding guardrails', () => {
  test.each([
    'East', ' WEST ', 'north', 'south', 'Central', 'North-East', 'southwest',
    'Ring Road', 'Outer Ring Road', 'Inner Ring Road', 'ORR', 'Hosur Road',
    'NICE Road', 'Airport Road', 'NH 44', 'NH44', 'Nandi Hills',
  ])('rejects %s before looking up or caching a provider result', async (place) => {
    const rpc = vi.fn()
    const fetcher = vi.fn()
    await expect(resolvePlaceFallback(place, place, '', [magadiRoad], 'bengaluru', rpc, 'key', fetcher))
      .resolves.toBeNull()
    await expect(resolvePin(magadiRoad, place, rpc, 'key', fetcher, 'fixture', undefined, 'bengaluru'))
      .resolves.toMatchObject({ precision: 'approx_area', society_id: null })
    expect(rpc).not.toHaveBeenCalled()
    expect(fetcher).not.toHaveBeenCalled()
  })

  test('matches a catalogued road normally', () => {
    expect(resolveIngestLocality('Magadi Road', '', [magadiRoad], 'bengaluru')).toBe(magadiRoad)
  })

  test('falls back to an area pin when the society limit is reached and still geocodes a locality', async () => {
    const rpc = vi.fn(async (name: string, params?: object) => {
      if (name === 'ingest_reserve_budget') return !('p_society_pin' in (params ?? {}))
      if (name === 'ingest_resolve_place_fallback') return { status: 'lookup' }
      if (name === 'ingest_cache_locality_resolution') {
        return { status: 'hit', locality_id: magadiRoad.id, lng: magadiRoad.lng, lat: magadiRoad.lat }
      }
      return { hit: false }
    })
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(Response.json({
      features: [{ properties: { lon: magadiRoad.lng, lat: magadiRoad.lat, rank: { confidence: 0.9 } } }],
    }))

    await expect(resolvePin(magadiRoad, 'Fixture Residency', rpc, 'key', fetcher, 'fixture', undefined, 'bengaluru'))
      .resolves.toMatchObject({ precision: 'approx_area', society_id: null })
    expect(fetcher).not.toHaveBeenCalled()
    expect(rpc).toHaveBeenCalledWith('ingest_reserve_budget', {
      p_scope: 'ingest_geocode', p_count: 1, p_society_pin: true,
    })
    await expect(resolvePlaceFallback('Fixture Locality', null, '', [magadiRoad], 'bengaluru', rpc, 'key', fetcher))
      .resolves.toMatchObject({ locality: magadiRoad })
    expect(rpc).toHaveBeenCalledWith('ingest_reserve_budget', { p_scope: 'ingest_geocode', p_count: 1 })
    expect(fetcher).toHaveBeenCalledTimes(1)
  })
})
