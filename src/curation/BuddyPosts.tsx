import type { UseQueryResult } from '@tanstack/react-query'
import { buddyStateLabels, formatBuddyBudget, ownedBuddiesKey, seekerModeLabels } from '../buddies/data'
import { findCity } from '../cities'
import { tabCountsKey, curatorBuddyPostsOptions, reviewBuddyPost, type CuratorBuddyPost, type PostReviewDecision } from './data'
import { PostReviewCard, PostReviewList, type PostReviewFilters } from './PostReview'

const postActions: Record<CuratorBuddyPost['state'], readonly PostReviewDecision[]> = {
  pending_review: ['approve', 'reject'],
  active: ['unpublish'],
  closed: ['publish'],
  rejected: ['publish'],
}

export function BuddyPosts({ owner, posts, filters }: {
  owner: string; posts: UseQueryResult<CuratorBuddyPost[]>; filters: PostReviewFilters
}) {
  const { queryKey } = curatorBuddyPostsOptions(owner)
  return <PostReviewList label="Buddy posts" posts={posts} filters={filters} render={post => (
    <PostReviewCard key={post.id} title={post.display_name} location={findCity(post.city_slug)?.name ?? post.city_slug}
      createdAt={post.created_at} status={buddyStateLabels[post.state]} actions={postActions[post.state]}
      queryKey={queryKey} refreshKeys={[tabCountsKey(owner), ownedBuddiesKey(owner), ['home', 'buddies']]}
      review={decision => reviewBuddyPost(post.id, decision)}>
      <div className="curation-chips">
        <span className="curation-chip platform">{seekerModeLabels[post.seeker_mode]}</span>
        {post.tags.map((tag, index) => <span key={index} className="curation-chip">{tag}</span>)}
      </div>
      <p className="curation-testimonial-comment">{post.role_blurb}</p>
      <p>{post.preferred_areas.join(', ')}</p>
      <p><strong>{formatBuddyBudget(post)}</strong> per person · Move-in {post.move_in}</p>
    </PostReviewCard>
  )} />
}
