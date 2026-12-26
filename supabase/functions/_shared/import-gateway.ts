export type ExtractionSettings = {
  openAIKey?: string
  openAIModel?: string
  openCodeKey?: string
  openCodeBaseUrl?: string
  openCodeModel?: string
}

export function readExtractionSettings(env: (name: string) => string | undefined): ExtractionSettings {
  return {
    openAIKey: env('OPENAI_API_KEY'),
    openAIModel: env('OPENAI_MODEL'),
    openCodeKey: env('OPENCODE_API_KEY'),
    openCodeBaseUrl: env('OPENCODE_BASE_URL'),
    openCodeModel: env('OPENCODE_MODEL'),
  }
}

export type ImportSettings = ExtractionSettings & {
  url: string
  publishableKey: string
  serviceKey: string
  providerFetch?: typeof fetch
  backendFetch?: typeof fetch
}

export type ObjectRef = { bucket: 'hunt-source-private'; key: string; mime: 'image/jpeg' | 'image/webp' }

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

export const uuid = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'
export const uuidPattern = new RegExp(`^${uuid}$`, 'i')
export const keyPattern = new RegExp(`^${uuid}/${uuid}/${uuid}\\.(?:jpg|webp)$`, 'i')

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: cors })
}

export async function payload(request: Request): Promise<Record<string,unknown> | null> {
  try {
    const text = await request.text()
    if (text.length > 12000) return null
    const value: unknown = JSON.parse(text)
    return isRecord(value) ? value : null
  } catch {
    return null
  }
}

export function clients(config: ImportSettings) {
  const internalFetch = config.backendFetch ?? fetch
  function serviceHeaders() {
    return {
      apikey: config.serviceKey,
      ...(!config.serviceKey.startsWith('sb_secret_') && { Authorization: `Bearer ${config.serviceKey}` }),
    }
  }
  function userHeaders(jwt: string) {
    return { apikey: config.publishableKey, Authorization: `Bearer ${jwt}` }
  }
  return {
    async actor(jwt: string) {
      const response = await internalFetch(`${config.url}/auth/v1/user`, {
        headers: userHeaders(jwt), signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) return null
      const user: unknown = await response.json()
      return isRecord(user) && typeof user.id === 'string' && uuidPattern.test(user.id) ? user.id : null
    },
    async rpc(name: string,args: Record<string,unknown>,jwt?: string): Promise<unknown> {
      const response = await internalFetch(`${config.url}/rest/v1/rpc/${name}`, {
        method: 'POST', headers: { 'Content-Type':'application/json', ...(jwt ? userHeaders(jwt) : serviceHeaders()) },
        body: JSON.stringify(args), signal: AbortSignal.timeout(8_000),
      })
      if (!response.ok) throw new Error('Backend service unavailable.')
      return response.json()
    },
    async authorize(key: string,jwt: string): Promise<ObjectRef | null> {
      const ref = await this.rpc('authorize_attachment',{p_key:key},jwt)
      if (!isRecord(ref) || ref.bucket !== 'hunt-source-private' || ref.key !== key ||
        (ref.mime !== 'image/jpeg' && ref.mime !== 'image/webp')) return null
      return {bucket:ref.bucket,key,mime:ref.mime}
    },
    object(ref: ObjectRef) {
      const path=ref.key.split('/').map(encodeURIComponent).join('/')
      return internalFetch(`${config.url}/storage/v1/object/authenticated/${ref.bucket}/${path}`, {
        headers:serviceHeaders(),signal:AbortSignal.timeout(8_000),
      })
    },
  }
}

export function bearer(request: Request) {
  const match=/^Bearer (\S{24,4096})$/i.exec(request.headers.get('Authorization') ?? '')
  return match?.[1] ?? null
}
