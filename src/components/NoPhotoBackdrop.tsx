import type { Category } from '../discover/catalog'
import './NoPhotoBackdrop.css'

const PLACEHOLDERS: Record<Category, string> = {
  room: '/images/placeholder-room.webp',
  flat: '/images/placeholder-flat.webp',
  pg: '/images/placeholder-pg.webp',
}

export function NoPhotoBackdrop({
  category,
  size = 'card',
  subline,
}: {
  category: Category
  size?: 'card' | 'compact' | 'hero'
  subline?: string
}) {
  const src = PLACEHOLDERS[category] ?? PLACEHOLDERS.room
  return (
    <div className={`ghj-nophoto ghj-nophoto--${size}`} role="img" aria-label="Photos not available">
      <img className="ghj-nophoto-img" src={src} alt="" aria-hidden="true" loading="lazy" decoding="async" />
      <span className="ghj-nophoto-scrim" aria-hidden="true" />
      <div className="ghj-nophoto-badge">
        {size !== 'compact' && (
          <span className="ghj-nophoto-brand">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M2 19V9l7-5 7 5v10H9V9l6-5 7 5v10" />
            </svg>
            GharJanaHai
          </span>
        )}
        <strong className="ghj-nophoto-title">
          {size === 'compact' ? 'No photos' : 'Photos not available'}
        </strong>
        {size === 'hero' && subline && <p className="ghj-nophoto-sub">{subline}</p>}
      </div>
    </div>
  )
}
