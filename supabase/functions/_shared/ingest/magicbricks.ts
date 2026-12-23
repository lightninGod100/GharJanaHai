import { normalizeIngestCity } from '../geo-cities.ts'

function parseUrl(value: string) {
  try { return new URL(value) } catch { return null }
}

function magicBricksDetailUrl(value: string) {
  const url = parseUrl(value)
  if (!url) return null
  return url.protocol === 'https:' && !url.username && !url.password && !url.port &&
    /^(www\.)?magicbricks\.com$/.test(url.hostname) && /^\/propertyDetails\/[^/]+\/?$/i.test(url.pathname)
    ? url : null
}

export function isMagicBricksDetailUrl(value: string | null | undefined) {
  return Boolean(value && magicBricksDetailUrl(value))
}

const magicBricksMarkets: ReadonlyMap<string, string> = new Map([
  ['pune', 'Pune'], ['bangalore', 'Bangalore'], ['bengaluru', 'Bangalore'], ['hyderabad', 'Hyderabad'],
  ['mumbai', 'Mumbai'], ['navi-mumbai', 'Mumbai'], ['thane', 'Mumbai'], ['chennai', 'Chennai'],
  ['delhi', 'New-Delhi'], ['new-delhi', 'New-Delhi'], ['gurgaon', 'Gurgaon'], ['gurugram', 'Gurgaon'],
  ['noida', 'Noida'], ['greater-noida', 'Noida'], ['faridabad', 'Faridabad'], ['ghaziabad', 'Ghaziabad'],
])
const listingMarket = new RegExp('-in-(' + [...magicBricksMarkets.keys()].join('|') + ')(?=&|%26|/?$)', 'i')

export function magicBricksListingMarketSlug(value: string) {
  return magicBricksDetailUrl(value)?.pathname.match(listingMarket)?.[1]?.toLowerCase()
}

export function magicBricksListingCity(value: string) {
  return normalizeIngestCity(magicBricksListingMarketSlug(value))
}

export function magicBricksListingMarket(value: string) {
  return magicBricksMarkets.get(magicBricksListingMarketSlug(value) ?? '')
}

export function magicBricksSlugLocality(path: string) {
  const marketIndex = path.search(listingMarket)
  if (marketIndex === -1) return
  return path.slice(0, marketIndex).match(/FOR-Rent-(.+)$/i)?.[1]?.replace(/-/g, ' ')
}

export function magicBricksPropertyId(value: string) {
  const url = magicBricksDetailUrl(value)
  if (!url) return null
  const pathIds = [...url.pathname.matchAll(/(?:&id=|%26id%3d)([^&/]*?)(?=&|%26|\/?$)/gi)].map(match => match[1]!)
  const queryIds = [...url.searchParams].filter(([name]) => name.toLowerCase() === 'id').map(([, id]) => id)
  const ids = [...pathIds, ...queryIds]
  if (ids.length !== 1) return null
  const hex = ids[0]!
  if (!/^(?:[a-f0-9]{2}){8,14}$/i.test(hex)) return null
  const decoded = hex.match(/../g)!.map(pair => String.fromCharCode(Number.parseInt(pair, 16))).join('')
  return /^MB(\d{6,12})$/i.exec(decoded)?.[1] ?? null
}

export function isMagicBricksPropertyPhoto(value: string, propertyId: string) {
  const url = parseUrl(value)
  if (!url) return false
  const file = url.pathname.split('/').pop() ?? ''
  return url.origin === 'https://img.staticmb.com' && !url.username && !url.password &&
    url.pathname.startsWith('/mbphoto/property/') && file.startsWith(propertyId + '_') &&
    /\.(jpe?g|webp)$/i.test(file) && !/logo|icon|avatar|profile|floor.?plan|layout|sprite|watermark|map/i.test(file)
}
