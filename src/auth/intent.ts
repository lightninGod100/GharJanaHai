import { catalogPath, type CatalogRef } from '../discover/catalog'

const key = 'gharjanahai:save-intent'
const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
const uuidPattern = new RegExp(`^${uuid}$`, 'i')
const huntPath = new RegExp(`^/(?:account|analytics|post-search|hunt(?:/(?:new|${uuid}))?|import(?:/${uuid})?|curator(?:/intake(?:/${uuid})?)?)$`, 'i')
const tenantPath = /^\/(?:post|requests)$/i
const pathnameOf = (path: string) => path.split(/[?#]/, 1)[0]?.replace(/\/+$/, '') ?? ''

export type Intent = { kind: 'save'; source: CatalogRef } | { kind: 'hunt'; path: string } |
  {kind:'contact'|'report'|'reveal';source:CatalogRef;intro?:string} | { kind: 'explore'; path: '/explore' } | {kind:'tenant';path:string}

export function protectedIntent(path: string): Intent {
  return tenantPath.test(pathnameOf(path)) ? { kind: 'tenant', path } : { kind: 'hunt', path }
}

export function readIntent(): Intent | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(key) ?? 'null')
    if (value?.kind === 'save' && (value.source?.kind === 'vacancy' || value.source?.kind === 'place') &&
      typeof value.source.id === 'string' && uuidPattern.test(value.source.id)) {
      return { kind: 'save', source: { kind: value.source.kind, id: value.source.id } }
    }
    if (value?.kind === 'hunt' && typeof value.path === 'string' && huntPath.test(pathnameOf(value.path))) {
      return { kind: 'hunt', path: value.path }
    }
    if (value?.kind === 'explore' && value.path === '/explore') return { kind: 'explore', path: '/explore' }
    if (value?.kind==='tenant' && typeof value.path === 'string' && tenantPath.test(pathnameOf(value.path)))
      return {kind:'tenant',path:value.path}
    if ((value?.kind==='contact'||value?.kind==='report'||value?.kind==='reveal') &&
      value.source?.kind==='vacancy' && typeof value.source.id==='string' &&
      uuidPattern.test(value.source.id)) return {kind:value.kind,source:{kind:'vacancy',id:value.source.id},
      ...(value.kind==='contact' && typeof value.intro==='string' && {intro:value.intro.slice(0,500)})}
  } catch {
    return null
  }
  return null
}

export function setIntent(intent: Intent) {
  sessionStorage.setItem(key, JSON.stringify(intent))
}

export function clearIntent() {
  sessionStorage.removeItem(key)
}

export function intentPath(intent: Intent | null) {
  return !intent ? '/' : 'source' in intent ? catalogPath(intent.source) : intent.path
}
