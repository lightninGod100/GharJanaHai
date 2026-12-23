export type R2Config = {
  accountId: string
  bucket: string
  accessKeyId: string
  secretAccessKey: string
}

export function readR2Config(getEnv: (name: string) => string | undefined): R2Config | undefined {
  const accountId = getEnv('R2_ACCOUNT_ID')
  const accessKeyId = getEnv('R2_ACCESS_KEY_ID')
  const secretAccessKey = getEnv('R2_SECRET_ACCESS_KEY')
  if (!accountId || !accessKeyId || !secretAccessKey) return
  return { accountId, bucket: getEnv('R2_BUCKET') || 'gharjanahai-photos', accessKeyId, secretAccessKey }
}

const encoder = new TextEncoder()
const emptyPayloadHash = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
const algorithm = 'AWS4-HMAC-SHA256'

export async function sha256Hex(value: Uint8Array<ArrayBuffer>) {
  return hex(await crypto.subtle.digest('SHA-256', value))
}

function hex(value: ArrayBuffer) {
  return Array.from(new Uint8Array(value), byte => byte.toString(16).padStart(2, '0')).join('')
}

async function hmac(key: BufferSource, value: string) {
  const signingKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
  return crypto.subtle.sign('HMAC', signingKey, encoder.encode(value))
}

function encodePathSegment(segment: string) {
  return encodeURIComponent(segment).replace(/[!'()*]/g, char => '%' + char.charCodeAt(0).toString(16).toUpperCase())
}

export async function r2ObjectRequest(
  config: R2Config,
  fetcher: typeof fetch,
  objectKey: string,
  upload?: { bytes: Uint8Array<ArrayBuffer>; mime: string; hash: string },
) {
  const method = upload ? 'PUT' : 'DELETE'
  const host = config.accountId + '.r2.cloudflarestorage.com'
  const path = '/' + [config.bucket, ...objectKey.split('/')].map(encodePathSegment).join('/')
  const timestamp = new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')
  const date = timestamp.slice(0, 8)
  const payloadHash = upload?.hash ?? emptyPayloadHash
  const headers = new Headers({ 'x-amz-date': timestamp, 'x-amz-content-sha256': payloadHash })
  if (upload) {
    headers.set('Content-Type', upload.mime)
    headers.set('Cache-Control', 'public, max-age=2592000, immutable')
  }

  // Fetch supplies Host from the request URL. Include it in the signature.
  const signingHeaders = new Headers(headers)
  signingHeaders.set('host', host)
  const signedHeaders = Array.from(signingHeaders.keys()).join(';')
  const canonicalHeaders = Array.from(signingHeaders, ([name, value]) => name + ':' + value + '\n').join('')
  const canonicalRequest = [method, path, '', canonicalHeaders, signedHeaders, payloadHash].join('\n')
  const scopeParts = [date, 'auto', 's3', 'aws4_request']
  const scope = scopeParts.join('/')
  const stringToSign = [algorithm, timestamp, scope, await sha256Hex(encoder.encode(canonicalRequest))].join('\n')

  let signingKey: BufferSource = encoder.encode('AWS4' + config.secretAccessKey)
  for (const part of scopeParts) signingKey = await hmac(signingKey, part)
  const signature = hex(await hmac(signingKey, stringToSign))
  headers.set('Authorization', algorithm + ' Credential=' + config.accessKeyId + '/' + scope +
    ',SignedHeaders=' + signedHeaders + ',Signature=' + signature)

  return fetcher('https://' + host + path, {
    method, headers, body: upload?.bytes, redirect: 'error', signal: AbortSignal.timeout(8_000),
  })
}
