export const r2PhotoPrefix = 'r2/'
const defaultR2PublicUrl = 'https://photos.gharjanahai.com'

export function r2PhotoURL(key: string, publicUrl?: string) {
  if (!key.startsWith(r2PhotoPrefix)) return
  return (publicUrl || defaultR2PublicUrl).replace(/\/+$/, '') + '/' +
    key.slice(r2PhotoPrefix.length).replace(/^\/+/, '')
}
