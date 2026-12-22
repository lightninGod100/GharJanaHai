import type { Point } from './commute/data'
import type { Extent } from './discover/catalog'
import { puneLocalities } from './puneLocalities'

type CityConfig = {
  slug: 'pune' | 'bengaluru'
  name: string
  extent: Extent
  center: Point
  zoom: number
  localities: readonly string[]
  hubGroups: readonly { label: string; match?: RegExp }[]
}

export const cities = {
  pune: {
    slug: 'pune', name: 'Pune', extent: [73.45, 18.15, 74.44, 19.14],
    center: [73.84, 18.545], zoom: 11.4, localities: puneLocalities,
    hubGroups: [{ label: 'West Pune', match: /hinjewadi|baner/ }, { label: 'East / Central Pune' }],
  },
  bengaluru: {
    slug: 'bengaluru', name: 'Bengaluru', extent: [77.40, 12.75, 77.85, 13.20],
    center: [77.62, 12.97], zoom: 10.8,
    localities: ['Whitefield', 'Marathahalli', 'Bellandur', 'Sarjapur Road', 'HSR Layout', 'Koramangala',
      'Indiranagar', 'Electronic City', 'BTM Layout', 'JP Nagar', 'Hebbal', 'Yelahanka', 'Jayanagar',
      'Brookefield', 'Mahadevapura', 'Varthur', 'Panathur', 'KR Puram', 'Kundalahalli', 'Thanisandra'],
    hubGroups: [
      { label: 'East Bengaluru', match: /whitefield|bellandur|kadubeesanahalli|prestige|bagmane|golflinks/ },
      { label: 'North Bengaluru', match: /manyata|airport|hebbal/ },
      { label: 'Other IT hubs' },
    ],
  },
} satisfies Record<string, CityConfig>

export type CitySlug = keyof typeof cities
export type { CityConfig }

export function resolveCity(value: string | null): CityConfig {
  const slug = value?.trim().toLowerCase()
  return slug === 'bengaluru' || slug === 'bangalore' ? cities.bengaluru : cities.pune
}

export function cityAtPoint([lng, lat]: Point): CityConfig {
  const [west, south, east, north] = cities.bengaluru.extent
  return lng >= west && lng <= east && lat >= south && lat <= north ? cities.bengaluru : cities.pune
}
