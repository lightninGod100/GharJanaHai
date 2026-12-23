export const r2PhotoPrefix = 'r2/'
const defaultR2PublicUrl = 'https://pub-996ff7810abf4a57a6893e89ca856681.r2.dev'

export function r2PhotoURL(key: string, publicUrl?: string) {
  if (!key.startsWith(r2PhotoPrefix)) return
  return (publicUrl || defaultR2PublicUrl).replace(/\/+$/, '') + '/' +
    key.slice(r2PhotoPrefix.length).replace(/^\/+/, '')
}
