import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { ErrorState } from '../components/ui/ErrorState'
import { useId, useState } from 'react'
import { useAuth } from '../auth/session'
import { Card } from './Card'
import { seriesColor } from './charts'
import { captureSource, captureTime, count, labelFor, percent } from './model'
import { channelRoi, channelScanned, channelWasted, lowChannelData, sortChannels, supportedChannelSource, unattributed,
  type ChannelGroup, type ChannelRoiRow, type ChannelRoiScope, type ChannelRoiSort } from './channelRoiModel'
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
const groups = [
  { key: 'all', label: 'All' },
  { key: 'social', label: 'Social media' },
  { key: 'automated', label: 'Automated' },
] as const
const percentage = (part: number, total: number) => total
  ? percent(part, total).toLocaleString('en-IN', { maximumFractionDigits: 1 }) + '%' : '—'
const captureDate = (value: string | null) => value ? captureTime(value) : '—'

type RowProps = { row: ChannelRoiRow; excludeDuplicates: boolean }

function Stats({ row, excludeDuplicates }: RowProps) {
  const reasons = Object.entries(row.waste_reasons)
    .filter(([reason]) => !excludeDuplicates || reason !== 'duplicate')
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  return <div className="channel-roi-detail">
    <dl>
      <div className="channel-roi-mobile"><dt>Needs review</dt><dd>{count(row.needs_review)}</dd></div>
      <div className="channel-roi-mobile"><dt>Wasted</dt><dd>{count(channelWasted(row, excludeDuplicates))}</dd></div>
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

function ResultRow({ row, excludeDuplicates }: RowProps) {
  const [expanded, setExpanded] = useState(false)
  const id = useId()
  const unranked = row.channel_key === unattributed
  const platform = captureSource(row.platform)
  const scanned = channelScanned(row, excludeDuplicates)
  return <>
    <tr>
      <th scope="row">
        <button type="button" className="channel-roi-name" aria-expanded={expanded} aria-controls={expanded ? id : undefined}
          onClick={() => setExpanded(!expanded)}><span aria-hidden="true" className="channel-roi-disclosure" />{row.label}</button>
        <small>{labelFor(platform)}</small>
        {unranked && row.platform === 'facebook' && <small>Facebook posts captured without a group link.</small>}
      </th>
      <td>{count(scanned)}</td>
      <td>{count(row.explore)}<small>{count(row.live_now)} live</small></td>
      <td>{unranked ? '—' : lowChannelData(row, excludeDuplicates) ? 'Low data' : <>
        {percentage(row.explore, scanned)}
        <span aria-hidden="true" className="channel-roi-bar">
          <i style={{ width: percent(row.explore, scanned) + '%', backgroundColor: seriesColor(platform) }} />
        </span>
      </>}</td>
      <td className="channel-roi-desktop">{count(row.needs_review)}</td>
      <td className="channel-roi-desktop">{count(channelWasted(row, excludeDuplicates))}</td>
      <td className="channel-roi-desktop">{percentage(row.duplicate, row.scanned)}</td>
      <td className="channel-roi-desktop">{captureDate(row.last_captured_at)}</td>
    </tr>
    {expanded && <tr id={id}><td colSpan={columns.length}><Stats row={row} excludeDuplicates={excludeDuplicates} /></td></tr>}
  </>
}

export function ChannelRoiSkeleton() {
  return <div className="skel-wave" aria-hidden="true"><Repeat n={4}>
    <p className="analytics-note"><Bone w="88%" /></p>
  </Repeat></div>
}

function ChannelRoiResults({ excludeDuplicates, ...scope }: ChannelRoiScope & { excludeDuplicates: boolean }) {
  const { user } = useAuth()
  const supported = supportedChannelSource(scope.source)
  const query = useChannelRoi(user?.id, supported)
  const [{ key, ascending }, setSort] = useState<{ key: ChannelRoiSort; ascending: boolean }>({ key: 'roi', ascending: false })
  if (!supported) return <p className="analytics-note">Channel ROI is unavailable for this source.</p>
  const failure = query.isError && <ErrorState size="inline" kind="load"
    title={query.data ? 'Could not refresh Channel ROI.' : 'Could not load Channel ROI.'}
    description={query.data ? 'Showing the last update.' : undefined}
    onRetry={() => void query.refetch()} retryLabel="Try again" retrying={query.isFetching} />
  if (query.isPending) return <>
    <LoadingStatus>Loading Channel ROI…</LoadingStatus>
    <div aria-busy="true"><ChannelRoiSkeleton /></div>
  </>
  if (!query.data) return failure
  if (!query.data.generated_at) return <>{failure}<p className="analytics-note">The first Channel ROI snapshot is pending.</p></>

  const { rows, totals } = channelRoi(query.data, scope)
  if (!rows.length) return <>{failure}<p className="analytics-note">No captures in this date range and filter selection.</p></>
  const scanned = channelScanned(totals, excludeDuplicates)
  return <>{failure}<div className="analytics-table-scroll channel-roi-scroll">
    <table aria-label="Channel ROI">
      <thead><tr>{columns.map((column, index) => <th scope="col" key={column.key}
        className={index >= 4 ? 'channel-roi-desktop' : undefined}
        aria-sort={key === column.key ? ascending ? 'ascending' : 'descending' : undefined}>
        <button type="button" onClick={() => setSort({ key: column.key,
          ascending: key === column.key ? !ascending : column.key === 'label' })}>
          {column.title}{key === column.key && <span aria-hidden="true">{ascending ? ' ↑' : ' ↓'}</span>}
        </button>
        {column.key === 'scanned' && <small>{excludeDuplicates ? 'Non-duplicate' : 'Unique posts'}</small>}
      </th>)}</tr></thead>
      <tbody>{sortChannels(rows, key, ascending, excludeDuplicates).map(row =>
        <ResultRow key={JSON.stringify([row.platform, row.channel_key])} row={row} excludeDuplicates={excludeDuplicates} />)}</tbody>
      <tfoot><tr>
        <th scope="row">Total</th><td>{count(scanned)}</td>
        <td>{count(totals.explore)}<small>{count(totals.live_now)} live</small></td>
        <td>{percentage(totals.explore, scanned)}</td>
        <td className="channel-roi-desktop">{count(totals.needs_review)}</td>
        <td className="channel-roi-desktop">{count(channelWasted(totals, excludeDuplicates))}</td>
        <td className="channel-roi-desktop">{percentage(totals.duplicate, totals.scanned)}</td>
        <td className="channel-roi-desktop">{captureDate(totals.last_captured_at)}</td>
      </tr></tfoot>
    </table>
  </div></>
}

export function ChannelRoi(scope: ChannelRoiScope) {
  const [group, setGroup] = useState<ChannelGroup>('all')
  const [excludeDuplicates, setExcludeDuplicates] = useState(false)
  const denominator = excludeDuplicates ? 'non-duplicate posts' : 'unique posts'
  return <div className="analytics-push-card">
    <Card title="Channel ROI" total={`Date range uses the Kolkata capture day. ROI = ever-published ÷ ${denominator}.`}
      resetKey={JSON.stringify([scope, group, excludeDuplicates])}
      controls={<div className="channel-roi-controls">
        <div className="analytics-toggle" role="group" aria-label="Channel group">
          {groups.map(({ key, label }) => <button type="button" key={key}
            aria-pressed={group === key} onClick={() => setGroup(key)}>{label}</button>)}
        </div>
        <label className="analytics-button channel-roi-checkbox">
          <input type="checkbox" checked={excludeDuplicates} onChange={event => setExcludeDuplicates(event.target.checked)} />
          Exclude duplicates
        </label>
      </div>}>
      <ChannelRoiResults {...scope} group={group} excludeDuplicates={excludeDuplicates} />
    </Card>
  </div>
}
