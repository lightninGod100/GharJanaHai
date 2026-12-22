import { formatListingTitle } from '../listingLayout'
import { useEffect, useRef, type ReactNode } from 'react'
import { categories, formatMoney, formatRentBasis } from '../discover/catalog'
import { statuses, type HuntItem } from './data'
import { chargeLabels, costDetails, CostValue, LeadImage, timingLabels } from './LeadCosts'

export function Comparison({items, photoFor, onClose, onClear}: {
  items:HuntItem[]; photoFor:(item:HuntItem)=>string|undefined; onClose:()=>void; onClear:()=>void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    return () => element?.close()
  }, [])
  const columns = items.map(item => ({item, costs: costDetails(item)}))
  function row(title:string, cell:(column:typeof columns[number])=>ReactNode) {
    return <tr key={title}><td>{title}</td>{columns.map(c => <td key={c.item.id}>{cell(c)}</td>)}</tr>
  }
  function costRow(period:'monthly'|'signing') {
    const min = Math.min(...columns.filter(c => c.costs[period].complete).map(c => c.costs[period].amount))
    return <tr><td>{period === 'monthly' ? 'All-in monthly' : 'Move-in cash'}</td>{columns.map(({item,costs}) => {
      const lowest = costs[period].complete && costs[period].amount === min
      return <td key={item.id} className={lowest ? 'lowest' : ''}><CostValue total={costs[period]} fallback="Not quoted"/>
        {lowest && <span className="lowest-badge">Lowest</span>}</td>
    })}</tr>
  }

  return <dialog className="overlay" ref={dialog} aria-labelledby="cmp-title" onCancel={e => {e.preventDefault();onClose()}}
    onClick={e => {if (e.target === e.currentTarget) onClose()}}>
    <div className="modal-box"><div className="m-head"><h2 id="cmp-title">Compare {items.length} listings</h2>
      <button className="xbtn" aria-label="Close" onClick={onClose}>×</button></div>
      <div className="m-body"><p className="cmp-note">Only complete quoted totals can earn the <b>Lowest</b> badge. Partial totals are marked <b>Known</b>.</p>
        <div className="cmp-scroll"><table className="cmp-tbl cmp-table"><thead><tr><th>Field</th>{items.map(item =>
          <th key={item.id}><div className="cmp-thumb"><LeadImage photo={photoFor(item)}/></div><div className="cmp-title">{formatListingTitle(item.title)}</div>
            <div className="cmp-sub">{[item.city,item.snapshot?.locality].filter(Boolean).join(' · ')}</div></th>)}</tr></thead>
          <tbody>{row('Category & basis', ({item}) => [categories[item.category],formatRentBasis(item.rent_basis)].filter(Boolean).join(' · '))}
            {costRow('monthly')}{costRow('signing')}
            {Object.entries(chargeLabels).map(([type,label]) => row(label, ({costs}) => {
              const charges = costs.lines.filter(c => c.type === type)
              return charges.length ? charges.map((c,i) => <div key={i}>{c.state === 'included' ? 'Included' : c.amount === null ? 'Not quoted' : formatMoney(c.amount)}
                {' · '}{c.due ? timingLabels[c.due] : 'Timing unknown'}</div>) : 'Not quoted'
            }))}
            {row('Pin precision', ({item}) => item.point ? item.snapshot?.precision === 'exact_society' ? 'Exact society' : item.snapshot ? 'Approx. area' : 'Private pin' : 'No pin')}
            {row('Status', ({item}) => [statuses[item.status],item.visit_date].filter(Boolean).join(' · '))}
            {row('Notes', ({item}) => item.notes || '—')}
          </tbody></table></div></div>
      <div className="m-foot"><button className="btn line sm" onClick={onClear}>Clear selection</button>
        <button className="btn dark sm" onClick={onClose}>Done</button></div></div>
  </dialog>
}
