import type { Point } from './commute/data'
import type { Extent } from './discover/catalog'
import { puneLocalities } from './puneLocalities'

type CityConfig = {
  slug: 'pune' | 'bengaluru' | 'hyderabad'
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
  hyderabad: {
    slug: 'hyderabad', name: 'Hyderabad', extent: [78.15, 17.20, 78.73, 17.65],
    center: [78.44, 17.42], zoom: 10.8,
    localities: ['HITEC City', 'Gachibowli', 'Kondapur', 'Madhapur', 'Jubilee Hills', 'Banjara Hills',
      'Kukatpally', 'Miyapur', 'Manikonda', 'Financial District', 'Kokapet', 'Narsingi',
      'Begumpet', 'Ameerpet', 'Secunderabad', 'Uppal', 'LB Nagar', 'Tolichowki', 'Attapur', 'Kompally'],
    hubGroups: [
      { label: 'West Hyderabad / IT Corridor', match: /hitec|gachibowli|financial-district|madhapur|kondapur/ },
      { label: 'Central Hyderabad', match: /jubilee|begumpet|secunderabad/ },
      { label: 'East & South Hyderabad' },
    ],
  },
} satisfies Record<CityConfig['slug'], CityConfig>

export type CitySlug = keyof typeof cities
export type { CityConfig }

const cityConfigs = Object.values(cities)
const nonDefaultCities = cityConfigs.filter(city => city.slug !== 'pune')
const cityAliases: Readonly<Record<string, CitySlug>> = { bangalore: 'bengaluru', hyd: 'hyderabad' }

export function resolveCity(value: string | null): CityConfig {
  const slug = value?.trim().toLowerCase() ?? ''
  return cityConfigs.find(city => city.slug === (cityAliases[slug] ?? slug)) ?? cities.pune
}

export function cityAtPoint([lng, lat]: Point): CityConfig {
  return nonDefaultCities.find(({ extent: [west, south, east, north] }) =>
    lng >= west && lng <= east && lat >= south && lat <= north) ?? cities.pune
}
