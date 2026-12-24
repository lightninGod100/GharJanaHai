import type { Point } from './commute/data'
import type { Extent } from './discover/catalog'
import { puneLocalities } from './puneLocalities'

export type CitySlug = 'pune' | 'bengaluru' | 'hyderabad' | 'mumbai' | 'chennai' | 'delhi_ncr'

export type CityConfig = {
  slug: CitySlug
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
  mumbai: {
    slug: 'mumbai', name: 'Mumbai', extent: [72.75, 18.88, 73.25, 19.35],
    center: [72.90, 19.10], zoom: 10.8,
    localities: ['Andheri West', 'Andheri East', 'Bandra West', 'Bandra East', 'Powai',
      'Goregaon West', 'Goregaon East', 'Malad West', 'Malad East', 'Kandivali West',
      'Kandivali East', 'Borivali West', 'Borivali East', 'Santacruz West', 'Santacruz East',
      'Khar West', 'Juhu', 'Versova', 'Lokhandwala', 'Vile Parle West'],
    hubGroups: [
      { label: 'Western suburbs', match: /^mum-(?:bkc|andheri-seepz|mindspace-malad)$/ },
      { label: 'South Mumbai', match: /^mum-(?:lower-parel-worli|nariman-point)$/ },
      { label: 'Eastern suburbs', match: /^mum-(?:powai|vikhroli-kanjurmarg)$/ },
      { label: 'Thane & Navi Mumbai', match: /^mum-(?:airoli-mindspace|vashi-turbhe|wagle-estate)$/ },
    ],
  },
  chennai: {
    slug: 'chennai', name: 'Chennai', extent: [80.02, 12.78, 80.35, 13.25],
    center: [80.19, 13.01], zoom: 10.8,
    localities: ['Adyar', 'Besant Nagar', 'Thiruvanmiyur', 'Velachery', 'Guindy',
      'T Nagar', 'Mylapore', 'Alwarpet', 'Nungambakkam', 'Kodambakkam',
      'Vadapalani', 'Anna Nagar', 'Kilpauk', 'Egmore', 'Royapettah',
      'Triplicane', 'Gopalapuram', 'Teynampet', 'Saidapet', 'Ashok Nagar Chennai'],
    hubGroups: [
      { label: 'OMR & south Chennai', match: /^chn-(?:tidel-park|elcot-omr|siruseri-sipcot|kandanchavadi|velachery|tambaram-mepz)$/ },
      { label: 'Guindy & west Chennai', match: /^chn-(?:guindy-olympia|porur-dlf|ambattur-it-park)$/ },
      { label: 'Central Chennai', match: /^chn-(?:nungambakkam-cbd)$/ },
    ],
  },
  delhi_ncr: {
    slug: 'delhi_ncr', name: 'Delhi NCR', extent: [76.85, 28.35, 77.60, 28.88],
    center: [77.225, 28.615], zoom: 10.2,
    localities: ['Hauz Khas', 'Saket', 'Malviya Nagar', 'Greater Kailash', 'Green Park',
      'Safdarjung Enclave', 'Lajpat Nagar', 'Defence Colony Delhi', 'South Extension', 'Kalkaji',
      'CR Park', 'Nehru Place', 'Vasant Kunj', 'Munirka', 'RK Puram',
      'Chanakyapuri', 'Connaught Place', 'Karol Bagh', 'Patel Nagar Delhi', 'Rajouri Garden'],
    hubGroups: [
      { label: 'Gurugram', match: /^ncr-(?:cyber-city|golf-course-road|udyog-vihar|sohna-road)$/ },
      { label: 'Noida', match: /^ncr-(?:noida-sector-62|noida-film-city|noida-expressway)$/ },
      { label: 'Delhi', match: /^ncr-(?:connaught-place|nehru-place-okhla|aerocity-dwarka)$/ },
    ],
  },
} satisfies { [Slug in CitySlug]: CityConfig & { slug: Slug } }

export const cityConfigs = Object.values(cities)

const nonDefaultCities = cityConfigs.filter(city => city.slug !== 'pune')
const cityAliases: ReadonlyMap<string, CitySlug> = new Map([
  ['bangalore', 'bengaluru'], ['hyd', 'hyderabad'],
  ['bombay', 'mumbai'], ['navi_mumbai', 'mumbai'], ['thane', 'mumbai'],
  ['madras', 'chennai'],
  ['delhi', 'delhi_ncr'], ['new_delhi', 'delhi_ncr'], ['ncr', 'delhi_ncr'],
  ['gurgaon', 'delhi_ncr'], ['gurugram', 'delhi_ncr'], ['noida', 'delhi_ncr'],
  ['greater_noida', 'delhi_ncr'], ['faridabad', 'delhi_ncr'], ['ghaziabad', 'delhi_ncr'],
])

export function findCity(value: string | null): CityConfig | undefined {
  const slug = value?.trim().toLowerCase().replace(/[\s-]+/g, '_') ?? ''
  const canonical = cityAliases.get(slug) ?? slug
  return cityConfigs.find(city => city.slug === canonical)
}

export function resolveCity(value: string | null): CityConfig {
  return findCity(value) ?? cities.pune
}

export function cityAtPoint([lng, lat]: Point): CityConfig {
  return nonDefaultCities.find(({ extent: [west, south, east, north] }) =>
    lng >= west && lng <= east && lat >= south && lat <= north) ?? cities.pune
}
