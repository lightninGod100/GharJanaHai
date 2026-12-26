import { findCity } from '../cities'
import { Bone } from '../components/Skeleton'
import { BuddyCardActions, BuddyModeBadge } from '../home/People'
import { formatBuddyBudget, type BuddyCard } from './data'
import { Portrait } from './Portrait'

export function BuddyDirectoryCardSkeleton() {
  return <div className="buddies-card buddies-card-skeleton skel-wave" aria-hidden="true">
    <div className="buddies-card-meta"><Bone w="94px" kind="pill" /><Bone w="43px" /></div>
    <div className="buddies-identity">
      <span className="buddies-portrait skel-fill" />
      <div className="buddies-skeleton-lines"><Bone w="115px" /><Bone w="74px" /></div>
    </div>
    <div className="buddies-description buddies-skeleton-lines">
      <Bone w="95%" /><Bone w="80%" /><Bone w="64%" />
    </div>
    <div className="buddies-facts">
      <div className="buddies-skeleton-lines"><Bone w="80px" /><Bone w="96px" /></div>
      <div className="buddies-skeleton-lines"><Bone w="46px" /><Bone w="66px" /></div>
    </div>
    <footer className="buddies-card-footer"><Bone w="66px" /><Bone w="104px" kind="pill" /></footer>
  </div>
}

const dateLabel = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium' })

function searchAge(createdAt: string) {
  const timestamp = Date.parse(createdAt)
  if (!Number.isFinite(timestamp)) return null
  const minutes = Math.max(0, Math.floor((Date.now() - timestamp) / 60_000))
  const hours = Math.floor(minutes / 60)
  const days = Math.floor(hours / 24)
  const label = days ? (days === 1 ? 'Yesterday' : days + 'd ago')
    : hours ? hours + 'h ago' : minutes ? minutes + 'm ago' : 'Just now'
  return <time dateTime={createdAt} title={dateLabel.format(timestamp)}>{label}</time>
}

export function BuddyDirectoryCard({ buddy, onConnect }: {
  buddy: BuddyCard; onConnect: (buddy: BuddyCard) => void
}) {
  const city = findCity(buddy.city_slug)?.name ?? buddy.city_slug
  const gender = buddy.gender === 'female' ? 'Female' : buddy.gender === 'male' ? 'Male' : null
  const showGender = gender && !buddy.display_name.toLowerCase().startsWith(gender.toLowerCase() + ' ')
  const blurb = buddy.role_blurb.toLowerCase()
  const showAreas = buddy.preferred_areas.some(area => !blurb.includes(area.toLowerCase()))

  return <article className="buddies-card" data-mode={buddy.seeker_mode}>
    <div className="buddies-card-meta">
      <BuddyModeBadge mode={buddy.seeker_mode} />
      {searchAge(buddy.created_at)}
    </div>
    <div className="buddies-identity">
      <Portrait buddy={buddy} />
      <div>
        <h2>{buddy.display_name}</h2>
        <p>{city}{showGender && ' · ' + gender}</p>
      </div>
    </div>
    <div className="buddies-description">
      <p>{buddy.role_blurb}</p>
      {showAreas && <p className="buddies-areas" aria-label="Preferred areas">{buddy.preferred_areas.join(' · ')}</p>}
    </div>
    <div>
      <dl className="buddies-facts">
        <div><dt>Monthly budget</dt><dd>{formatBuddyBudget(buddy)}</dd></div>
        <div><dt>Move-in</dt><dd>{buddy.move_in}</dd></div>
      </dl>
      {buddy.tags.length > 0 && <ul className="buddies-tags" aria-label="Preferences">
        {buddy.tags.map((tag, index) => <li key={index}>{tag}</li>)}
      </ul>}
    </div>
    <footer className="buddies-card-footer"><BuddyCardActions buddy={buddy} onConnect={onConnect} directory /></footer>
  </article>
}
