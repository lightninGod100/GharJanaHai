import { expect, it } from 'vitest'
import { inferSeekerMode } from '../../supabase/functions/_shared/ingest/normalize.ts'

it.each([
  ['Looking to team up with someone to rent a flat', 'team_up'],
  ["Let's house-hunt together in Adyar", 'team_up'],
  ['Can we look for a flat together?', 'team_up'],
  ['Looking for someone to split a 2 BHK together', 'team_up'],
  ['Would like to rent a 3BHK together in Whitefield', 'team_up'],
  ['Looking for a private room in a preoccupied 3BHK', 'room_seeker'],
  ['My friend and I are looking for a room together', 'room_seeker'],
  ['Looking for a flatmate to split bills in my existing 2BHK', 'room_seeker'],
])('classifies %s as %s', (text, expected) => {
  expect(inferSeekerMode(text)).toBe(expected)
})