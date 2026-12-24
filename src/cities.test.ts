import { describe, expect, it } from 'vitest'
import { cities, cityAtPoint, resolveCity } from './cities'
import type { Point } from './commute/data'

describe('public city routing', () => {
  it.each(Object.values(cities))('resolves $name by slug and display name', city => {
    expect(resolveCity(city.slug)).toBe(city)
    expect(resolveCity(' ' + city.name.toUpperCase() + ' ')).toBe(city)
  })

  it.each([
    ['pune', 'pune'],
    ['bangalore', 'bengaluru'],
    ['hyd', 'hyderabad'],
    ['bombay', 'mumbai'],
    ['madras', 'chennai'],
    ['delhi-ncr', 'delhi_ncr'],
    ['delhi_ncr', 'delhi_ncr'],
    ['delhi', 'delhi_ncr'],
    ['ncr', 'delhi_ncr'],
    ['gurgaon', 'delhi_ncr'],
    ['gurugram', 'delhi_ncr'],
    ['noida', 'delhi_ncr'],
  ])('resolves %s to %s', (alias, slug) => {
    expect(resolveCity(alias).slug).toBe(slug)
  })

  it('includes all six public catalog cities', () => {
    expect(Object.keys(cities)).toEqual(['pune', 'bengaluru', 'hyderabad', 'mumbai', 'chennai', 'delhi_ncr'])
  })

  it('falls back to Pune for absent and unsupported cities', () => {
    expect(resolveCity(null)).toBe(cities.pune)
    expect(resolveCity('unknown')).toBe(cities.pune)
  })

  const locations: [Point, string][] = [
    [[73.84, 18.545], 'pune'],
    [[77.62, 12.97], 'bengaluru'],
    [[78.38345, 17.45081], 'hyderabad'],
    [[72.90735, 19.11872], 'mumbai'],
    [[80.25778, 13.00645], 'chennai'],
    [[77.07888, 28.48016], 'delhi_ncr'],
    [[77.32289, 28.57054], 'delhi_ncr'],
    [[0, 0], 'pune'],
  ]
  it.each(locations)('maps %j to %s', (point, slug) => {
    expect(cityAtPoint(point).slug).toBe(slug)
  })

  it.each(Object.values(cities))('includes the $name extent boundaries', city => {
    const [west, south, east, north] = city.extent
    expect(cityAtPoint([west, south])).toBe(city)
    expect(cityAtPoint([east, north])).toBe(city)
  })
})
