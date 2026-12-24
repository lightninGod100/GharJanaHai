export const cities = {
  pune: { name: 'Pune', bounds: [73.59, 18.35, 74.16, 18.76] },
  bengaluru: { name: 'Bengaluru', bounds: [77.40, 12.75, 77.85, 13.20] },
  hyderabad: { name: 'Hyderabad', bounds: [78.15, 17.20, 78.73, 17.65] },
  mumbai: { name: 'Mumbai', bounds: [72.75, 18.88, 73.25, 19.35] },
  chennai: { name: 'Chennai', bounds: [80.02, 12.78, 80.35, 13.25] },
  delhi_ncr: { name: 'Delhi NCR', bounds: [76.85, 28.23, 77.60, 28.88] },
} as const

export type IngestCity = keyof typeof cities

export const cityOptions = Object.keys(cities).join('|')

export function isIngestCity(value: unknown): value is IngestCity {
  return typeof value === 'string' && Object.hasOwn(cities, value)
}

const cityAliases: ReadonlyMap<string, IngestCity> = new Map([
  ['bangalore', 'bengaluru'], ['hyd', 'hyderabad'],
  ['bombay', 'mumbai'], ['navi_mumbai', 'mumbai'], ['thane', 'mumbai'],
  ['madras', 'chennai'],
  ['delhi', 'delhi_ncr'], ['new_delhi', 'delhi_ncr'], ['ncr', 'delhi_ncr'],
  ['gurgaon', 'delhi_ncr'], ['gurugram', 'delhi_ncr'], ['noida', 'delhi_ncr'],
  ['greater_noida', 'delhi_ncr'], ['faridabad', 'delhi_ncr'], ['ghaziabad', 'delhi_ncr'],
])

const cityHandleSuffix = new RegExp('_(' + cityOptions + ')$')

export function ingestCityFromHandle(handle: string): IngestCity | undefined {
  const city = handle.match(cityHandleSuffix)?.[1]
  return isIngestCity(city) ? city : undefined
}

export function normalizeIngestCity(value: unknown): IngestCity | undefined {
  if (typeof value !== 'string') return
  const slug = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  if (isIngestCity(slug)) return slug
  return cityAliases.get(slug)
}
