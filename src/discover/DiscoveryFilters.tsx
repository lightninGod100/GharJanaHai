import type { Category, Filters } from './catalog'

const categories: { label: string; value: Category | null }[] = [
  { label: 'All', value: null },
  { label: 'Flatmates / Rooms', value: 'room' },
  { label: 'Full Flats', value: 'flat' },
  { label: 'PGs', value: 'pg' },
]

type CheckFilter = 'veg_only' | 'no_smoking' | 'no_alcohol' | 'attached_washroom'
const checkFilters: [CheckFilter, string][] = [
  ['veg_only', 'Vegetarian only'], ['no_smoking', 'No smoking'], ['no_alcohol', 'No alcohol'],
  ['attached_washroom', 'Attached washroom'],
]

type Props = {
  category: Category | null
  filters: Filters
  onCategory: (category: Category | null) => void
  onChange: (filters: Filters) => void
  onClear: () => void
}

export function DiscoveryFilters({ category, filters, onCategory, onChange, onClear }: Props) {
  function set<Key extends keyof Filters>(key: Key, value: Filters[Key]) {
    const next = { ...filters }
    if (value === undefined || (value === false && key !== 'show_brokers')) delete next[key]
    else next[key] = value
    onChange(next)
  }

  const hasStrictFilters = filters.gender || filters.furnishing || filters.veg_only || filters.no_smoking ||
    filters.no_alcohol || filters.attached_washroom || filters.vibe

  return (
    <section className="filter-panel" aria-label="Listing filters">
      <div className="filter-top">
        <div className="categories" role="group" aria-label="Listing type">
          {categories.map(({ label, value }) => (
            <button key={label} type="button" aria-pressed={category === value} onClick={() => onCategory(value)}>{label}</button>
          ))}
        </div>
        <button className="text-control" type="button" onClick={onClear}>Clear filters</button>
      </div>
      <div className="filter-fields">
        <label>Min rent (₹)<input type="number" min="0" max="999999999" step="1" value={filters.min_rent ?? ''}
          onChange={(event) => set('min_rent', event.target.value ? Number(event.target.value) : undefined)} /></label>
        <label>Max rent (₹)<input type="number" min="0" max="999999999" step="1" value={filters.max_rent ?? ''}
          onChange={(event) => set('max_rent', event.target.value ? Number(event.target.value) : undefined)} /></label>
        {category !== 'pg' && <label>BHK<select value={filters.bhk ?? ''}
          onChange={(event) => set('bhk', event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">Any</option><option value="0">Studio</option><option value="1">1 BHK</option>
          <option value="2">2 BHK</option><option value="3">3 BHK</option><option value="4">4 BHK</option>
        </select></label>}
        {(category === 'pg' || category === null) && <label>PG sharing<select value={filters.pg_sharing ?? ''}
          onChange={(event) => set('pg_sharing', event.target.value ? Number(event.target.value) : undefined)}>
          <option value="">Any</option><option value="1">Private</option><option value="2">2 sharing</option>
          <option value="3">3 sharing</option><option value="4">4 sharing</option>
        </select></label>}
        <label>Gender preference<select value={filters.gender ?? ''}
          onChange={(event) => set('gender', (event.target.value || undefined) as Filters['gender'])}>
          <option value="">No filter</option><option value="male">Men</option><option value="female">Women</option>
          <option value="any">Welcomes everyone</option>
        </select></label>
        <label>Furnishing<select value={filters.furnishing ?? ''}
          onChange={(event) => set('furnishing', (event.target.value || undefined) as Filters['furnishing'])}>
          <option value="">Any</option><option value="unfurnished">Unfurnished</option>
          <option value="semi_furnished">Semi-furnished</option><option value="furnished">Furnished</option>
        </select></label>
        <label>Move in by<input type="date" value={filters.move_in_by ?? ''}
          onChange={(event) => set('move_in_by', event.target.value || undefined)} /></label>
        <label>Vibe<select value={filters.vibe ?? ''}
          onChange={(event) => set('vibe', (event.target.value || undefined) as Filters['vibe'])}>
          <option value="">Any</option><option value="peaceful">Peaceful</option>
          <option value="balanced">Balanced</option><option value="social">Social</option>
        </select></label>
      </div>
      <div className="check-filters">
        <label><input type="checkbox" checked={filters.show_brokers === false}
          onChange={(event) => set('show_brokers', event.target.checked ? false : undefined)} />No brokerage only</label>
        {checkFilters.map(([name, label]) => (
          <label key={name}><input type="checkbox" checked={filters[name] ?? false}
            onChange={(event) => set(name, event.target.checked)} />{label}</label>
        ))}
      </div>
      {hasStrictFilters && <p className="strict-filter-hint">Strict filters only show listings with confirmed details.</p>}
    </section>
  )
}
