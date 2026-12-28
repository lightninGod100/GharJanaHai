export function displayName(metadata?: Record<string, unknown>) {
  for (const value of [metadata?.full_name, metadata?.name, metadata?.display_name]) {
    if (typeof value === 'string' && value.trim()) return value.trim()
  }
  return ''
}
