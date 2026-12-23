import { cityOptions, isIngestCity } from '../supabase/functions/_shared/geo-cities.ts'

export function cityArgument(option: string | undefined, positionals: string[]) {
  const first = positionals[0]
  const last = positionals.at(-1)
  const positionalCity = isIngestCity(first) ? positionals.shift() : isIngestCity(last) ? positionals.pop() : undefined
  if (option !== undefined && !isIngestCity(option)) throw new Error('Use --city ' + cityOptions + '.')
  if (option && positionalCity) throw new Error('Specify the city once.')
  return option ?? (isIngestCity(positionalCity) ? positionalCity : 'pune')
}
