export const cities = {
  pune: { name: 'Pune', bounds: [73.59, 18.35, 74.16, 18.76] },
  bengaluru: { name: 'Bengaluru', bounds: [77.40, 12.75, 77.85, 13.20] },
  hyderabad: { name: 'Hyderabad', bounds: [78.15, 17.20, 78.73, 17.65] },
} as const

export type IngestCity = keyof typeof cities

export const cityOptions = Object.keys(cities).join('|')

export function isIngestCity(value: unknown): value is IngestCity {
  return typeof value === 'string' && Object.hasOwn(cities, value)
}
