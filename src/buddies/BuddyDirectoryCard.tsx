import { findCity } from '../cities'
import { Bone } from '../components/Skeleton'
import { BuddyCardActions, BuddyModeBadge } from '../home/People'
import { formatBuddyBudget, type BuddyCard } from './data'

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

const roundGlasses = <g fill="none" stroke="#382721" strokeWidth="2.3">
  <circle cx="38" cy="47" r="8.5" /><circle cx="62" cy="47" r="8.5" />
  <path d="M29 46l-5-2m23 2q3-3 6 0m18 0 5-2" />
</g>

const crewNeck = <path d="M35 77Q50 97 65 77" fill="none" stroke="#f7ddac" strokeWidth="2.5" />
const openCollar = <path d="m38 74 12 8-12 8-8-13Zm24 0-12 8 12 8 8-13Z" fill="#f7ddac" />

const femalePortraits = [
  { // Shoulder-length waves and gold studs.
    background: '#f9db92', skin: '#c77f51', hair: '#35241e', shirt: '#246653',
    back: 'M20 38Q16 12 46 11Q79 8 80 38q-4 14 4 28 7 12-4 20-18 8-30-4-15 12-33 3Q8 77 16 65q7-11 4-27Z',
    fringe: 'M22 46Q13 15 43 13q29-5 34 24l-3 9Q63 38 55 25 43 38 28 38l-3 9Z',
    detail: <><path d="M30 80Q50 101 70 80" fill="none" stroke="#dcad69" strokeWidth="2.5" />
      <g fill="#ffd36e"><circle cx="25" cy="55" r="3.5" /><circle cx="75" cy="55" r="3.5" /></g></>,
  },
  { // Top knot, round glasses and a pointed collar.
    background: '#f3d4c2', skin: '#a76240', hair: '#302420', shirt: '#735681',
    back: 'M39 18a12 12 0 1 1 21-2q19 5 17 28H23q-1-20 16-26Z',
    fringe: 'M24 47Q17 17 47 16q31-3 30 29l-5-1Q63 30 57 27 45 35 29 38l-2 8Z',
    detail: <>{roundGlasses}{openCollar}<path d="M43 17q7-3 14-1" fill="none" stroke="#d29b74" strokeWidth="2" /></>,
  },
  { // Asymmetric bob, hoops and a folded scarf.
    background: '#e9d3aa', skin: '#e3a479', hair: '#392721', shirt: '#9a432f',
    back: 'M18 70q5-14 3-31Q18 12 49 12q29 0 30 25l3 34-19 5-19-8-18 8Z',
    fringe: 'M23 48Q15 16 44 13q27-5 34 19l-5 12Q52 41 40 24q-3 13-11 18l-4 28-6-1Z',
    detail: <><path d="M35 75q15 6 30 0l3 10-13 3 6 12H49L44 88l-11-3Z" fill="#ecc585" />
      <g fill="none" stroke="#f5c05f" strokeWidth="2.8"><ellipse cx="25" cy="57" rx="4" ry="7" />
        <ellipse cx="75" cy="57" rx="4" ry="7" /></g></>,
  },
  { // Rounded curls, bindi and crew neck.
    background: '#f2c9ad', skin: '#a96041', hair: '#292327', shirt: '#425f62',
    back: 'M17 60Q8 54 15 43q-4-10 6-16-1-12 12-14 5-11 18-6 13-5 20 7 12 1 13 14 10 5 5 17 8 10-1 17 1 12-14 15H27Q12 75 17 60Z',
    fringe: 'M22 45q-5-9 2-16-1-11 12-12 7-8 15-4 10-4 17 4 11 1 11 12 6 7 0 16l-7-1-5-10q-8 3-14-4-8 6-17 2-3 7-10 11Z',
    detail: <>{crewNeck}<circle cx="50" cy="40" r="2.6" fill="#8b282f" />
      <path d="m25 54 4 5-4 5-4-5Zm50 0 4 5-4 5-4-5Z" fill="#ffd797" /></>,
  },
] as const

const malePortraits = [
  { // A neat side part and a crew-neck tee.
    background: '#edcfaa', skin: '#c88155', hair: '#3d2924', shirt: '#3f6358',
    back: 'M23 43l1-15Q24 13 46 13q26-3 30 16l1 15Z',
    fringe: 'M24 46l-1-12q0-24 29-22 22 0 25 19l-3 15-5-1-2-14q-13 2-25-8-4 12-13 14l-2 9Z',
    detail: crewNeck,
  },
  { // Textured curls, a short beard and round glasses.
    background: '#edc7aa', skin: '#b9744e', hair: '#292426', shirt: '#6c5878',
    back: 'M23 45q-7-7-3-17-4-12 10-14 3-11 17-6 12-7 21 4 13-1 13 12 7 8-2 19Z',
    fringe: 'M24 47q-9-11-3-19-1-11 11-11 6-11 16-6 11-6 20 4 11-1 13 10 5 11-6 22l-5-3 1-11q-9 4-15-3-8 7-16 0-5 5-11 3l-1 13Z',
    detail: roundGlasses,
    facialHair: 'M29 51q3 14 10 11 4-7 11-5 7-2 11 5 7 3 10-11 1 22-21 23-22-1-21-23Z',
  },
  { // Swept quiff, mustache and open overshirt.
    background: '#f5db9e', skin: '#df9b71', hair: '#472d23', shirt: '#a14f38',
    back: 'M22 44Q17 20 36 16 52 3 76 10l-5 6 12 1q-1 15-7 28Z',
    fringe: 'M24 45Q15 23 34 17 53 2 78 9l-6 7 12 1Q79 36 54 30l-19-3q-7 8-8 20Z',
    detail: <><path d="M45 82h10l4 18H41Z" fill="#493e37" />{openCollar}</>,
    facialHair: 'M40 57q6-5 10-3 4-2 10 3l-1 3q-7-3-9-2-2-1-9 2Z',
  },
  { // Close crop, headphones and a hoodie.
    background: '#e5d7ba', skin: '#965835', hair: '#292525', shirt: '#385868',
    back: 'M24 43v-8Q24 16 50 16t26 19v8Z',
    fringe: 'M24 44Q21 17 50 17q28 0 26 27l-5-2-2-10H32l-3 10Z',
    detail: <><path d="M34 77q16 14 32 0l5 5-21 13-21-13Z" fill="#27404c" />
      <path d="M43 88v9m14-9v9" fill="none" stroke="#f0d6ae" strokeWidth="2.5" strokeLinecap="round" />
      <path d="M20 48v-5a30 30 0 0 1 60 0v5" fill="none" stroke="#50362c" strokeWidth="4" />
      <path d="M18 45h7v15h-7q-4-7 0-15Zm64 0h-7v15h7q4-7 0-15Z" fill="#b35c3f" stroke="#50362c" strokeWidth="2" /></>,
  },
] as const

const neutralPortraits = [
  {
    background: '#f6d98e',
    illustration: <g stroke="#53372b" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round">
      <path d="M26 48 50 27l24 21v29H26Z" fill="#f9edcd" />
      <path d="m20 51 30-27 30 27" fill="none" stroke="#a74632" strokeWidth="6" />
      <path d="M45 77V57h13v20" fill="#4e7968" />
      <path d="M34 52h7v9h-7Z" fill="#e9b55d" />
      <path d="M22 77h56" />
    </g>,
  },
  {
    background: '#f1cdb6',
    illustration: <g stroke="#593c32" strokeWidth="2.7" strokeLinejoin="round">
      <path d="M29 73V44a21 21 0 0 1 42 0v29Z" fill="#f9e2a0" />
      <path d="M32 63q13-19 38-22v32H32Z" fill="#789283" stroke="none" />
      <circle cx="57" cy="37" r="5" fill="#c95f42" stroke="none" />
      <path d="M50 23v50M30 48h40" />
      <path d="M23 73h54v6H23Z" fill="#a85a44" />
    </g>,
  },
  {
    background: '#eedab3',
    illustration: <g stroke="#57402a" strokeWidth="2.7" strokeLinejoin="round">
      <path d="m49 51 20 20-6 6-6-6-5 5-5-5 4-5-10-10a15 15 0 1 1 8-5Z" fill="#cf8c42" />
      <circle cx="35" cy="42" r="5.5" fill="#eedab3" />
      <path d="M66 26v13m-6-6h12m6 9v8m-4-4h8" fill="none" stroke="#995941" strokeLinecap="round" />
    </g>,
  },
  {
    background: '#e3dfb9',
    illustration: <g stroke="#435143" strokeWidth="2.7" strokeLinejoin="round" strokeLinecap="round">
      <path d="M50 64V36m0 17Q32 53 29 37q18-1 21 16Zm0 5q4-17 21-16-3 16-21 16Zm0-12q-9-8 1-22 11 11-1 22Z" fill="#68836b" />
      <path d="M35 63h30l-5 17H40Z" fill="#b95c41" />
      <path d="M32 63h36v5H32Z" fill="#d38762" />
      <path d="M21 79h16m26 0h16m-53 0v7m47-7v7" />
    </g>,
  },
] as const

function portraitIndex(id: string) {
  // Buddy IDs are ASCII. Fold higher FNV-1a bits into the two-bit variant index.
  let hash = 0x811c9dc5
  for (let index = 0; index < id.length; index++) {
    hash = Math.imul(hash ^ id.charCodeAt(index), 0x01000193)
  }
  return ((hash ^ (hash >>> 16)) & 3) as 0 | 1 | 2 | 3
}

function Portrait({ buddy }: { buddy: BuddyCard }) {
  const index = portraitIndex(buddy.id)
  const portrait = buddy.gender === 'female' ? femalePortraits[index]
    : buddy.gender === 'male' ? malePortraits[index] : neutralPortraits[index]

  return <svg className="buddies-portrait" viewBox="0 0 100 100" aria-hidden="true">
    <rect width="100" height="100" fill={portrait.background} />
    {'illustration' in portrait ? portrait.illustration : <>
      <path d={portrait.back} fill={portrait.hair} />
      <path d="M9 103Q14 73 50 73T91 103" fill={portrait.shirt} />
      <g fill={portrait.skin}>
        <path d="M41 59h18v18q-9 13-18 0Z" />
        <circle cx="26" cy="48" r="6" /><circle cx="74" cy="48" r="6" />
        <path d="M28 40q0-18 22-18t22 18v10q0 20-22 22-22-2-22-22Z" />
      </g>
      <path d={portrait.fringe} fill={portrait.hair} />
      {'facialHair' in portrait && <path d={portrait.facialHair} fill={portrait.hair} opacity=".72" />}
      <g fill="none" stroke="#261c18" strokeWidth="2" strokeLinecap="round">
        <path d="M38 46v2m24-2v2M48 49l-1 5h4" />
        <path d="M45 60q5 5 11-1" stroke={'facialHair' in portrait ? '#e3ac83' : undefined} />
      </g>
      {portrait.detail}
    </>}
  </svg>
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
