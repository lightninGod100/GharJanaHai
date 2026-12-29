import { useQuery } from '@tanstack/react-query'
import { useIsDev } from '../auth/useIsDev'
import { RatingStar, ratingValues } from '../components/ui/RatingStar'
import {
  getHomepageTestimonials, HOMEPAGE_TESTIMONIAL_LIMIT, homepageTestimonialsKey, type PublicTestimonial,
} from '../testimonials'
import { useHomeCarousel } from './useHomeCarousel'
import './testimonials.css'

export const SHOW_SAMPLE_TESTIMONIALS_FOR_DEV = true

type Quote = Omit<PublicTestimonial, 'id' | 'created_at'>

const samples: Quote[] = [
  { author_name: 'Aditi M.', city: 'Pune', rating: 5, curator_tag: 'Found a room in Baner',
    comment: 'Seeing the deposit and maintenance next to the rent helped me rule out two places before I spent a Saturday visiting them.' },
  { author_name: 'Rahul S.', city: 'Bengaluru', rating: 4, curator_tag: 'Shortlisted near work',
    comment: 'Two places looked equally close to my office on a map. Checking the commute first made it much easier to pick which one to visit.' },
  { author_name: 'Farah K.', city: 'Hyderabad', rating: 5, curator_tag: null,
    comment: 'I used My Hunt to keep track of rooms around Kondapur. By the weekend I knew which ones I had called and which were still worth chasing.' },
  { author_name: 'Neha P.', city: 'Mumbai', rating: 5, curator_tag: 'Compared move-in costs',
    comment: 'I was comparing two rooms near Andheri. Once I added the brokerage and deposit, the one I thought was cheaper turned out to cost more upfront.' },
  { author_name: 'Karan A.', city: 'Delhi NCR', rating: 4, curator_tag: null,
    comment: 'I saved places in Noida and Gurugram in one shortlist. Keeping my notes next to each place made it easier to talk through the options with my partner.' },
  { author_name: 'Divya R.', city: 'Chennai', rating: 5, curator_tag: 'Planned visits along OMR',
    comment: 'I was moving to Chennai for work and only had one day to look around. I could narrow the shortlist before booking any visits.' },
  { author_name: 'Rohan D.', city: 'Pune', rating: 5, curator_tag: null,
    comment: 'I pasted a listing I’d saved from social media. Pulling out the rent and deposit saved me from scrolling back through the post every time.' },
  { author_name: 'Maya V.', city: 'Bengaluru', rating: 4, curator_tag: 'Kept track of flatmate posts',
    comment: 'A friend and I were both looking around HSR. Saving the posts here meant I could remember which rooms I had already messaged about.' },
  { author_name: 'Ishaan B.', city: 'Mumbai', rating: 4, curator_tag: null,
    comment: 'I liked being able to see which costs were still unknown. I went into the calls knowing what I needed to ask about.' },
  { author_name: 'Ananya S.', city: 'Hyderabad', rating: 5, curator_tag: null,
    comment: 'I kept my PG and room options together. The shortlist helped me remember what was included at each place after a long day of visits.' },
]

export function Testimonials() {
  const { data: realTestimonials } = useQuery({
    queryKey: homepageTestimonialsKey,
    staleTime: 10 * 60_000,
    queryFn: ({ signal }) => getHomepageTestimonials(signal),
    retry: false,
  })
  const isDev = useIsDev()
  if (!realTestimonials) return null

  const showSamples = realTestimonials.length === 0 && isDev && SHOW_SAMPLE_TESTIMONIALS_FOR_DEV
  const quotes = showSamples ? samples : realTestimonials.slice(0, HOMEPAGE_TESTIMONIAL_LIMIT)
  if (quotes.length === 0) return null

  return <section className="wrap section-divider home-testimonials" aria-labelledby="home-testimonials-heading">
    <h2 className="section-title" id="home-testimonials-heading">User testimonials</h2>
    {showSamples && <p className="home-testimonials-preview">DEV PREVIEW · Sample quotes (hidden from public until approved in /curator)</p>}
    <TestimonialCards key={showSamples ? 'samples' : 'approved'} quotes={quotes}/>
  </section>
}

function TestimonialCards({ quotes }: { quotes: (Quote | PublicTestimonial)[] }) {
  const { track, current, max, step, transform } = useHomeCarousel(quotes.length)

  return <div className="carousel-wrap" role="group" aria-label="Testimonial cards">
    <button type="button" className="car-arrow car-prev" hidden={current <= 0} onClick={() => step(-1)}
      aria-label="Previous testimonials" aria-controls="home-testimonials-track">←</button>
    <div className="carousel-viewport">
      <div className="track" id="home-testimonials-track" ref={track} style={{ transform }}>
        {quotes.map(quote => <article key={'id' in quote ? String(quote.id) : quote.author_name} className="home-testimonial-card">
          <blockquote>{quote.comment}</blockquote>
          <div className="home-testimonial-details">
            {quote.rating != null && <div className="home-testimonial-stars" role="img" aria-label={`${quote.rating} out of 5 stars`}>
              {ratingValues.map(value => <RatingStar key={value} filled={value <= (quote.rating ?? 0)} />)}
            </div>}
            <div className="home-testimonial-footer">
              <div className="home-testimonial-attribution">
                <strong title={quote.author_name}>{quote.author_name}</strong>
                {quote.city && <span title={quote.city}>{quote.city}</span>}
              </div>
            </div>
          </div>
        </article>)}
      </div>
    </div>
    <button type="button" className="car-arrow car-next" hidden={current >= max} onClick={() => step(1)}
      aria-label="More testimonials" aria-controls="home-testimonials-track">→</button>
  </div>
}
