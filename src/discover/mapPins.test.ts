import { describe, expect, it } from 'vitest'
import type { Pin } from './catalog'
import { partitionMapPins } from './mapPins'

function pin(index: number, point: Pin['point'] = [73.951 + index * 0.001, 18.551], rent: number | null = 12000): Pin {
  return { id: String(index), kind: 'vacancy', title: 'Home', category: 'room', point,
    precision: 'exact_society', rent_inr: rent, rent_basis: null }
}

const viewport = {
  bounds: [73.9, 18.5, 74, 18.6] as [number, number, number, number],
  zoom: 11,
  project: ([lng, lat]: Pin['point']) => ({ x: (lng - 73.9) * 80000, y: (18.6 - lat) * 80000 }),
}

describe('partitionMapPins', () => {
  const listings = Array.from({ length: 10 }, (_, i) => pin(i))

  it('limits each spatial cell at city zoom and reveals more pins at higher tiers', () => {
    for (const [zoom, count] of [[12.49, 4], [12.5, 8], [14, 10]] as const) {
      const { pills, dots } = partitionMapPins(listings, { ...viewport, zoom })
      expect(pills).toEqual(listings.slice(0, count))
      expect(dots).toEqual(listings.slice(count))
    }
  })

  it('groups listings by known locality across different cells', () => {
    const spread = Array.from({ length: 8 }, (_, i) => pin(i, [73.911 + i * 0.012, 18.551]))
    const localities = new Map(spread.slice(0, 7).map(p => [p.id, 'Baner']))
    const { pills, dots } = partitionMapPins(spread, { ...viewport, localities })
    expect(pills).toEqual([...spread.slice(0, 4), spread[7]])
    expect(dots).toEqual(spread.slice(4, 7))
  })

  it.each([[11, 40], [13, 60], [14, 100]])('enforces the viewport cap at zoom %s', (zoom, count) => {
    const spread = Array.from({ length: 120 }, (_, i) => pin(i, [73.901 + (i % 12) * 0.007, 18.501 + Math.floor(i / 12) * 0.009]))
    const localities = new Map(spread.map(p => [p.id, p.id]))
    expect(partitionMapPins(spread, { ...viewport, zoom, localities })).toEqual({
      pills: spread.slice(0, count), dots: spread.slice(count),
    })
  })

  it('keeps colliding pins as dots, preferring quoted rent and then input order', () => {
    const unpriced = pin(0, [73.95, 18.55], null)
    const quoted = pin(1, [73.9505, 18.55])
    const samePoint = pin(2, quoted.point)
    const below = pin(3, [73.9505, 18.5495])
    expect(partitionMapPins([unpriced, quoted, samePoint, below], viewport)).toEqual({
      pills: [quoted, below], dots: [unpriced, samePoint],
    })
    const zoomed = {
      ...viewport,
      zoom: 14,
      project: (point: Pin['point']) => {
        const { x, y } = viewport.project(point)
        return { x: x * 2, y: y * 2 }
      },
    }
    expect(partitionMapPins([unpriced, quoted, samePoint, below], zoomed)).toEqual({
      pills: [quoted, below, unpriced], dots: [samePoint],
    })
  })

  it('promotes hover and selection despite collisions, and reserves their space', () => {
    const first = pin(0)
    const hover = pin(10, first.point)
    const selected = pin(11, hover.point)
    const { pills, dots } = partitionMapPins([...listings, hover, selected], {
      ...viewport, hoveredId: hover.id, selectedId: selected.id,
    })
    expect(pills).toContain(hover)
    expect(pills).toContain(selected)
    expect(dots).toContainEqual(first)
    expect(pills.length).toBe(4)
  })

  it('buffers the viewport by 8% and keeps off-screen pins as dots unless active', () => {
    const insideBuffer = pin(0, [74.007, 18.55])
    const outside = pin(1, [74.009, 18.55])
    const far = pin(2, [74.1, 18.55])
    const input = [insideBuffer, outside, far]
    expect(partitionMapPins(input, viewport)).toEqual({ pills: [insideBuffer], dots: [outside, far] })
    expect(partitionMapPins(input, { ...viewport, hoveredId: far.id, selectedId: far.id })).toEqual({
      pills: [far, insideBuffer], dots: [outside],
    })
  })
})
