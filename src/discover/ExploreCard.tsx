import { Bone } from '../components/Skeleton'
import { formatBhk, formatListingTitle } from '../listingLayout'
import { memo, type MouseEvent } from 'react'
import { Link } from 'react-router-dom'
import { calculateCosts } from '../domain/costs'
import { SaveListing } from '../hunt/SaveListing'
import { photoURL } from '../connect/data'
import type { Commute } from '../commute/data'
import { DevUnpublish } from './DevUnpublish'
import { DevFeatureHome } from './DevFeatureHome'
import { catalogPath, categories, sourceGroupLabel, formatMoney, formatCatalogDate, precisionLabel, type Card } from './catalog'
import { NoPhotoBackdrop } from '../components/NoPhotoBackdrop'
import { Icon } from './ExploreIcon'
import { isMagicBricksDetailUrl } from '../../supabase/functions/_shared/ingest/magicbricks'

export function ledger(card: Card) {
  const { monthly, signing } = calculateCosts(card.charges,card.rent_basis)
  const knownMonthly = card.rent_inr === null ? null : Math.max(monthly.amount,card.rent_inr)
  return {
    monthly: knownMonthly, signing: signing.complete || signing.amount > 0 ? signing.amount : null,
    monthlyLabel: knownMonthly === null ? 'Rent on inquiry' : card.cost_complete && monthly.complete ? 'Monthly total' : 'Known monthly',
    signingLabel: signing.complete ? 'Move-in cash' : 'Known move-in',
  }
}
function Visual({card, compact = false, index = 4}: {card:Card; compact?: boolean; index?: number}) {
  if (card.thumbnail_key) return <img src={photoURL(card.thumbnail_key)} alt={formatListingTitle(card.title)} loading={index < 4 ? "eager" : "lazy"} fetchPriority={index === 0 ? "high" : "auto"}/>
  return <NoPhotoBackdrop category={card.category} size={compact ? 'compact' : 'card'} />
}
function Heart({card}: {card:Card}) {
  return <div className="heart save-control" onClick={e => e.stopPropagation()}><Icon name="heart"/><SaveListing source={{kind:card.kind,id:card.id}}/></div>
}
function detailClick(event: MouseEvent<HTMLAnchorElement>, card: Card, open:(card:Card)=>void) {
  if(event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  open(card)
}
export function MiniCard({card, close,onOpen}: {card:Card; onOpen:(card:Card)=>void; close:()=>void}) {
  const cost = ledger(card)
  return <div className="mini"><div className="mph"><Visual card={card} compact/></div><div className="mb">
    <button className="x" aria-label="Close preview" onClick={close}>×</button>
    <Link className="mt" to={catalogPath(card)} onClick={e=>detailClick(e,card,onOpen)}>{formatListingTitle(card.title)}</Link><span className="mloc">{card.locality} · {precisionLabel(card)}</span>
    <div className="mcost"><span>{cost.monthlyLabel}<b>{cost.monthly !== null ? formatMoney(cost.monthly) : 'Ask for rent'}</b></span>
    <span>{cost.signingLabel}<b>{cost.signing !== null ? formatMoney(cost.signing) : 'Unquoted'}</b></span></div>
    <div className="mrow"><Link className="act go" to={catalogPath(card)} onClick={e=>detailClick(e,card,onOpen)}>Details →</Link><Heart card={card}/></div></div></div>
}
export function ExploreCardSkeleton({office}: {office: string}) {
  return <div className="card skel-wave" aria-hidden="true">
    <div className="ph skel-fill" />
    <div className="body">
      <div className="meta"><span className="loc"><Bone w="82px" /></span><span className="fresh"><Bone w="48px" /></span></div>
      <h3><Bone w="78%" /></h3>
      <div className="specs"><Bone w="52px" kind="chip" /><Bone w="42px" kind="chip" /></div>
      <div className="ledger">
        <div><small><Bone w="82%" /></small><b><Bone w="69%" /></b>
          <em><span className="skel-t">Rent + monthly charges</span></em></div>
        <div><small><Bone w="76%" /></small><b><Bone w="64%" /></b>
          <em><span className="skel-t">Due at signing</span></em></div>
      </div>
      {office && <div className="commute"><Bone w="72%" /></div>}
      <div className="foot"><div className="acts">
        <span className="act"><Bone w="37px" /></span><span className="act"><Bone w="48px" /></span>
      </div></div>
    </div>
  </div>
}

export const ExploreCard = memo(function ExploreCard({card,index,selected,hovered,onHover,onMap,office,commute,onOpen,onPrefetch,isDev}: {
  onOpen:(card:Card)=>void; onPrefetch:(card:Card)=>void; card:Card; selected:boolean; hovered:boolean; onHover:(id:string|null)=>void; index?:number; onMap:(card:Card)=>void; office:string; commute?:Commute; isDev:boolean
}) {
  const cost = ledger(card)
  const sourceGroup = sourceGroupLabel(card)
  const sourceUrl = typeof card.source_url === 'string' && card.source_url.startsWith('https://') ? card.source_url : null
  const magicBricks = isMagicBricksDetailUrl(sourceUrl)
  const date = magicBricks ? card.posted_at ?? card.last_confirmed_at : card.last_confirmed_at ?? card.bumped_at ?? card.posted_at
  const tags: Array<{ label: string; className: string }> = [
    ...(card.bhk != null ? [{ label: formatBhk(card.bhk), className: 'spec' }] : []),
    ...(isDev && (card.is_demo || card.is_test) ? [{ label: 'Test', className: 'spec dev-platform' }] : []),
    ...(sourceGroup && sourceGroup !== 'Social media' ? [{ label: sourceGroup, className: 'spec dev-platform' }] : []),
    ...(card.is_broker ? [{ label: 'Brokerage', className: 'spec warn' }] : []),
    ...(card.pg_sharing ? [{ label: card.pg_sharing + ' sharing', className: 'spec' }] : []),
    ...(card.furnishing ? [{ label: card.furnishing.replace('_', ' '), className: 'spec' }] : []),
    ...(card.gender ? [{ label: { male: 'Men', female: 'Women', any: 'Everyone' }[card.gender], className: 'spec' }] : []),
    ...(card.attached_washroom ? [{ label: 'Attached bath', className: 'spec' }] : []),
    ...(card.available_on ? [{ label: 'From ' + formatCatalogDate(card.available_on), className: 'spec' }] : []),
    ...(card.kind === 'place' ? [{ label: 'Unverified', className: 'spec' }] : []),
    ...(sourceGroup === 'Social media' ? [{ label: sourceGroup, className: 'spec dev-platform' }] : []),
  ].slice(0, 3)
  return <article id={'card-'+card.id} className={['card',card.kind==='place'?'dir':'',selected?'sel':'',hovered?'hl':''].join(' ')}
    onMouseEnter={() => onHover(card.id)} onMouseLeave={() => onHover(null)} onClick={e => {
      if (!(e.target as Element).closest('a,button,.save-control,.card-dev-actions')) onOpen(card)
    }}>
    <div className="ph"><Visual card={card} index={index}/><span className="cat-tag">{categories[card.category]}</span><Heart card={card}/>
      <span className={'prec '+(card.precision==='approx_area'?'approx':'')}><i/>{precisionLabel(card)}</span></div>
    <div className="body"><div className="meta"><span className="loc">{card.locality}</span><span className="fresh">
      {card.kind==='place'?'OpenStreetMap':date && <time dateTime={date}>{magicBricks||(!card.posted_at&&card.last_confirmed_at)?'Seen ':''}{formatCatalogDate(date)}</time>}</span></div>
      <h3><Link to={catalogPath(card)} title={formatListingTitle(card.title)} onClick={e=>detailClick(e,card,onOpen)}>{formatListingTitle(card.title)}</Link></h3>
      <div className="specs" aria-hidden={tags.length === 0 || undefined}>{tags.map(t=><span className={t.className} key={t.label}>{t.label}</span>)}</div>
      <div className="ledger"><div><small>{cost.monthlyLabel}</small><b>{cost.monthly===null?'Ask for rent':formatMoney(cost.monthly)}{cost.monthly!==null && <span>/mo</span>}</b>
      <em>{magicBricks?'Availability unverified':cost.monthlyLabel==='Monthly total'?'Rent + monthly charges':cost.monthly===null?'No rent quoted':'Confirmed amounts only'}</em></div>
      <div><small>{cost.signingLabel}</small><b>{cost.signing===null?'Unquoted':formatMoney(cost.signing)}</b><em>{cost.signing===null?'Confirm before signing':'Due at signing'}</em></div></div>
      {office && <div className="commute"><Icon name="clock"/>{commute?.baseline?.car_seconds != null ? Math.round(commute.baseline.car_seconds/60)+' min drive' :
        commute?.straight_line_m != null ? (commute.straight_line_m/1000).toFixed(1)+' km straight-line' : 'Estimate unavailable'} · {office}</div>}
      <div className="foot">
        {isDev&&card.kind==='vacancy'&&<div className="card-dev-actions">
          <DevUnpublish key={card.id} id={card.id} compact/><DevFeatureHome card={card} compact/>
        </div>}
        <div className="acts">
        {sourceUrl&&<a className="act original-post" href={sourceUrl} title="Open original post" aria-label="Open original post"
          target="_blank" rel="noopener noreferrer" onClick={e=>e.stopPropagation()}>&#8599;</a>}
        <button className="act" onClick={()=>onMap(card)} aria-label={'Show '+formatListingTitle(card.title)+' on map'}><Icon name="pin"/>Map</button>
        <Link className="act go" to={catalogPath(card)} onClick={e=>detailClick(e,card,onOpen)}
          onMouseEnter={()=>onPrefetch(card)} onFocus={()=>onPrefetch(card)}>Details →</Link></div>
      </div></div>
  </article>
})
