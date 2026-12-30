import type { UseQueryResult } from '@tanstack/react-query'
import { photoURL } from '../connect/data'
import { chargeAmount, type ChargeType } from '../domain/costs'
import { formatMoney } from '../discover/catalog'
import { formatBhk } from '../listingLayout'
import { tabCountsKey, curatorRoomPostsOptions, reviewRoomPost, type CuratorRoomPost, type PostReviewDecision } from './data'
import { PostReviewCard, PostReviewList, type PostReviewFilters } from './PostReview'

const roomStates: Record<string, string> = {
  pending_review: 'Pending review', rejected: 'Rejected', published: 'Published',
  taken: 'Taken', unpublished: 'Unpublished', draft: 'Draft',
}
const chargeLabels: Record<ChargeType, string> = {
  rent: 'Rent', maintenance: 'Maintenance', deposit: 'Security deposit', setup: 'Setup', brokerage: 'Brokerage',
}
const furnishingLabels = { unfurnished: 'Unfurnished', semi_furnished: 'Semi-furnished', furnished: 'Furnished' }
const genderLabels = { male: 'Men', female: 'Women', any: 'Any gender' }

const postActions: Partial<Record<CuratorRoomPost['state'], readonly PostReviewDecision[]>> = {
  pending_review: ['approve', 'reject'],
  published: ['unpublish'],
  unpublished: ['publish'],
  rejected: ['publish'],
  taken: ['publish'],
}

export function RoomPosts({ owner, posts, filters }: {
  owner: string; posts: UseQueryResult<CuratorRoomPost[]>; filters: PostReviewFilters
}) {
  const { queryKey } = curatorRoomPostsOptions(owner)
  return <PostReviewList label="Room posts" posts={posts} filters={filters} render={post => (
    <PostReviewCard key={post.id} title={post.title} location={[post.locality, post.city_name].join(', ')}
      createdAt={post.created_at} status={roomStates[post.state] ?? post.state} actions={postActions[post.state] ?? []}
      queryKey={queryKey} refreshKeys={[tabCountsKey(owner),
        ['hunt', owner, 'owned-listings'], ['explore'], ['public-catalog'], ['public-listing', 'vacancy', post.id],
        ['home', 'vacancies'], ['city-summary'], ['listing-photos'],
      ]} review={decision => reviewRoomPost(post.id, decision)}>
      <div className="curation-room-post">
        {post.thumbnail_key && <img src={photoURL(post.thumbnail_key)} alt="" loading="lazy" width="88" height="64" />}
        <div className="curation-room-post-details">
          <p><strong>{post.rent_inr === null ? 'Rent on inquiry' : formatMoney(post.rent_inr) + ' rent / month'}</strong></p>
          <p className="curation-muted">{post.charges.filter(charge => charge.type !== 'rent').map(charge => {
            const amount = chargeAmount(charge, post.rent_inr, 'room')
            const value = charge.state === 'included' ? 'Included' : amount === null ? 'Not confirmed' : formatMoney(amount)
            return `${chargeLabels[charge.type]} ${value}`
          }).join(' · ')}</p>
          <div className="curation-chips">
            {post.bhk !== null && <span className="curation-chip">{formatBhk(post.bhk)}</span>}
            {post.furnishing && <span className="curation-chip">{furnishingLabels[post.furnishing]}</span>}
            {post.gender && <span className="curation-chip">{genderLabels[post.gender]}</span>}
            {post.attached_washroom && <span className="curation-chip">Attached washroom</span>}
          </div>
        </div>
      </div>
    </PostReviewCard>
  )} />
}
