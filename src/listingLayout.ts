export function formatBhk(bhk: number) {
  return bhk === 0 ? '1 RK / Studio' : bhk + ' BHK'
}

export function formatListingTitle(title: string) {
  return title.replace(/(?<!\d\.)\b0\s*bhk\b/gi, '1 RK')
}
