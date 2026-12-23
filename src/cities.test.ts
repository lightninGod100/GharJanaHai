import { describe, expect, it } from 'vitest'
import { cities, cityAtPoint, resolveCity } from './cities'
import type { Point } from './commute/data'

describe('public city routing', () => {
  it('resolves Hyderabad by slug, display name and alias', () => {
    for (const value of ['hyderabad', ' Hyderabad ', 'hyd']) {
      expect(resolveCity(value)).toBe(cities.hyderabad)
    }
    expect(resolveCity('bangalore')).toBe(cities.bengaluru)
    expect(resolveCity(null)).toBe(cities.pune)
    expect(resolveCity('mumbai')).toBe(cities.pune)
  })

  it('identifies each city by its listing coordinates and includes the Hyderabad boundary', () => {
    const [west, south] = cities.hyderabad.extent
    expect(cityAtPoint([west, south])).toBe(cities.hyderabad)
    const locations: [Point, string][] = [
      [[73.84, 18.545], 'pune'],
      [[77.62, 12.97], 'bengaluru'],
      [[78.38345, 17.45081], 'hyderabad'],
      [[78.42993, 17.24029], 'hyderabad'],
      [[0, 0], 'pune'],
    ]
    for (const [point, slug] of locations) expect(cityAtPoint(point).slug).toBe(slug)
  })
})
