import { formatBhk } from '../listingLayout'
import { calculateCosts, chargeAmount, type ChargeType } from '../domain/costs'
import { formatMoney, formatCatalogDate, type Detail } from './catalog'
import { DetailIcon as I } from './DetailIcon'
import { isMagicBricksDetailUrl } from '../../supabase/functions/_shared/ingest/magicbricks'

const labels:Record<ChargeType,string>={rent:'Rent',maintenance:'Maintenance',deposit:'Deposit',setup:'One-time setup',brokerage:'Brokerage'}
export function receiptFor(l:Detail){
  const totals=calculateCosts(l.charges,l.rent_basis)
  const rent=l.charges.find(c=>c.type==='rent')
  const base=rent?chargeAmount(rent,null,null):null
  const rows=(Object.keys(labels) as ChargeType[]).flatMap(type=>{
    const matched=l.charges.filter(c=>c.type===type)
    return (matched.length?matched:[null]).map(c=>{
      const amount=c?chargeAmount(c,base,l.rent_basis):null
      return {type,label:labels[type],amount,due:c?.due,
        timing:(type==='rent'&&l.rent_basis?'Per '+l.rent_basis+' · ':'')+(c?.due?{monthly:'Monthly',signing:'Due at signing',later:'Due later'}[c.due]:'Timing unconfirmed'),
        value:c?.state==='included'?'Included':amount!==null?formatMoney(amount):c?.multiplier_months!=null?c.multiplier_months+'× rent · basis unconfirmed':'Not quoted yet'}
    })
  })
  const place=l.kind==='place'
  const summary=(['monthly','signing'] as const).map((key,i)=>{
    const known=l.charges.some(c=>(c.due===key || (key==='signing'&&c.due==='monthly'&&c.first_payment_at_signing))&&chargeAmount(c,base,l.rent_basis)!==null)
    const quoted=!place&&(totals[key].complete||known)
    return {label:i?'Move-in cash':'All-in monthly',value:quoted?formatMoney(totals[key].amount):i?(place?'Availability unknown':'Not quoted yet'):'Rent on inquiry',
      partial:quoted&&!totals[key].complete,quoted}
  })
  const missing=rows.filter(r=>r.amount===null).map(r=>r.label.toLowerCase())
  const broker=rows.find(r=>r.type==='brokerage'&&r.amount)
  const status=place?'Directory PG · verify rent and availability directly':broker?broker.value+' brokerage · '+broker.timing:
    missing.length?'Unquoted charges · '+missing.join(', '):!totals.signing.complete||!totals.monthly.complete?'Payment timing or rent basis unconfirmed':'Complete · all 5 charges quoted'
  const state=place?'onq':broker?'brok':!totals.signing.complete||!totals.monthly.complete?'part':''
  return {rows,summary,status,state}
}
type Receipt=ReturnType<typeof receiptFor>
export function Total({row}:{row:Receipt['summary'][number]}){return <>{row.partial&&<em className="known">Known</em>}{row.value}</>}

export function TotalCard({receipt:r}:{receipt:Receipt}){
  return <aside className="tcard" aria-label="What you'll pay"><div className="eyebrow">What you'll pay</div>
    {r.summary.map((row,i)=><div className="tc-row" key={row.label}><div className="tc-lbl">{row.label}<small>{i?'at signing':'rent + maint.'}</small></div>
    <div className={'big'+(row.quoted?'':' onq')}><Total row={row}/>{!i&&row.quoted&&<span className="per">/mo</span>}</div>
    <div className="tc-sum">{r.state==='onq'?(i?'Ask about deposit and vacancy when you visit.':'No price is published for this directory PG.'):i?'Quoted payments due at signing':'Recurring charges quoted by the poster'}</div></div>)}
    <div className="tc-foot"><div className={'state '+r.state}><I name={r.state?'info':'check'}/>{r.status}</div>
    <button className="jump" onClick={()=>document.getElementById('sec-cost')?.scrollIntoView({behavior:'smooth'})}>See the full receipt ↓</button></div></aside>
}
function specs(l:Detail){
  const policy=(v:boolean|null,yes:string,no:string)=>v==null?null:v?yes:no
  return [['Layout',l.bhk!=null?formatBhk(l.bhk):l.pg_sharing?l.pg_sharing+'-sharing PG':null],
    ['Furnishing',l.furnishing?.replaceAll('_',' ')],['Who can apply',l.gender&&{male:'Men only',female:'Women only',any:'Anyone'}[l.gender]],
    ['Available from',l.available_on&&formatCatalogDate(l.available_on)],['Food / diet',l.diet?.replaceAll('_',' ')],
    ['Smoking',policy(l.no_smoking,'Not allowed','Allowed')],['Alcohol',policy(l.no_alcohol,'Not allowed','Allowed')],
    ['Washroom',policy(l.attached_washroom,'Attached','Shared')],['Household vibe',l.vibe]]
}
export function HomeReceipt({listing:l,receipt:r}:{listing:Detail;receipt:Receipt}){
  return <section className="sec"><div className="split50"><div className="col"><div className="sh"><span className="num">01</span><h2>The home</h2>
    <span className="aside">{l.kind==='place'?'Directory · unconfirmed':'As stated by poster'}</span></div>
    <dl className="specs">{specs(l).map(([label,value])=><div key={label}><dt>{label}</dt><dd className={value?'':'nc'}>{value?value.charAt(0).toUpperCase()+value.slice(1):'Not confirmed'}</dd></div>)}</dl>
    {l.poster_note&&<blockquote className="quote"><p>{l.poster_note}</p><cite>— {l.poster_name??'Poster'}</cite></blockquote>}</div>
    <div className="col" id="sec-cost"><div className="sh"><span className="num">02</span><h2>Complete charges</h2><span className="aside">
    {l.kind==='place'?'Nothing quoted yet':r.state?'What’s known and what isn’t':'5 charges · all quoted'}</span></div>
    <div className="receipt"><div className="rhd"><span className="eyebrow">Cost receipt</span><span>No. GJH-{l.id.slice(0,8).toUpperCase()}</span></div>
    <div className="rrows">{r.rows.map((row,i)=><div key={i} className={'rrow '+(row.amount===null?'unk':row.amount===0?'zero':row.type==='brokerage'?'brok':'')}>
    <div className="rn">{row.label}<small>{row.timing}</small></div><i className="lead"/><div className="rv">{row.value}</div></div>)}</div>
    <div className="rtots">{r.summary.map(row=><div className="rrow" key={row.label}><div className="rn">{row.label}</div><i className="lead"/>
    <div className={'rv'+(row.quoted?'':' onq')}><Total row={row}/></div></div>)}</div>
    <div className={'rnote '+(r.state||'onq')}><I name="info"/>{r.status}</div><div className="rsign"><span>{l.kind==='place'?'Directory entry':'As stated by the poster'}</span>
    <span>{!isMagicBricksDetailUrl(l.source_url)&&l.last_confirmed_at?'Checked '+formatCatalogDate(l.last_confirmed_at):'Unverified'}</span></div></div></div></div></section>
}
