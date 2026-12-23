import { cityOptions, normalizeIngestCity } from '../supabase/functions/_shared/geo-cities.ts'

export function cityArgument(option: string | undefined, positionals: string[]) {
  const explicitCity = normalizeIngestCity(option)
  if (option !== undefined && !explicitCity) throw new Error('Use --city ' + cityOptions + '.')
  let positionalCity = normalizeIngestCity(positionals[0])
  if (positionalCity) {
    positionals.shift()
  } else {
    positionalCity = normalizeIngestCity(positionals.at(-1))
    if (positionalCity) positionals.pop()
  }
  if (explicitCity && positionalCity) throw new Error('Specify the city once.')
  return explicitCity ?? positionalCity ?? 'pune'
}
