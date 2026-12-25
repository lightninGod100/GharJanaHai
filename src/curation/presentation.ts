import { formatCatalogDate, formatMoney } from '../discover/catalog'
import type { PublicPreview } from './data'

const labels: Record<string, string> = {
  rent_unconfirmed: 'Rent missing',
  low_detail_no_rent: 'Insufficient details',
  locality_reprocess: 'Locality matched, needs recheck',
  rent_on_request: 'Rent on request',
  source_link_missing: 'Link missing',
  date_estimated: 'Date estimated',
  date_unconfirmed: 'Date unknown',
  multi_listing: 'Multi-listing',
  broker: 'Broker',
  expired: 'Expired',
  removed_candidate: 'Unavailable',
}

export const categoryLabel = { room: 'Room', flat: 'Flat', pg: 'PG' }

export function flagLabel(flag: string) {
  return labels[flag] ?? flag.replaceAll('_', ' ').replace(/^./, first => first.toUpperCase())
}

export function httpsUrl(value?: string | null) {
  if (!value?.startsWith('https://')) return undefined
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && url.hostname && !url.username && !url.password) return url.href
  } catch {
    return undefined
  }
}

export function postedLabel(value?: string | null) {
  return value && Number.isFinite(Date.parse(value)) ? formatCatalogDate(value) : 'Date unknown'
}

const fetchedDay = new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })
const fetchedTime = new Intl.DateTimeFormat('en-IN', {
  timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true,
})

export function fetchedLabel(value?: string | null) {
  const timestamp = Date.parse(value ?? '')
  if (!Number.isFinite(timestamp)) return 'Fetch date unknown'
  const time = fetchedTime.format(timestamp).replace(/\s*([ap]m)$/i, (_, period: string) => ' ' + period.toUpperCase())
  return `${fetchedDay.format(timestamp)}, ${time}`
}

export function rentLabel(preview: PublicPreview) {
  const rent = preview.charges.find(charge => charge.type === 'rent')
  const amount = rent?.amount_inr ?? (rent?.state === 'zero' ? 0 : null)
  return amount === null ? null : formatMoney(amount) + (preview.rent_basis ? '/' + preview.rent_basis : '')
}
