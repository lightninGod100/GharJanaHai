import type { Category, Furnishing } from './catalog'

export const maxLocationSelections = 20
export const maxLocationTermLength = 120

export const categoryLabels = { room: 'Rooms', flat: 'Full Flats', pg: 'PGs' } as const

export const furnishingLabels = {
  furnished: 'Furnished',
  semi_furnished: 'Semi-furnished',
  unfurnished: 'Unfurnished',
  unknown: 'Not stated',
} as const

export function joinSelections(values: readonly string[]) {
  return values.join(',') || null
}

function readOptions<T extends string>(value: string | null, options: Record<T, string>): T[] {
  const tokens = value?.split(',').map(token => token.trim())
  return (Object.keys(options) as T[]).filter(option => tokens?.includes(option))
}

export function readCategories(value: string | null): Category[] {
  const categories = readOptions(value, categoryLabels)
  return categories.length === 3 ? [] : categories
}

export function readFurnishing(value: string | null): Furnishing[] {
  return readOptions(value, furnishingLabels)
}

export function toggleSelection<T>(selected: readonly T[], value: T): T[] {
  return selected.includes(value) ? selected.filter(option => option !== value) : [...selected, value]
}

export function toggleCategory(selected: Category[], value: Category): Category[] {
  if (selected.length === 1 && selected[0] === value) return selected
  return readCategories(joinSelections(toggleSelection(selected, value)))
}

export function categoryAvailability(categories: readonly Category[]) {
  return {
    bhk: !(categories.length === 1 && categories[0] === 'pg'),
    pg_sharing: !categories.length || categories.includes('pg'),
  }
}

export function categoryFilters(categories: readonly Category[]): Record<string, string | null> {
  const available = categoryAvailability(categories)
  return {
    category: joinSelections(categories),
    ...(!available.bhk && { bhk: null }),
    ...(!available.pg_sharing && { pg_sharing: null }),
  }
}

export function normalizeLocation(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()
    .replace(/\bph\b/g, 'phase')
    .replace(/\bvadgaon\b/g, 'wadgaon')
    .replace(/\bhinjawadi\b/g, 'hinjewadi')
    .replace(/\bnibm road\b/g, 'nibm')
}

export function readLocations(value: string | null, limit = maxLocationSelections): string[] {
  const labels = new Map<string, string>()
  for (const token of value?.split(',') ?? []) {
    const term = token.trim()
    const normalized = normalizeLocation(term)
    if (normalized && normalized.length <= maxLocationTermLength && !labels.has(normalized)) {
      labels.set(normalized, term)
      if (labels.size === limit) break
    }
  }
  return [...labels.values()]
}

export function resolveLocationTerms(locations: readonly string[], homeLocation = '') {
  const terms = [...locations, homeLocation].map(normalizeLocation)
    .filter(term => term && term.length <= maxLocationTermLength)
  return [...new Set(terms)].slice(0, maxLocationSelections)
}

export function locationLabel(locations: readonly string[], office = '') {
  const [first] = locations
  return locations.length > 1 ? first + ' +' + (locations.length - 1) : first || office || 'Location'
}
