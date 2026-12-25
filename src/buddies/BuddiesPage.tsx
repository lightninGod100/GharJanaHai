import { useLayoutEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { cityConfigs, findCity } from '../cities'
import { Navbar } from '../components/Navbar'
import { BuddyProfileCard, HomeDialog, useBuddies, useBuddyDialog } from '../home/People'
import { seekerModeLabels, type SeekerMode } from './data'
import './buddies-page.css'

const intentFilters = [
  ['', 'All'],
  ['team_up', seekerModeLabels.team_up],
  ['room_seeker', seekerModeLabels.room_seeker],
] as const

export default function BuddiesPage() {
  useLayoutEffect(() => { window.scrollTo(0, 0) }, [])
  const [params, setParams] = useSearchParams()
  const city = findCity(params.get('city'))?.slug ?? 'all'
  const intent = params.get('mode')
  const mode: SeekerMode | undefined = intent === 'team_up' || intent === 'room_seeker' ? intent : undefined
  const areaInput = params.get('area') ?? ''
  const area = areaInput.trim().toLowerCase()
  const genderInput = params.get('gender')
  const gender = genderInput === 'female' || genderInput === 'male' ? genderInput : ''
  const budgetInput = params.get('max_budget') ?? ''
  const maxBudget = /^\d+$/.test(budgetInput) ? Number(budgetInput) : null
  const buddies = useBuddies(city, mode)
  const { dialog, setDialog, connect } = useBuddyDialog()

  const visible = (buddies.data ?? []).filter(buddy => {
    const budget = buddy.budget_max_inr ?? buddy.budget_min_inr
    return (!area || buddy.preferred_areas.some(name => name.toLowerCase().includes(area)))
      && (!gender || buddy.gender === gender)
      && (maxBudget === null || (budget !== null && budget <= maxBudget))
  })

  function filter(name: string, value: string, replace = false) {
    const next = new URLSearchParams(params)
    if (value) next.set(name, value)
    else next.delete(name)
    setParams(next, { replace })
  }

  return <div className="buddies-page">
    <Navbar surface="app" />
    <main className="buddies-rail">
      <header className="buddies-heading">
        <div>
          <h1>House-hunt together</h1>
          <p>Find someone to look for a flat with, or meet people looking for a room.</p>
        </div>
        <Link className="buddy-primary" to="/post-search">Post your search</Link>
      </header>

      <section className="buddies-filters" aria-label="Filter searches">
        <div className="buddies-intents" role="group" aria-label="Search intent">
          {intentFilters.map(([value, label]) =>
            <button key={value} type="button" aria-pressed={(mode ?? '') === value}
              onClick={() => filter('mode', value)}>{label}</button>
          )}
        </div>
        <div className="buddies-fields">
          <div className="buddies-field">
            <label htmlFor="buddies-city">City</label>
            <select id="buddies-city" value={city} onChange={event => filter('city', event.target.value === 'all' ? '' : event.target.value)}>
              <option value="all">All cities</option>
              {cityConfigs.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
            </select>
          </div>
          <label className="buddies-field">Area
            <input type="search" value={areaInput} placeholder="Search preferred areas"
              onChange={event => filter('area', event.target.value, true)} />
          </label>
          <div className="buddies-field">
            <label htmlFor="buddies-gender">Gender</label>
            <select id="buddies-gender" value={gender} onChange={event => filter('gender', event.target.value)}>
              <option value="">Any</option><option value="female">Female</option><option value="male">Male</option>
            </select>
          </div>
          <label className="buddies-field">Max budget (₹)
            <input type="number" inputMode="numeric" min={0} step={1} value={budgetInput} placeholder="Any budget"
              onChange={event => filter('max_budget', event.target.value, true)} />
          </label>
        </div>
      </section>

      <section className="buddy-card-surface buddies-results" aria-label="People looking for a flat or room"
        aria-busy={buddies.isFetching || undefined}>
        {buddies.isPending ? <p role="status" className="buddies-empty">Loading searches…</p>
          : buddies.isError ? <div className="buddies-empty" role="alert">
            <p>Searches could not be loaded.</p>
            <button type="button" onClick={() => void buddies.refetch()}>Try again</button>
          </div>
          : visible.length ? <div className="people-list">
            {visible.map(buddy => <BuddyProfileCard key={buddy.id} buddy={buddy} onConnect={connect} showCity />)}
          </div>
          : <div className="buddies-empty">
            <p>No searches match your filters.</p>
            {!!params.size && <button type="button" onClick={() => setParams({})}>Clear filters</button>}
          </div>}
      </section>
    </main>
    {dialog && <HomeDialog state={dialog} close={() => setDialog(null)} />}
  </div>
}