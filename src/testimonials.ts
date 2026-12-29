import { publicRead } from './publicRpc'
import { supabase } from './supabase'

export const HOMEPAGE_TESTIMONIAL_LIMIT = 10
export const homepageTestimonialsKey = ['homepage-testimonials'] as const

export type PublicTestimonial = {
  id: string
  author_name: string
  city: string | null
  comment: string
  rating: number | null
  curator_tag: string | null
  created_at: string
}

export async function getHomepageTestimonials(signal: AbortSignal): Promise<PublicTestimonial[]> {
  if (!supabase) throw new Error('Testimonials are unavailable.')
  const cached = await publicRead('homepage_testimonials', {}, signal)
  const { data, error } = cached === undefined ? await supabase.rpc('homepage_testimonials').abortSignal(signal)
    : {data: cached, error: null}
  if (error) throw error
  if (!Array.isArray(data)) throw new Error('Invalid testimonials response.')
  return data
}

export async function submitTestimonial(name: string, city: string, comment: string, rating: number) {
  if (!supabase) throw new Error('Could not send your testimonial. Try again.')
  const { error } = await supabase.rpc('submit_testimonial', {
    p_name: name, p_city: city || null, p_comment: comment, p_rating: rating,
  })
  if (error?.code === 'PT429') throw new Error('You’ve reached the submission limit. Please try again later.')
  if (error) throw new Error('Could not send your testimonial. Try again.')
}
