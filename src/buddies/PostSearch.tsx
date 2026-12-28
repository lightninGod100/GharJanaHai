import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { BuddyAvatar, BuddyModeBadge, useBuddies } from '../home/People'
import { ErrorState } from '../components/ui/ErrorState'
import { cities, cityConfigs, type CitySlug } from '../cities'
import { HuntAccess } from '../hunt/Hunt'
import { formatBuddyBudget, mySearchBuddies, postSearchBuddy, type BuddyInput, type SeekerMode } from './data'
import { puneLocalityGroups } from '../puneLocalities'
import './post-search.css'

const tagGroups = [
  ['Flat type', ['2BHK', '3BHK', '1BHK', 'Gated society', 'Near metro']],
  ['Lifestyle & routine', ['Non-smoker', 'Vegetarian', 'Eggitarian / Non-veg ok', 'No alcohol', 'Pet-friendly', 'Quiet / WFH', 'Hybrid work', 'Cook & maid shared', 'Early riser', 'Night owl']],
] as const
const starters: [string, string][] = [
  ['Hinjewadi hybrid', 'Software engineer near Hinjewadi Ph 2, hybrid 3 days'],
  ['EON IT Park', 'Product analyst near EON IT Park, hybrid 3 days'],
  ['Student routine', 'Postgrad student near Deccan / FC Road, tidy & early riser'],
  ['WFH quiet', 'Remote designer working from home, calm & clean flat'],
]
const genders = [['any', 'Any', 'Open to all co-renters'], ['female', 'Female', 'Female flatmates only'], ['male', 'Male', 'Male flatmates only']] as const
const channels = [
  ['telegram', 'Telegram', 'Share @username only', 'Private Telegram handle'],
  ['whatsapp', 'Messaging app', 'Private mobile number', 'Private messaging app number'],
  ['phone', 'Phone call', 'Direct call after approval', 'Private phone number'],
] as const
const chapters = [
  ['Identity', 'About you', 'About you', 'Name & short bio', 'displayName', 'Keep it human and scannable — just enough for a co-renter to know your weekday rhythm.'],
  ['Search parameters', 'Areas, monthly budget & move-in', 'Areas & budget', '1–6 localities', 'areaSearch', 'Pick 2–4 nearby localities to get stronger flatmate matches without sacrificing your commute.'],
  ['Compatibility', 'Flatmate & house preferences', 'Flat & lifestyle', 'Gender & up to 5 tags', 'gender-any', 'Set expectations upfront so intros come from people who want the same kind of home.'],
  ['Private handoff', 'Private contact & safety', 'Private contact', 'Hidden until approved', 'contactHandle', 'Never shown publicly. Shared only after you read and accept someone’s short intro.'],
] as const
const modes = [['range', 'Min–Max range'], ['max', 'Up to max'], ['open', 'Open / flexible']] as const
const initial = {
  display_name: '', role_blurb: '', city_slug: 'pune' as CitySlug, seeker_mode: 'team_up' as SeekerMode, preferred_areas: [] as string[],
  budget_min_inr: null as number | null, budget_max_inr: null as number | null,
  move_in: '', gender: 'any' as typeof genders[number][0], tags: [] as string[],
  contact_channel: 'telegram' as BuddyInput['contact_channel'], contact_handle: '',
}
const example = {
  ...initial, display_name: 'Riya, 26', role_blurb: 'Product analyst near EON IT Park, hybrid 3 days',
  preferred_areas: ['Kharadi', 'Viman Nagar'], budget_min_inr: 12000, budget_max_inr: 15000,
  move_in: 'Next month', tags: ['2BHK', 'Non-smoker', 'Hybrid work'],
}
const normalize = (value: string) => value.trim().toLowerCase()
const validAmount = (value: number | null) => value === null || Number.isInteger(value) && value >= 0 && value <= 200000

export function PostSearchAccess() {
  return <HuntAccess>{owner => <PostSearch owner={owner} />}</HuntAccess>
}

function Preview({ data, sample = false, published = false }: { data: typeof initial; sample?: boolean; published?: boolean }) {
  return <article className={'person-sheet' + (sample ? ' is-example' : '')} aria-label={published ? 'Your published flat search' : 'Live preview of your flat search card'}>
    <div className="person-top"><BuddyAvatar buddy={data} inferGender={false} />
      <div className="person-id"><h3 className="person-name">{data.display_name}</h3><p className="role-line">{data.role_blurb}</p></div></div>
    <p className="buddy-meta"><BuddyModeBadge mode={data.seeker_mode} /><span>{cities[data.city_slug].name}</span></p>
    <ul className="area-list" aria-label="Preferred areas">{data.preferred_areas.map(area => <li key={area}>{area}</li>)}</ul>
    <dl className="fact-pair"><div><dt>Budget / person</dt><dd>{formatBuddyBudget(data)}</dd></div><div><dt>Move-in</dt><dd>{data.move_in || '—'}</dd></div></dl>
    <ul className="traits" aria-label="Preferences">{data.tags.map(tag => <li key={tag}>{tag}</li>)}</ul>
    <div className="person-end"><span className="private-note">Phone stays private</span>
      <span className={'people-action' + (published ? ' is-owner' : '')}>{published ? 'Your search' : 'Connect'}</span></div>
  </article>
}

function PostSearch({ owner }: { owner: string }) {
  const client = useQueryClient()
  const [draft, setDraft] = useState(initial)
  const [expanded, setExpanded] = useState([0])
  const [lifestyleVisited, setLifestyleVisited] = useState(false)
  const [active, setActive] = useState(0)
  const [mode, setMode] = useState<typeof modes[number][0]>('range')
  const [corridor, setCorridor] = useState(-1)
  const [areaQuery, setAreaQuery] = useState('')
  const [tagQuery, setTagQuery] = useState('')
  const [customTags, setCustomTags] = useState<string[]>([])
  const [tab, setTab] = useState<'check' | 'peek'>('check')
  const [attempted, setAttempted] = useState(false)
  const [published, setPublished] = useState<{ at: Date; search: typeof initial } | null>(null)
  const preview = useRef<HTMLDialogElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const frame = useRef(0)
  const submitting = useRef(false)
  useEffect(() => () => cancelAnimationFrame(frame.current), [])
  const buddies = useBuddies(draft.city_slug)
  const city = cities[draft.city_slug]
  const allAreas = city.localities
  const corridors = city.slug === 'pune' ? puneLocalityGroups : []
  const owned = useQuery({
    queryKey: ['hunt', owner, 'owned-buddies'],
    queryFn: ({ signal }) => mySearchBuddies(signal),
    staleTime: 0,
    refetchOnWindowFocus: true,
  })
  const publish = useMutation({
    mutationFn: (search: typeof initial) => postSearchBuddy(search),
    onError: () => { submitting.current = false },
    onSuccess: (_, search) => {
      void client.invalidateQueries({ queryKey: ['home', 'buddies'] })
      void client.invalidateQueries({ queryKey: ['hunt', owner, 'owned-buddies'] })
      setPublished({ at: new Date(), search })
      cancelAnimationFrame(frame.current)
      frame.current = requestAnimationFrame(() => {
        window.scrollTo(0, 0)
        root.current?.querySelector<HTMLElement>('#confirmHeading')?.focus({ preventScroll: true })
      })
    },
  })

  function update<K extends keyof typeof initial>(field: K, value: typeof initial[K]) {
    setDraft(current => ({ ...current, [field]: value }))
  }
  function jump(index: number, target?: string) {
    if (index === 2) setLifestyleVisited(true)
    setExpanded(current => current.includes(index) ? current : [...current, index])
    setActive(index)
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      const field = target && root.current?.querySelector<HTMLElement>('#' + target)
      if (field) {
        field.focus({ preventScroll: true })
        field.scrollIntoView({ behavior: 'smooth', block: 'center' })
      } else root.current?.querySelector('#chapter-' + index)?.scrollIntoView({ behavior: 'smooth' })
    })
  }
  function togglePick(field: 'preferred_areas' | 'tags', label: string, limit: number) {
    const current = draft[field]
    const exists = current.some(value => normalize(value) === normalize(label))
    if (exists) update(field, current.filter(value => normalize(value) !== normalize(label)))
    else if (current.length < limit) update(field, [...current, label])
  }

  const data = {
    ...draft, display_name: draft.display_name.trim(), role_blurb: draft.role_blurb.trim(),
    move_in: draft.move_in.trim(), contact_handle: draft.contact_handle.trim(),
    budget_min_inr: mode === 'range' ? draft.budget_min_inr : null,
    budget_max_inr: mode === 'open' ? null : draft.budget_max_inr,
  }
  const channel = channels.find(([value]) => value === (published?.search ?? data).contact_channel) ?? channels[0]
  const genderLabel = genders.find(([value]) => value === (published?.search ?? data).gender)?.[1] ?? 'Any'
  const budget = formatBuddyBudget(data)
  const badRange = data.budget_min_inr !== null && data.budget_max_inr !== null && data.budget_min_inr > data.budget_max_inr
  const badAmount = !validAmount(data.budget_min_inr) || !validAmount(data.budget_max_inr)
  const budgetTarget = mode === 'max' ? 'budgetMaxOnly' : badRange || !validAmount(data.budget_min_inr) ? 'budgetMin' : 'budgetMax'
  const errors = [
    { index: 0, id: 'displayName', message: data.display_name ? '' : 'Add your first name and age (e.g. Riya, 26).' },
    { index: 0, id: 'roleBlurb', message: data.role_blurb ? '' : 'Add a short line about your work, college, or weekday routine.' },
    { index: 1, id: 'areaSearch', message: data.preferred_areas.length ? '' : 'Choose at least 1 preferred locality (up to 6).' },
    { index: 1, id: budgetTarget, message: badAmount ? 'Enter a whole rupee amount from ₹0 to ₹2,00,000.' : badRange ? 'Minimum budget cannot be higher than maximum budget.' : '' },
    { index: 1, id: 'moveInCustom', message: data.move_in ? '' : 'Select a move-in timeline or type a target month/date.' },
    { index: 3, id: 'contactHandle', message: data.contact_handle ? '' : 'Enter your private contact details.' },
  ].filter(field => field.message)
  const identityReady = Boolean(data.display_name && data.role_blurb)
  const areasReady = data.preferred_areas.length > 0
  const budgetReady = !badRange && !badAmount && Boolean(data.move_in)
  const contactReady = Boolean(data.contact_handle)
  const lifestyleReady = lifestyleVisited || data.gender !== 'any' || data.tags.length > 0
  const checks = [
    { name: 'Name & bio', index: 0, target: data.display_name ? 'roleBlurb' : 'displayName', ok: identityReady, value: identityReady ? 'Ready' : data.display_name ? 'Add short bio' : 'Add name & bio' },
    { name: city.name + ' localities', index: 1, target: 'areaSearch', ok: areasReady, value: areasReady ? data.preferred_areas.length + ' / 6 picked' : 'Pick 1–6 areas' },
    { name: 'Budget & move-in', index: 1, target: badRange || badAmount ? budgetTarget : 'moveInCustom', ok: budgetReady, value: badRange || badAmount ? 'Check budget' : data.move_in ? budget + ' · ' + data.move_in : 'Pick move-in' },
    { name: 'Flat & lifestyle', index: 2, target: 'customTagInput', ok: lifestyleReady, value: lifestyleReady ? genderLabel + ' · ' + data.tags.length + '/5 tags' : 'Optional' },
    { name: 'Private contact', index: 3, target: 'contactHandle', ok: contactReady, value: channel[1] + (contactReady ? ' · Hidden' : ' needed') },
  ]
  const readyCount = checks.filter(check => check.ok).length
  const done = [identityReady, areasReady && budgetReady, lifestyleReady, contactReady]
  const summaries = [
    [data.display_name, data.role_blurb].filter(Boolean).join(' · ') || 'Add your first name and a short bio',
    areasReady || data.move_in || budget !== 'Open'
      ? [data.preferred_areas.join(', '), budget, data.move_in].filter(Boolean).join(' · ') : 'Choose 1–6 localities, budget & move-in',
    [genderLabel + ' flatmate preference', ...data.tags].join(' · '),
    channel[1] + (contactReady ? ' · Hidden until approved' : ' · Add private contact details'),
  ]
  const pills = [identityReady ? 'Ready' : 'Required', data.preferred_areas.length + ' / 6 selected', data.tags.length + ' / 5 tags', 'Private by default']
  const matches = (area: string) => data.preferred_areas.some(picked => normalize(picked) === normalize(area))
  const peers = (buddies.data ?? []).filter(buddy => !buddy.is_owner && !buddy.is_demo)
    .map(buddy => ({ buddy, overlap: buddy.preferred_areas.filter(matches).length }))
    .sort((a, b) => b.overlap - a.overlap).slice(0, 2)
  const sample = city.slug === 'pune' && !data.display_name && !data.role_blurb && !areasReady && budget === 'Open' && !data.move_in && !data.tags.length && data.gender === 'any'
  const display = sample ? { ...example, seeker_mode: data.seeker_mode } : { ...data, display_name: data.display_name || 'Your name', role_blurb: data.role_blurb || 'Your short bio appears here' }

  function fieldError(id: string) {
    const error = attempted && errors.find(field => field.id === id)
    return error ? <p className="fld-err" role="alert">{error.message}</p> : null
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    setAttempted(true)
    if (errors[0]) jump(errors[0].index, errors[0].id)
    else {
      submitting.current = true
      publish.mutate(data)
    }
  }
  function reset() {
    submitting.current = false
    setDraft(initial)
    setExpanded([0])
    setLifestyleVisited(false)
    setActive(0)
    setAttempted(false)
    setMode('range')
    setCorridor(-1)
    setAreaQuery('')
    setTagQuery('')
    setCustomTags([])
    setTab('check')
    setPublished(null)
    publish.reset()
  }

  function chapter(index: number, contents: ReactNode) {
    const [kicker, title, , , , copy] = chapters[index]!
    const open = expanded.includes(index)
    const next = ['Areas & budget', 'Preferences', 'Private contact'][index]
    return <section className="chapter-card" id={'chapter-' + index} aria-labelledby={'heading-' + index}>
      <div className={'chapter-head' + (open ? '' : ' is-collapsed')}>
        <h2 className="chapter-heading" id={'heading-' + index}>
          <button type="button" className="chapter-toggle" aria-expanded={open} aria-controls={'body-' + index}
            onClick={() => {
              setActive(index)
              if (!open && index === 2) setLifestyleVisited(true)
              setExpanded(current => open ? current.filter(id => id !== index) : [...current, index])
            }}>
            <span className="chapter-toggle-copy"><span className="chapter-kicker"><span>0{index + 1} · {kicker}</span></span>
              <span className="chapter-title">{title}</span><span className={'chapter-copy' + (open ? '' : ' chapter-summary')}>{open ? copy : summaries[index]}</span></span>
            <span className={'count-pill' + (index === 3 || index === 0 && identityReady ? ' ok' : '')}>{pills[index]}</span>
            <span className="chapter-indicator" aria-hidden="true">{open ? '−' : '+'}</span>
          </button>
        </h2>
      </div>
      <div id={'body-' + index} hidden={!open}>
        {contents}
        {next && <button type="button" className="btn line chapter-next" onClick={() => jump(index + 1)}>Continue to {next} →</button>}
      </div>
    </section>
  }

  function budgetInput(id: string, label: string, field: 'budget_min_inr' | 'budget_max_inr', placeholder: string) {
    return <div className="fld"><label htmlFor={id}>{label}</label><div className="rupee-wrap">
      <span aria-hidden="true">₹</span><input className="text-in" id={id} type="number" min={0} max={200000}
        step={500} inputMode="numeric" placeholder={placeholder} value={draft[field] ?? ''}
        onChange={event => update(field, event.target.value === '' ? null : Number(event.target.value))} />
    </div></div>
  }

  function addPick(field: 'preferred_areas' | 'tags') {
    const area = field === 'preferred_areas'
    const input = (area ? areaQuery : tagQuery).trim()
    const limit = area ? 6 : 5
    if (!input || draft[field].length === limit || draft[field].some(value => normalize(value) === normalize(input))) return
    const known = (area ? allAreas : [...tagGroups.flatMap(([, tags]) => [...tags]), ...customTags])
      .find(value => normalize(value) === normalize(input))
    if (!area && !known) setCustomTags(current => [...current, input])
    togglePick(field, known ?? input, limit)
    if (area) setAreaQuery('')
    else setTagQuery('')
  }
  function pickPool(values: readonly string[], label: string, field: 'preferred_areas' | 'tags', limit: number) {
    return <div className="chip-pool" role="group" aria-label={label}>{values.map(value => {
      const selected = draft[field].some(item => normalize(item) === normalize(value))
      return <button key={value} type="button" className="pick-chip" aria-pressed={selected} disabled={!selected && draft[field].length === limit}
        onClick={() => togglePick(field, value, limit)}>{selected && <span aria-hidden="true">✓</span>}{value}</button>
    })}</div>
  }


  return <div className="post-search-root" ref={root}>
    <div className="wrap">
      <div className="crumb-row"><Link className="crumb" to="/buddies">← Back to House-hunt together</Link></div>
      <div className="page-head">
        <div><p className="eyebrow">House-hunt together</p><h1>Post your flat search</h1>
          <p className="sub">Share where you want to live and whether you want to house-hunt together or find a room. Your contact stays private until you accept an intro.</p></div>
        <nav className="ws-tabs" aria-label="Flat search workspace">
          <Link to="/post-search" aria-current="page">Post your search</Link>
          <Link to="/requests">My flat searches {owned.data && <span className="ws-badge">{owned.data.length}</span>}</Link>
        </nav>
      </div>
      {published ? <section className="confirm-shell" aria-labelledby="confirmHeading">
        <div className="confirm-head"><span className="confirm-badge">✓ Live in {cities[published.search.city_slug].name} · Active for 30 days</span>
          <h2 id="confirmHeading" tabIndex={-1}>Your flat search is live on House-hunt together</h2>
          <p>Other renters looking in your areas can now send you a short intro. Your private contact stays hidden until you accept.</p></div>
        <div className="confirm-stage"><Preview data={published.search} published /></div>
        <div className="confirm-receipt">
          <div><small>Private contact</small><strong>{channel[1]} · {published.search.contact_handle}</strong></div>
          <div><small>Flatmate preference</small><strong>{published.search.gender === 'any' ? 'Any flatmate' : genderLabel + ' flatmates'}</strong></div>
          <div><small>Auto-expires</small><strong>{new Date(published.at.getTime() + 30 * 86400000).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}</strong></div>
        </div>
        <div className="confirm-actions">
          <Link className="btn dark" to={'/buddies?city=' + published.search.city_slug}>Browse searches ↗</Link>
          <Link className="btn gold" to="/requests">Manage my searches</Link>
          <button type="button" className="btn line" onClick={reset}>Post another search</button>
        </div>
      </section> : <>
        <nav className="chapter-rail" aria-label="Form chapters">
          {chapters.map(([, , title, hint, target], index) => <button type="button" key={title}
            className={'chap-jump' + (index === active ? ' active' : '') + (done[index] ? ' done' : '')}
            onClick={() => jump(index, index === 2 ? 'gender-' + data.gender : target)}>
            <span className="chap-num">0{index + 1}</span>
            <span className="chap-meta"><strong>{title}</strong><small>{done[index] ? summaries[index] : hint}</small></span>
          </button>)}
        </nav>
        <div className="chapter-tools"><button type="button" onClick={() => {
          if (expanded.length !== 4) setLifestyleVisited(true)
          setExpanded(expanded.length === 4 ? [0] : [0, 1, 2, 3])
        }}>{expanded.length === 4 ? 'Collapse others' : 'Expand all'}</button></div>
        <form id="searchForm" className="workspace-grid" noValidate onSubmit={submit}>
          <div className="chapters-col">
            {chapter(0, <>
              <div className="fgrid">
                <div className="fld"><div className="fld-top">
                  <label htmlFor="displayName">First name &amp; age <span className="req-star" aria-hidden="true">*</span></label>
                  <span className="char-count">{draft.display_name.length} / 80</span></div>
                  <input id="displayName" className="text-in" required maxLength={80} autoComplete="name" placeholder="e.g. Riya, 26"
                    value={draft.display_name} onChange={event => update('display_name', event.target.value)} />{fieldError('displayName')}</div>
                <div className="fld"><label htmlFor="buddyCity">City</label>
                  <select className="text-in" id="buddyCity" value={draft.city_slug} onChange={event => {
                    const city_slug = event.target.value as CitySlug
                    setDraft(current => ({ ...current, city_slug, preferred_areas: [] }))
                    setCorridor(-1)
                    setAreaQuery('')
                  }}>
                    {cityConfigs.map(({ slug, name }) => <option key={slug} value={slug}>{name}</option>)}
                  </select></div>
                <div className="fld full"><label htmlFor="seekerMode">I’m looking to</label>
                  <select id="seekerMode" className="text-in" value={draft.seeker_mode}
                    onChange={event => update('seeker_mode', event.target.value as SeekerMode)}>
                    <option value="team_up">Team up (hunt together)</option>
                    <option value="room_seeker">Looking for a room</option>
                  </select></div>
                <div className="fld full"><div className="fld-top">
                  <label htmlFor="roleBlurb">Work, college or weekday routine <span className="req-star" aria-hidden="true">*</span></label>
                  <span className="char-count">{draft.role_blurb.length} / 120</span></div>
                  <textarea className="area-in" id="roleBlurb" rows={2} required maxLength={120}
                    value={draft.role_blurb} onChange={event => update('role_blurb', event.target.value)}
                    placeholder="e.g. Product analyst near EON IT Park, hybrid 3 days, quiet weekdays" />
                  <div className="prompt-chips" aria-label="Quick bio starters">{starters.map(([label, bio]) =>
                    <button key={label} type="button" className="prompt-chip" onClick={() => update('role_blurb', bio)}>+ {label}</button>)}</div>
                  {fieldError('roleBlurb')}</div>
              </div>
            </>)}

            {chapter(1, <>
              <div className="sub-block">
                <div className="sub-head"><h3>Preferred {city.name} localities <span className="req-star" aria-hidden="true">*</span></h3><span className="fld-help">Choose 1 to 6 areas</span></div>
                <div className={'selected-tray' + (areasReady ? ' has-items' : '')} aria-live="polite">
                  {areasReady ? data.preferred_areas.map(area => <span className="sel-chip" key={area}>{area}
                    <button type="button" aria-label={'Remove ' + area} onClick={() => togglePick('preferred_areas', area, 6)}>×</button></span>)
                    : <span className="tray-empty">No localities picked yet — pick an area below or add your own.</span>}
                </div>
                {fieldError('areaSearch')}
                <div className="area-search-row"><div className="search-wrap">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
                  <input className="text-in" id="areaSearch" type="search" maxLength={48} autoComplete="off" aria-label={'Search ' + city.name + ' localities'}
                    placeholder="Search localities or type a custom area…"
                    value={areaQuery} onChange={event => setAreaQuery(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addPick('preferred_areas') } }} />
                </div><button type="button" className="btn line" disabled={!areaQuery.trim() || data.preferred_areas.length === 6} onClick={() => addPick('preferred_areas')}>+ Add area</button></div>
                {corridors.length > 0 && <div className="corridor-tabs" role="group" aria-label="Filter Pune localities by corridor">
                  {['All (' + allAreas.length + ')', ...corridors.map(([label]) => label)].map((label, index) =>
                    <button type="button" key={label} className="corridor-btn" aria-pressed={corridor === index - 1} onClick={() => setCorridor(index - 1)}>{label}</button>)}
                </div>}
                {pickPool((corridors[corridor]?.[1] ?? allAreas).filter(area => normalize(area).includes(normalize(areaQuery))),
                  'Popular ' + city.name + ' localities', 'preferred_areas', 6)}
              </div>
              <div className="sub-block">
                <div className="sub-head"><h3>Monthly budget per person (₹)</h3><span className="fld-help">Shown on card: {budget}</span></div>
                <div className="seg-group" role="group" aria-label="Budget format">
                  {modes.map(([value, label]) => <button type="button" key={value} className="seg-btn" aria-pressed={mode === value} onClick={() => setMode(value)}>{label}</button>)}
                </div>
                <div className="budget-stage">
                  <div className="budget-pane" aria-hidden={mode !== 'range'} inert={mode !== 'range'}><div className="fgrid">
                    {budgetInput('budgetMin', 'Minimum / month (optional)', 'budget_min_inr', '12000')}
                    {budgetInput('budgetMax', 'Maximum / month (recommended)', 'budget_max_inr', '15000')}
                  </div></div>
                  <div className="budget-pane" aria-hidden={mode !== 'max'} inert={mode !== 'max'}>
                    {budgetInput('budgetMaxOnly', 'Maximum monthly rent per person', 'budget_max_inr', '15000')}
                  </div>
                  <div className="budget-pane" aria-hidden={mode !== 'open'} inert={mode !== 'open'}><div className="open-budget-box">
                    <strong>Open budget</strong> — Your card will display <b>Open</b> so co-renters know you’re flexible for the right 2BHK or 3BHK.
                  </div></div>
                </div>
                {fieldError(budgetTarget)}
                <div className="preset-row" aria-hidden={mode === 'open'} inert={mode === 'open'} aria-label="Quick monthly budget presets"><span className="preset-label">Quick presets:</span>
                  {[8000, 12000, 15000, 20000].map(amount => <button type="button" key={amount}
                    className={'preset-btn' + (data.budget_max_inr === amount ? ' on' : '')}
                    onClick={() => {
                      setDraft(current => ({
                        ...current, budget_max_inr: amount,
                        budget_min_inr: mode === 'range' ? Math.max(4000, amount - (amount <= 10000 ? 2000 : 3000)) : null,
                      }))
                    }}>₹{amount / 1000}k</button>)}
                </div>
              </div>
              <div className="sub-block">
                <div className="sub-head"><h3>Move-in timeline <span className="req-star" aria-hidden="true">*</span></h3><span className="char-count">{draft.move_in.length} / 40</span></div>
                <div className="move-grid" role="group" aria-label="Quick move-in presets">
                  {['Immediate', 'Within 15 days', 'Next month', 'Flexible'].map(label =>
                    <button type="button" className="move-btn" key={label} aria-pressed={normalize(data.move_in) === normalize(label)}
                      onClick={() => update('move_in', label)}>{label}</button>)}
                </div>
                <div className="fld"><label htmlFor="moveInCustom">Or enter a specific date / month</label>
                  <input className="text-in" id="moveInCustom" required maxLength={40} value={draft.move_in}
                    onChange={event => update('move_in', event.target.value)} placeholder="e.g. 1 May 2026, Mid-June, or pick a preset above" />
                  {fieldError('moveInCustom')}</div>
              </div>
            </>)}

            {chapter(2, <>
              <div className="sub-block"><div className="sub-head"><h3>Flatmate gender preference</h3></div>
                <div className="gender-grid" role="radiogroup" aria-label="Flatmate gender preference">
                  {genders.map(([value, label, hint]) => <label key={value} className={'radio-card' + (value === data.gender ? ' on' : '')}>
                    <input id={'gender-' + value} type="radio" name="gender" value={value} checked={value === data.gender} onChange={() => update('gender', value)} />
                    <span><strong>{label}</strong><small>{hint}</small></span></label>)}
                </div>
              </div>
              <div className="sub-block">
                <div className="sub-head"><h3>Flat type &amp; lifestyle chips (optional)</h3><span className="fld-help">Up to 5 total tags shown on your card</span></div>
                {[...tagGroups, ['Your custom tags', customTags] as const].filter(([, tags]) => tags.length > 0).map(([label, tags]) =>
                  <div key={label} className="tag-group"><p className="tag-group-label">{label}</p>{pickPool(tags, label + ' tags', 'tags', 5)}</div>)}
                <div className="custom-row">
                  <input className="text-in" id="customTagInput" aria-label="Custom preference" maxLength={28}
                    placeholder="Add a custom preference (e.g. Parking needed, Balcony, Gym)…"
                    value={tagQuery} onChange={event => setTagQuery(event.target.value)}
                    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addPick('tags') } }} />
                  <button type="button" className="btn line" disabled={!tagQuery.trim() || data.tags.length === 5} onClick={() => addPick('tags')}>+ Add tag</button>
                </div>
                <p className="fld-help">Pick up to 5 tags — fewer, sharper preferences work best.</p>
              </div>
            </>)}

            {chapter(3, <>
              <div className="channel-grid" role="radiogroup" aria-label="Preferred contact channel">
                {channels.map(([value, label, hint]) => <label key={value} className={'radio-card' + (value === data.contact_channel ? ' on' : '')}>
                  <input type="radio" name="contact_channel" checked={value === data.contact_channel} onChange={() => update('contact_channel', value)} />
                  <span><strong>{label}</strong><small>{hint}</small></span></label>)}
              </div>
              <div className="fld"><div className="fld-top"><label htmlFor="contactHandle">{channel[3]} <span className="req-star" aria-hidden="true">*</span></label>
                <span className="char-count">{draft.contact_handle.length} / 120</span></div>
                <input className="text-in" id="contactHandle" required maxLength={120} autoComplete="off"
                  type={channel[0] === 'telegram' ? 'text' : 'tel'} placeholder={channel[0] === 'telegram' ? '@username' : '+91 98765 43210'}
                  value={draft.contact_handle} onChange={event => update('contact_handle', event.target.value)} />
                {fieldError('contactHandle')}
              </div>
              <div className="priv-box" role="note" aria-label="Privacy and expiry details">
                <div className="priv-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>
                  <span>Hidden from the public page. Only shared with a co-renter after you accept their short intro on Intro Requests.</span></div>
                <div className="priv-item"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>
                  <span>Active for 30 days. Manage or delete your post from <Link to="/requests">My flat searches</Link>.</span></div>
              </div>
            </>)}
          </div>


          <aside className="proof-rail" aria-label="Live card preview and publish controls">
            <div className="proof-stage"><div className="stage-top">
              <span className="stage-label"><span className={'live-dot' + (sample ? '' : ' is-live')}></span> Live Homepage Preview</span>
              <span className={'mode-badge' + (sample ? '' : ' is-live')}>{sample ? 'Example until you type' : 'Live draft'}</span>
            </div><Preview data={display} sample={sample} /></div>
            <div className="rail-card">
              <div className="rail-tabs" role="tablist" aria-label="Preview helpers" onKeyDown={event => {
                if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
                event.preventDefault()
                const next = event.key === 'Home' ? 'check' : event.key === 'End' ? 'peek' : tab === 'check' ? 'peek' : 'check'
                setTab(next)
                root.current?.querySelector<HTMLButtonElement>('#tab-' + next)?.focus()
              }}>
                {(['check', 'peek'] as const).map(value => <button key={value} type="button" className="rail-tab"
                  role="tab" id={'tab-' + value} aria-controls={'panel-' + value} aria-selected={tab === value}
                  tabIndex={tab === value ? 0 : -1} onClick={() => setTab(value)}>
                  {value === 'check' ? 'Publish checklist (' + readyCount + '/5)' : city.name + ' overlap peek'}</button>)}
              </div>
              <div className="rail-stage">
                <div className="rail-panel" id="panel-check" role="tabpanel" aria-labelledby="tab-check" aria-hidden={tab !== 'check'} inert={tab !== 'check'}>
                  <ul className="check-list">{checks.map(check => <li key={check.name} className={'check-item' + (check.ok ? ' ok' : '')}>
                    <button type="button" onClick={() => jump(check.index, check.target)}>
                      <span className="check-left"><span className="check-dot" aria-hidden="true">✓</span><span className="check-name">{check.name}</span></span>
                      <span className="check-val">{check.value}</span></button>
                  </li>)}</ul>
                </div>
                <div className="rail-panel" id="panel-peek" role="tabpanel" aria-labelledby="tab-peek" aria-hidden={tab !== 'peek'} inert={tab !== 'peek'}>
                  {buddies.isError ? <ErrorState size="inline" kind="load" title={city.name + ' searches could not be loaded.'}
                    onRetry={() => void buddies.refetch()} retrying={buddies.isFetching} />
                    : <p className="peek-note">{buddies.isPending ? 'Loading ' + city.name + ' searches…'
                    : !peers.length ? 'No active ' + city.name + ' searches to compare yet.' : peers.some(peer => peer.overlap)
                      ? 'Highlighted localities overlap with your current picks.' : 'Pick localities to highlight overlap with active searches.'}</p>}
                  <div className="peek-list">{peers.map(({ buddy }) => <div className="peek-card" key={buddy.id}>
                    <div className="peek-top"><strong>{buddy.display_name}</strong><span>{formatBuddyBudget(buddy)}</span></div>
                    <p className="peek-bio">{buddy.role_blurb}</p>
                    <div className="peek-areas">{buddy.preferred_areas.map(area => <span key={area} className={matches(area) ? 'match' : undefined}>{area}</span>)}</div>
                  </div>)}</div>
                </div>
              </div>
            </div>
            <div className="cta-foot">
              {publish.isError && <ErrorState size="inline" kind="inline" title="Could not publish your flat search. Please try again." />}
              <button type="submit" className="btn dark lg" disabled={publish.isPending}>{publish.isPending ? 'Publishing…' : 'Publish flat search →'}</button>
              <div className="cta-meta"><span>Active 30 days · Hidden contact</span><Link to="/requests">Manage my searches (/requests)</Link></div>
            </div>
          </aside>
        </form>
        <div className="mob-dock">
          <div className="mob-dock-info"><strong>{readyCount} / 5 ready</strong>
            <span>{publish.isError ? 'Could not publish. Try again.' : readyCount === 5 ? 'Ready to publish in ' + city.name : 'Tap Preview to inspect card'}</span></div>
          <button type="button" className="btn line sm" onClick={() => preview.current?.showModal()}>Preview card</button>
          <button type="submit" form="searchForm" className="btn dark sm" disabled={publish.isPending}>{publish.isPending ? 'Publishing…' : 'Publish'}</button>
        </div>
        <dialog className="sheet-backdrop" ref={preview} aria-labelledby="sheetTitle"
          onClick={event => { if (event.target === event.currentTarget) preview.current?.close() }}>
          <div className="sheet-modal"><div className="sheet-modal-head">
            <strong id="sheetTitle">Your flat search card</strong>
            <button type="button" className="sheet-close" aria-label="Close preview" onClick={() => preview.current?.close()}>×</button>
          </div><Preview data={display} sample={sample} /></div>
        </dialog>
      </>}
    </div>
  </div>
}

