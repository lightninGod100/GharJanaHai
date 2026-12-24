import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { useId, useState } from 'react'
import { useAuth } from '../auth/session'
import { Card } from './Card'
import { seriesColor } from './charts'
import { captureSource, captureTime, count, labelFor, percent } from './model'
import { channelRoi, lowChannelData, sortChannels, supportedChannelSource, unattributed,
  type ChannelRoiRow, type ChannelRoiScope, type ChannelRoiSort } from './channelRoiModel'
import { useChannelRoi } from './useChannelRoi'

const columns = [
  { key: 'label', title: 'Channel' },
  { key: 'scanned', title: 'Scanned' },
  { key: 'explore', title: 'Explore' },
  { key: 'roi', title: 'ROI' },
  { key: 'needs_review', title: 'Needs review' },
  { key: 'wasted', title: 'Wasted' },
  { key: 'duplicate_rate', title: 'Duplicate %' },
  { key: 'last_captured_at', title: 'Last captured' },
] as const
const percentage = (part: number, total: number) => total
  ? percent(part, total).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + '%' : '—'
const captureDate = (value: string | null) => value ? captureTime(value) : '—'

function Stats({ row }: { row: ChannelRoiRow }) {
  const reasons = Object.entries(row.waste_reasons).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return <div className="channel-roi-detail">
    <dl>
      <div className="channel-roi-mobile"><dt>Needs review</dt><dd>{count(row.needs_review)}</dd></div>
      <div className="channel-roi-mobile"><dt>Wasted</dt><dd>{count(row.wasted)}</dd></div>
      <div className="channel-roi-mobile"><dt>Duplicate %</dt><dd>{percentage(row.duplicate, row.scanned)}</dd></div>
      <div className="channel-roi-mobile"><dt>Last captured</dt><dd>{captureDate(row.last_captured_at)}</dd></div>
      <div><dt>Processing</dt><dd>{count(row.processing)}</dd></div>
      <div><dt>Failed / retryable</dt><dd>{count(row.failed)}</dd></div>
      <div><dt>No longer live</dt><dd>{count(row.explore - row.live_now)}</dd></div>
      <div><dt>Linkless</dt><dd>{percentage(row.linkless, row.scanned)}</dd></div>
      <div><dt>With photos</dt><dd>{percentage(row.with_photos, row.photo_eligible)}</dd></div>
    </dl>
    {reasons.length > 0 && <dl aria-label="Waste reasons">
      {reasons.map(([reason, amount]) => <div key={reason}><dt>{labelFor(reason)}</dt><dd>{count(amount)}</dd></div>)}
    </dl>}
  </div>
}

function ResultRow({ row }: { row: ChannelRoiRow }) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const unranked = row.channel_key === unattributed
  const platform = captureSource(row.platform)
  return <>
    <tr>
      <th scope="row">
        <button type="button" className="channel-roi-name" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
          onClick={() => setExpanded(!expanded)}><span aria-hidden="true" className="channel-roi-disclosure" />{row.label}</button>
        <small>{labelFor(platform)}</small>
        {unranked && row.platform === 'facebook' && <small>Facebook posts captured without a group link.</small>}
      </th>
      <td>{count(row.scanned)}</td>
      <td>{count(row.explore)}<small>{count(row.live_now)} live</small></td>
      <td>{unranked ? '—' : lowChannelData(row) ? 'Low data' : <>
        {percentage(row.explore, row.scanned)}
        <span aria-hidden="true" className="channel-roi-bar">
          <i style={{ width: percent(row.explore, row.scanned) + '%', backgroundColor: seriesColor(platform) }} />
        </span>
      </>}</td>
      <td className="channel-roi-desktop">{count(row.needs_review)}</td>
      <td className="channel-roi-desktop">{count(row.wasted)}</td>
      <td className="channel-roi-desktop">{percentage(row.duplicate, row.scanned)}</td>
      <td className="channel-roi-desktop">{captureDate(row.last_captured_at)}</td>
    </tr>
    {expanded && <tr id={id}><td colSpan={columns.length}><Stats row={row} /></td></tr>}
  </>
}

export function ChannelRoiSkeleton() {
  return <div className="skel-wave" aria-hidden="true"><Repeat n={4}>
    <p className="analytics-note"><Bone w="88%" /></p>
  </Repeat></div>
}

function ChannelRoiResults(scope: ChannelRoiScope) {
  const { user } = useAuth()
  const supported = supportedChannelSource(scope.source)
  const query = useChannelRoi(user?.id, supported)
  const [{ key, ascending }, setSort] = useState<{ key: ChannelRoiSort; ascending: boolean }>({ key: 'roi', ascending: false })
  if (!supported) return <p className="analytics-note">Channel ROI covers Facebook, Reddit and WhatsApp channels.</p>
  if (query.isError) return <p className="analytics-note" role="alert">Could not load Channel ROI.{' '}
    <button type="button" className="analytics-button" onClick={() => { void query.refetch() }}>Try again</button>
  </p>
  if (query.isPending) return <>
    <LoadingStatus>Loading Channel ROI…</LoadingStatus>
    <div aria-busy="true"><ChannelRoiSkeleton /></div>
  </>
  if (!query.data.generated_at) return <p className="analytics-note">The first Channel ROI snapshot is pending.</p>

  const { rows, totals } = channelRoi(query.data, scope)
  if (!rows.length) return <p className="analytics-note">No captures in this date range and filter selection.</p>
  return <div className="analytics-table-scroll channel-roi-scroll">
    <table aria-label="Channel ROI">
      <thead><tr>{columns.map((column, index) => <th scope="col" key={column.key}
        className={index >= 4 ? 'channel-roi-desktop' : undefined}
        aria-sort={key === column.key ? ascending ? 'ascending' : 'descending' : undefined}>
        <button type="button" onClick={() => setSort({ key: column.key,
          ascending: key === column.key ? !ascending : column.key === 'label' })}>
          {column.title}{key === column.key && <span aria-hidden="true">{ascending ? ' ↑' : ' ↓'}</span>}
        </button>
        {column.key === 'scanned' && <small>Unique posts</small>}
      </th>)}</tr></thead>
      <tbody>{sortChannels(rows, key, ascending).map(row =>
        <ResultRow key={JSON.stringify([row.platform, row.channel_key])} row={row} />)}</tbody>
      <tfoot><tr>
        <th scope="row">Total</th><td>{count(totals.scanned)}</td>
        <td>{count(totals.explore)}<small>{count(totals.live_now)} live</small></td>
        <td>{percentage(totals.explore, totals.scanned)}</td>
        <td className="channel-roi-desktop">{count(totals.needs_review)}</td>
        <td className="channel-roi-desktop">{count(totals.wasted)}</td>
        <td className="channel-roi-desktop">{percentage(totals.duplicate, totals.scanned)}</td>
        <td className="channel-roi-desktop">{captureDate(totals.last_captured_at)}</td>
      </tr></tfoot>
    </table>
  </div>
}

export function ChannelRoi(scope: ChannelRoiScope) {
  return <div className="analytics-push-card">
    <Card title="Channel ROI" total="Date range uses the Kolkata capture day. ROI = ever-published ÷ unique posts."
      resetKey={JSON.stringify(scope)}>
      <ChannelRoiResults {...scope} />
    </Card>
  </div>
}
