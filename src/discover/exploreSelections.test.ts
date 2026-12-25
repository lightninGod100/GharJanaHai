import { describe, expect, it } from 'vitest'
import {
  categoryFilters, locationLabel, readCategories, readFurnishing, readLocations, resolveLocationTerms,
  toggleCategory, toggleSelection,
} from './exploreSelections'

describe('Explore category selections', () => {
  it('reads legacy singles, canonicalizes pairs, and treats all three as All', () => {
    expect(readCategories('room')).toEqual(['room'])
    expect(readCategories('flat, room,flat,invalid')).toEqual(['room', 'flat'])
    expect(readCategories('pg,room,flat')).toEqual([])
  })

  it('guards the last segment but allows explicit removal to reset to All', () => {
    const rooms = toggleCategory([], 'room')
    expect(toggleCategory(rooms, 'room')).toBe(rooms)
    expect(toggleCategory(['room', 'pg'], 'room')).toEqual(['pg'])
    expect(categoryFilters(toggleSelection(rooms, 'room'))).toEqual({ category: null })
    expect(toggleCategory(['room', 'pg'], 'flat')).toEqual([])
  })

  it('clears BHK only for PGs and PG sharing only when PGs are excluded', () => {
    expect(categoryFilters(['pg'])).toEqual({ category: 'pg', bhk: null })
    expect(categoryFilters(['room', 'flat'])).toEqual({ category: 'room,flat', pg_sharing: null })
    expect(categoryFilters(['flat', 'pg'])).toEqual({ category: 'flat,pg' })
  })
})

describe('Explore location selections', () => {
  it('trims and deduplicates terms while preserving their order', () => {
    const locations = readLocations(' Baner, Wakad ,baner,,Hinjawadi,Hinjewadi ')
    expect(locations).toEqual(['Baner', 'Wakad', 'Hinjawadi'])
    expect(locationLabel(locations)).toBe('Baner +2')
    expect(locationLabel(['Wakad'])).toBe('Wakad')
    expect(locationLabel([])).toBe('Location')
  })

  it('normalizes localities for the RPC and leaves the other selection when a term is removed', () => {
    const locations = readLocations('Baner,Wakad')
    expect(resolveLocationTerms(locations)).toEqual(['baner', 'wakad'])
    expect(toggleSelection(locations, 'Baner')).toEqual(['Wakad'])
  })

  it('merges a free-text Home location, removes aliases and blanks, and respects the RPC limits', () => {
    expect(resolveLocationTerms(['Hinjawadi Ph. 2', 'Vadgaon', '---'], 'NIBM Road'))
      .toEqual(['hinjewadi phase 2', 'wadgaon', 'nibm'])
    expect(resolveLocationTerms(['Hinjawadi Ph 2'], 'Hinjewadi Phase 2')).toEqual(['hinjewadi phase 2'])
    expect(resolveLocationTerms([], '--')).toEqual([])
    expect(resolveLocationTerms(['a'.repeat(121), 'b'.repeat(120)])).toEqual(['b'.repeat(120)])
    const labels = Array.from({ length: 21 }, (_, index) => 'Locality ' + index)
    expect(resolveLocationTerms(labels)).toHaveLength(20)
    const withHomeLocation = resolveLocationTerms(readLocations(labels.join(','), 19), 'Wakad')
    expect(withHomeLocation).toHaveLength(20)
    expect(withHomeLocation.at(-1)).toBe('wakad')
  })
})

describe('Explore furnishing selections', () => {
  it('reads known and unstated options and allows each to be toggled independently', () => {
    expect(readFurnishing('furnished')).toEqual(['furnished'])
    const values = readFurnishing('furnished,semi_furnished,unknown,invalid,unknown')
    expect(values).toEqual(['furnished', 'semi_furnished', 'unknown'])
    expect(toggleSelection(values, 'unknown')).toEqual(['furnished', 'semi_furnished'])
    expect(toggleSelection(readFurnishing('unknown'), 'unknown')).toEqual([])
  })
})
