export const cityBounds = {
  pune: [73.59, 18.35, 74.16, 18.76],
  bengaluru: [77.40, 12.75, 77.85, 13.20],
} as const

function isCity(value: string | undefined): value is keyof typeof cityBounds {
  return value === 'pune' || value === 'bengaluru'
}

export function cityArgument(option: string | undefined, positionals: string[]) {
  const first = positionals[0]
  const last = positionals.at(-1)
  const positionalCity = isCity(first) ? positionals.shift() : isCity(last) ? positionals.pop() : undefined
  if (option !== undefined && !isCity(option)) throw new Error('Use --city pune or --city bengaluru.')
  if (option && positionalCity) throw new Error('Specify the city once.')
  return option ?? (isCity(positionalCity) ? positionalCity : 'pune')
}
