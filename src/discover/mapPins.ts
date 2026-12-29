import type { Extent, Pin } from './catalog'

type ScreenPoint = { x: number; y: number }
type Box = { left: number; top: number; right: number; bottom: number }
type Viewport = {
  bounds: Extent
  zoom: number
  project: (point: Pin['point']) => ScreenPoint
  localities?: ReadonlyMap<string, string>
  hoveredId?: string | null
  selectedId?: string
}

export function partitionMapPins(cards: readonly Pin[], viewport: Viewport) {
  const { bounds: [west, south, east, north], zoom, project, localities, hoveredId, selectedId } = viewport
  const city = zoom < 12.5
  const street = zoom >= 14
  const viewportCap = city ? 40 : street ? 100 : 60
  const areaCap = city ? 4 : 8
  const cellSize = city ? 0.025 : 0.0125
  const lngBuffer = (east - west) * 0.08
  const latBuffer = (north - south) * 0.08
  const inside = ([lng, lat]: Pin['point']) =>
    lng >= west - lngBuffer && lng <= east + lngBuffer &&
    lat >= south - latBuffer && lat <= north + latBuffer
  const areaFor = (pin: Pin) => {
    const locality = localities?.get(pin.id)
    const [lng, lat] = pin.point
    return locality ? `locality:${locality}` : `cell:${Math.floor(lng / cellSize)},${Math.floor(lat / cellSize)}`
  }

  // The DOM marker anchors at the bottom of the pill. Active pills scale up.
  const boxFor = (pin: Pin, active: boolean): Box => {
    const { x, y } = project(pin.point)
    const halfWidth = active ? 38 : 33
    return { left: x - halfWidth, top: y - (active ? 34 : 27), right: x + halfWidth, bottom: y + 3 }
  }

  const promoted = new Set<Pin>()
  const boxes: Box[] = []
  const areaCounts = new Map<string, number>()
  let visibleCount = 0
  const promote = (pin: Pin, box: Box, visible: boolean, area?: string) => {
    promoted.add(pin)
    boxes.push(box)
    if (visible) visibleCount++
    if (area) areaCounts.set(area, (areaCounts.get(area) ?? 0) + 1)
  }

  for (const pin of cards) {
    if (pin.id !== hoveredId && pin.id !== selectedId) continue
    const visible = inside(pin.point)
    promote(pin, boxFor(pin, true), visible, visible && !street ? areaFor(pin) : undefined)
  }

  // Stable priority within each group follows the catalog order.
  const ordered = [...cards.filter(pin => pin.rent_inr !== null), ...cards.filter(pin => pin.rent_inr === null)]
  for (const pin of ordered) {
    if (visibleCount >= viewportCap) break
    if (promoted.has(pin) || !inside(pin.point)) continue
    const area = street ? undefined : areaFor(pin)
    if (area && (areaCounts.get(area) ?? 0) >= areaCap) continue
    const box = boxFor(pin, false)
    if (boxes.some(other => box.left < other.right && box.right > other.left &&
      box.top < other.bottom && box.bottom > other.top)) continue
    promote(pin, box, true, area)
  }

  return { pills: [...promoted], dots: cards.filter(pin => !promoted.has(pin)) }
}
