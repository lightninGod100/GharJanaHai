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

export function magicBricksListingCity(value: string) {
  const path = magicBricksDetailUrl(value)?.pathname
  const city = path?.match(/-in-(pune|bangalore|bengaluru|hyderabad)(?=&|%26|\/?$)/i)?.[1]?.toLowerCase()
  if (city === 'bangalore' || city === 'bengaluru') return 'bengaluru'
  if (city === 'pune' || city === 'hyderabad') return city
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
