import './RatingStar.css'

export const ratingValues = [1, 2, 3, 4, 5] as const

export function RatingStar({ filled }: { filled: boolean }) {
  return <svg className="rating-star" data-filled={filled} viewBox="0 0 24 24" aria-hidden="true">
    <path fill="currentColor" d="m12 2 3.1 6.3 7 .9-5.1 5 1.2 7-6.2-3.3-6.2 3.3 1.2-7-5.1-5 7-.9z" />
  </svg>
}
