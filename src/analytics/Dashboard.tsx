import { Bone, LoadingStatus, Repeat } from '../components/Skeleton'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/session'
import { ErrorBoundary } from '../components/ErrorBoundary'
import { ErrorState } from '../components/ui/ErrorState'
import { Navbar } from '../components/Navbar'
import { cityConfigs, findCity } from '../cities'
import { supabase } from '../supabase'
import { ComboBarLineChart, HorizontalStackedBars, MultiLineChart, seriesColor, StackedBarChart } from './charts'
import { bucketDays, captureSource, dailyMetric, snapshotMetric, captureTime, count, filterRows, groupRows, inBuckets, inventoryTrendPoints, labelFor, nextRefresh, snapshotFreshness, pct, percent, ranges,
  pipelineAlerts, pollDuration, relativeCaptureTime, seriesPoints, sumRows, totalCaptureCounts, totalPollCounts, trackedDays, type CaptureActivity, type CaptureCounts, type DailyRow, type Metric, type PipelineHealth, type PollActivity, type PollCounts, type PollRun, type Range, type Snapshot, type SnapshotMetric, type TotalRow } from './model'
import { Card } from './Card'
import { ChannelRoi, ChannelRoiSkeleton } from './ChannelRoi'
import { channelRoiQueryKey } from './useChannelRoi'
import './analytics.css'

const pipelineHealthQueryKey = 'dev-pipeline-health'
const captureActivityQueryKey = 'dev-push-batches'
const automatedPollsQueryKey = 'dev-ingest-runs'
const liveQueryKeys = [pipelineHealthQueryKey, captureActivityQueryKey, automatedPollsQueryKey]

type Row = DailyRow | TotalRow
type Segment = 'source' | 'city'
type RemovedSegment = Segment | 'reason'
const segments = [{ key: 'source', label: 'By Source' }, { key: 'city', label: 'By City' }] as const
const removedSegments = [{ key: 'source', label: 'By Source' }, { key: 'city', label: 'By City' }, { key: 'reason', label: 'By Reason' }] as const
const axisModes = [{ key: 'dual', label: 'Dual axis' }, { key: 'shared', label: 'Shared axis' }] as const
const units = [{ key: 'count', label: 'Count' }, { key: 'rate', label: 'Waste %' }] as const
const activityTabs = [{ key: 'capture', label: 'Capture Pushes' }, { key: 'polls', label: 'Automated Polls' }] as const
type ActivityTab = typeof activityTabs[number]['key']
const pollStatus: Record<PollRun['status'], string> = {
  ok: 'OK', partial: 'Partial', failed: 'Failed', blocked: 'Blocked', running: 'Running',
}
const engagementMetrics = ['sessions', 'page_view', 'listing_view', 'contact_click']
const net = (value: number) => `${value > 0 ? '+' : ''}${count(value)}`
const metricTotal = (rows: Row[], reason: string) => sumRows(rows.filter(row => row[3] === reason))
const ordered = (totals: Record<string, number>) =>
  Object.keys(totals).sort((a, b) => (totals[b] ?? 0) - (totals[a] ?? 0) || labelFor(a).localeCompare(labelFor(b)))

function useLegend(totals: Record<string, number>) {
  const [hidden, setHidden] = useState<string[]>([])
  const keys = ordered(totals)
  const display = keys.filter(key => !hidden.includes(key))
  const grandTotal = Object.values(totals).reduce((sum, value) => sum + value, 0)
  const chips = keys.length > 0 && <div className="analytics-legend" aria-label="Chart series">
    {keys.map(key => <button key={key} type="button" aria-pressed={display.includes(key)}
      onClick={() => setHidden(previous => previous.includes(key) ? previous.filter(value => value !== key) : [...previous, key])}>
      <i aria-hidden="true" style={{ backgroundColor: seriesColor(key) }} />
      <span>{labelFor(key)}</span><small>{count(totals[key] ?? 0)} · {pct(totals[key] ?? 0, grandTotal)}</small>
    </button>)}
  </div>
  return { display, chips }
}

function Toggle<T extends string>({ choices, selected, onChange, label }: {
  choices: readonly { key: T; label: string }[]; selected: T; onChange: (key: T) => void; label: string
}) {
  return <div className="analytics-toggle" role="group" aria-label={label}>
    {choices.map(({ key, label: text }) => <button key={key} type="button" aria-pressed={selected === key}
      onClick={() => onChange(key)}>{text}</button>)}
  </div>
}

function useClock() {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  return now
}

function Freshness({ timestamp }: { timestamp: string }) {
  const now = useClock()
  return <time className="analytics-freshness" dateTime={timestamp}
    title={new Date(timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', timeZoneName: 'short' })}>
    <i aria-hidden="true" />{snapshotFreshness(timestamp, now)}
  </time>
}

function Kpi({ label, value, detail }: { label: string; value: number; detail: string }) {
  return <div className="analytics-kpi"><dt>{label}</dt><dd>{count(value)}<small>{detail}</small></dd></div>
}

function Breakdown({ rows }: { rows: Row[] }) {
  const cities = ordered(groupRows(rows, 'city'))
  const sources = ordered(groupRows(rows, 'source'))
  const rowTotals = groupRows(rows, 'source')
  const columnTotals = groupRows(rows, 'city')
  const pairs = new Map<string, number>()
  for (const [, source, city, , value] of rows) {
    const key = JSON.stringify([source, city])
    pairs.set(key, (pairs.get(key) ?? 0) + value)
  }
  return <details className="analytics-breakdown">
    <summary>Source × City breakdown <strong>{count(sumRows(rows))}</strong></summary>
    <div className="analytics-table-scroll" tabIndex={0} role="region" aria-label="Source by city breakdown">
      <table>
        <thead><tr><th scope="col">Source</th>{cities.map(city => <th key={city} scope="col">{labelFor(city)}</th>)}
          <th scope="col">Total</th></tr></thead>
        <tbody>{sources.map(source => <tr key={source}>
          <th scope="row">{labelFor(source)}</th>
          {cities.map(city => <td key={city}>{count(pairs.get(JSON.stringify([source, city])) ?? 0)}</td>)}
          <td>{count(rowTotals[source] ?? 0)}</td>
        </tr>)}</tbody>
        <tfoot><tr><th scope="row">Total</th>{cities.map(city => <td key={city}>{count(columnTotals[city] ?? 0)}</td>)}
          <td>{count(sumRows(rows))}</td></tr></tfoot>
      </table>
    </div>
  </details>
}

type Timeline = { rows: DailyRow[]; totals: Row[]; buckets: ReturnType<typeof bucketDays> }
function InventoryTrend({ added, removed, buckets, liveNow }: {
  added: DailyRow[]; removed: DailyRow[]; buckets: Timeline['buckets']; liveNow: number
}) {
  const [axisMode, setAxisMode] = useState<'dual' | 'shared'>('dual')
  const [hidden, setHidden] = useState<string[]>([])
  const points = inventoryTrendPoints(added, removed, buckets, liveNow)
  const periodAdded = sumRows(added)
  const periodRemoved = sumRows(removed)
  const allSeries = [
    { key: 'total', axis: 'left' as const, summary: `${count(liveNow)} live` },
    { key: 'added', axis: 'right' as const, summary: `${count(periodAdded)} in chart` },
    { key: 'removed', axis: 'right' as const, summary: `${count(periodRemoved)} in chart` },
  ]
  const visible = allSeries.filter(item => !hidden.includes(item.key))
  return <Card title="Listings Trend"
    total={`${count(liveNow)} total live · +${count(periodAdded)} added · −${count(periodRemoved)} removed (incl. expired & churned)`}
    controls={<Toggle choices={axisModes} selected={axisMode} onChange={setAxisMode} label="Trend chart scale" />}>
    <MultiLineChart title="Total live, added, and removed listings over time" points={points}
      series={visible} dualAxis={axisMode === 'dual'} />
    <div className="analytics-legend" aria-label="Trend series">
      {allSeries.map(item => <button key={item.key} type="button" aria-pressed={!hidden.includes(item.key)}
        onClick={() => setHidden(previous => previous.includes(item.key)
          ? previous.filter(value => value !== item.key) : [...previous, item.key])}>
        <i aria-hidden="true" style={{ backgroundColor: seriesColor(item.key) }} />
        <span>{labelFor(item.key)}</span><small>{item.summary}</small>
      </button>)}
    </div>
    <p className="analytics-note">Removed includes all listings no longer on Explore (expired, taken, and unpublished).
      {axisMode === 'dual' && ' Left axis: Total live · Right axis: Added & Removed.'}</p>
  </Card>
}

function Added({ rows, totals, buckets }: Timeline) {
  const [group, setGroup] = useState<Segment>('source')
  const legend = useLegend(groupRows(totals, group))
  return <Card title="Listings Added / Day" total={`${count(sumRows(totals))} listings`}
    controls={<Toggle choices={segments} selected={group} onChange={setGroup} label="Group additions" />}>
    <StackedBarChart title="Listings added over time" points={seriesPoints(rows, buckets, group)} keys={legend.display} />
    {legend.chips}
    <Breakdown rows={totals} />
  </Card>
}

function Removed({ rows, totals, buckets, unknown }: Timeline & { unknown: number }) {
  const [group, setGroup] = useState<RemovedSegment>('source')
  const legend = useLegend(groupRows(totals, group))
  const sum = sumRows(totals)
  return <>
    <Card title="Listings Removed / Day" total={`${count(sum)} dated exits`}
      controls={<Toggle choices={removedSegments} selected={group} onChange={setGroup} label="Group removals" />}>
      <StackedBarChart title="Listings removed over time" points={seriesPoints(rows, buckets, group)} keys={legend.display} />
      {legend.chips}
      <Breakdown rows={totals} />
      {unknown > 0 && <p className="analytics-note">{count(unknown)} removals have no known date.</p>}
    </Card>
    <Card title="Ranked Source Churn" total={`${count(sum)} dated exits`}>
      <Churn rows={totals} />
    </Card>
  </>
}

function Churn({ rows }: { rows: Row[] }) {
  const legend = useLegend(groupRows(rows, 'reason'))
  const points = ordered(groupRows(rows, 'source')).map(key => ({
    key, label: labelFor(key), values: groupRows(rows.filter(row => row[1] === key), 'reason'),
  }))
  return <><HorizontalStackedBars title="Removal reasons by source" points={points} keys={legend.display} />{legend.chips}</>
}

function Waste({ rows, published, review, held }: { rows: Row[]; published: Row[]; review: TotalRow[]; held: number }) {
  const [group, setGroup] = useState<Segment>('source')
  const [unit, setUnit] = useState<'count' | 'rate'>('count')
  const waste = sumRows(rows)
  const successes = sumRows(published)
  const reviewCount = sumRows(review)
  const missing = metricTotal(review, 'source_link_missing')
  const reasons = groupRows(rows, 'reason')
  const legend = useLegend(reasons)
  const terminal = successes + waste
  const wastedByGroup = groupRows(rows, group)
  const passedByGroup = groupRows(published, group)
  const comparison = groupRows([...rows, ...published], group)
  const index = group === 'source' ? 1 : 2
  const points = ordered(comparison).map(key => {
    const grouping = groupRows(rows.filter(row => row[index] === key), 'reason')
    const outcomes = (wastedByGroup[key] ?? 0) + (passedByGroup[key] ?? 0)
    const values = unit === 'count' ? grouping :
      Object.fromEntries(Object.entries(grouping).map(([reason, value]) => [reason, percent(value, outcomes)]))
    return { key, label: labelFor(key), values }
  })
  if (unit === 'rate') points.sort((a, b) => {
    const wasteRate = (key: string) => percent(wastedByGroup[key] ?? 0, comparison[key] ?? 0)
    return wasteRate(b.key) - wasteRate(a.key)
  })
  return <div className="analytics-grid">
    <Card title="Ingest Funnel & Waste Reasons" total={`${count(terminal)} final ingest outcomes · ${pct(waste, terminal)} waste`}>
      <div className="analytics-funnel" aria-label={`${count(successes)} published, ${count(waste)} wasted`}>
        <span style={{ flexGrow: successes }} /><span style={{ flexGrow: waste }} />
      </div>
      <div className="analytics-funnel-labels"><span>Published <b>{count(successes)}</b></span><span>Wasted <b>{count(waste)}</b></span></div>
      <div className="analytics-table-scroll">
        <table>
          <thead><tr><th scope="col">Waste reason</th><th scope="col">Count</th><th scope="col">Share</th></tr></thead>
          <tbody>{ordered(reasons).map(reason => <tr key={reason}>
            <th scope="row"><i className="analytics-swatch" style={{ backgroundColor: seriesColor(reason) }} />{labelFor(reason)}</th>
            <td>{count(reasons[reason] ?? 0)}</td><td>{pct(reasons[reason] ?? 0, waste)}</td>
          </tr>)}</tbody>
          <tfoot><tr><th scope="row">Total wasted</th><td>{count(waste)}</td><td>{pct(waste, waste)}</td></tr></tfoot>
        </table>
      </div>
      <p className="analytics-note"><b>In review</b> {count(reviewCount)}
        {missing > 0 && ` · ${count(missing)} missing a source link`}
        {held > 0 && <> · <b>On hold</b> {count(held)} awaiting a Facebook source link</>}</p>
    </Card>
    <Card title="Waste by Source or City" total={`${count(waste)} wasted · ${pct(waste, terminal)} of final content outcomes`}
      controls={<div className="analytics-chart-controls">
        <Toggle choices={segments} selected={group} onChange={setGroup} label="Group waste" />
        <Toggle choices={units} selected={unit} onChange={setUnit} label="Waste units" />
      </div>}>
      <HorizontalStackedBars title="Terminal waste by segment" points={points} keys={legend.display} rate={unit === 'rate'} />
      {legend.chips}
    </Card>
  </div>
}

function Signups({ rows, buckets, total }: { rows: DailyRow[]; buckets: Timeline['buckets']; total: number }) {
  const [showLine, setShowLine] = useState(true)
  const points = seriesPoints(rows.map(([day, source, city, , value]): DailyRow => [day, source, city, 'signups', value]),
    buckets, 'reason')
  const period = sumRows(rows)
  const cumulative = points.reduce<number[]>((line, point) => {
    line.push((line.at(-1) ?? Math.max(0, total - period)) + (point.values.signups ?? 0))
    return line
  }, [])
  const legend = useLegend({ signups: period })
  return <Card title="User Signups" total={`${count(period)} signups in chart · ${count(total)} users all time · sitewide`}
    controls={<button type="button" className="analytics-button" aria-pressed={showLine}
      onClick={() => setShowLine(value => !value)}>Cumulative total</button>}>
    <ComboBarLineChart title="User signups over time" points={points} keys={legend.display}
      line={showLine ? { label: 'Cumulative users', values: cumulative, separateAxis: true } : undefined} />
    {legend.chips}
  </Card>
}

function Engagement({ rows, totals, buckets, sessions, archived, archivedAll }: {
  rows: DailyRow[]; totals: Row[]; buckets: Timeline['buckets']; sessions: number; archived: number; archivedAll: number
}) {
  const eventRows = rows.filter(row => row[3] !== 'sessions')
  const legend = useLegend(groupRows(totals.filter(row => row[3] !== 'sessions'), 'reason'))
  return <details className="analytics-card analytics-engagement">
    <summary><span>Product Engagement</span> <strong>{count(sessions)} distinct sessions</strong></summary>
    <ErrorBoundary variant="inline" message="Could not display product engagement.">
      <div className="analytics-engagement-body">
        <p className="analytics-note">Sitewide activity · sessions are deduplicated across the selected period.</p>
        <dl className="analytics-engagement-stats">{engagementMetrics.map(key => <div key={key}>
          <dt>{labelFor(key)}</dt><dd>{count(key === 'sessions' ? sessions : metricTotal(totals, key))}</dd>
        </div>)}</dl>
        <StackedBarChart title="Sitewide engagement events over time" points={seriesPoints(eventRows, buckets, 'reason')}
          keys={legend.display} />
        {legend.chips}
        <div className="analytics-archive"><div><h3>Bengaluru Archive</h3><p>Archived, not live</p></div>
          <p><b>{count(archived)}</b> in scope · {count(archivedAll)} all time</p></div>
      </div>
    </ErrorBoundary>
  </details>
}

function PipelineHealthAlerts({ userId }: { userId: string | undefined }) {
  const now = useClock()
  const query = useQuery({
    queryKey: [pipelineHealthQueryKey, userId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('dev_pipeline_health').abortSignal(signal)
      if (error) throw error
      return data as PipelineHealth
    },
    enabled: !!userId && !!supabase,
    staleTime: 30_000,
    refetchInterval: 120_000,
    retry: false,
  })

  const alerts = pipelineAlerts(query.data)
  if (alerts.length === 0 && !query.isError) return null

  return <section className="analytics-health" aria-labelledby="analytics-health-heading">
    <h2 id="analytics-health-heading">Pipeline Health Alerts</h2>
    {query.isError && <ErrorState size="inline" kind="load"
      title={query.data ? 'Could not refresh pipeline health.' : 'Could not load pipeline health.'}
      description={query.data ? 'Showing the last update.' : undefined}
      onRetry={() => void query.refetch()} retrying={query.isFetching} />}
    {alerts.length > 0 && <ul className="analytics-health-list" role="list">
      {alerts.map(alert => <li key={alert.id} className="analytics-health-row">
        <span>{alert.timestamp ? <time dateTime={alert.timestamp} title={captureTime(alert.timestamp)}>
          {relativeCaptureTime(alert.timestamp, now)}
        </time> : '—'}</span>
        <span className="analytics-health-dot" role="img" aria-label={alert.severity} data-critical={alert.severity === 'Critical'} />
        <span className="analytics-health-message"><strong>{alert.title}</strong>{' — '}{alert.detail}</span>
      </li>)}
    </ul>}
  </section>
}

function useCaptureActivity(userId: string | undefined) {
  return useQuery({
    queryKey: [captureActivityQueryKey, userId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('dev_recent_push_batches', { p_limit: 25 }).abortSignal(signal)
      if (error) throw error
      return data as CaptureActivity
    },
    enabled: !!userId && !!supabase,
    staleTime: 15_000,
    refetchInterval: 60_000,
    retry: false,
  })
}

function useAutomatedPolls(userId: string | undefined) {
  return useQuery({
    queryKey: [automatedPollsQueryKey, userId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('dev_recent_ingest_runs', { p_limit: 30 }).abortSignal(signal)
      if (error) throw error
      return data as PollActivity
    },
    enabled: !!userId && !!supabase,
    staleTime: 30_000,
    refetchInterval: 120_000,
    retry: false,
  })
}

type ActivityQueries = {
  captureQuery: ReturnType<typeof useCaptureActivity>
  pollQuery: ReturnType<typeof useAutomatedPolls>
}

function CaptureCells({ row, photosAttached }: { row: CaptureCounts; photosAttached?: number }) {
  const missingAttachments = row.published > 0 && row.with_photos > 0 && photosAttached === 0
  return <>
    <td><strong>{count(row.received)}</strong>
      <small>{count(row.enqueued)} new · {count(row.duplicates)} dupes · {count(row.rejected)} rejected</small>
    </td>
    <td>{count(row.with_links)} ({pct(row.with_links, row.received)})</td>
    <td>
      <span title="Captures with incoming photos">{count(row.with_photos)}{typeof photosAttached === 'number' && ' captured'}</span>
      {typeof photosAttached === 'number' && <small className="analytics-photo-attached"
        data-warning={missingAttachments} title="Photos attached to published listings">{count(photosAttached)} attached</small>}
    </td>
    <td><span className="analytics-push-status" data-draining={row.pending > 0}>
      {row.pending > 0 ? `Draining (${count(row.pending)} left)` : 'Done'}
    </span></td>
    <td><div className="analytics-push-outcomes">
      <span><strong>{count(row.published)}</strong> Published</span>
      <span><strong>{count(row.queued)}</strong> In /curator</span>
      {(row.held ?? 0) > 0 && <span><strong>{count(row.held ?? 0)}</strong> Awaiting link</span>}
      <span><strong>{count(row.wasted)}</strong> Wasted</span>
      <span><strong>{count(row.failed)}</strong> Failed / retryable</span>
    </div></td>
  </>
}

function CaptureTable({ data, source, now }: { data: CaptureActivity; source: string; now: number }) {
  const batches = data.batches.filter(batch => !source || captureSource(batch.platform) === source)
  if (!batches.length) return <p className="analytics-empty">
    {source ? 'No recent pushes for this source.' : 'No capture pushes yet.'}
  </p>

  return <div className="analytics-table-scroll analytics-push-table" tabIndex={0} role="region"
    aria-label="Capture push history">
    <table>
      <thead><tr>{['Time (IST)', 'Source', 'Sent', 'Links', 'Photos', 'Status', 'Outcomes'].map(label =>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{batches.map(batch => {
        const platform = captureSource(batch.platform)
        const sourceLabel = platform === 'channel' ? 'WhatsApp Channel' : labelFor(platform)
        return <tr key={batch.id}>
          <th scope="row"><time dateTime={batch.pushed_at} title={captureTime(batch.pushed_at)}>
            {relativeCaptureTime(batch.pushed_at, now)}
          </time>{batch.backfilled && <small title="Estimated from historical capture times">Approx.</small>}</th>
          <td><span className="analytics-push-source"><i className="analytics-swatch" aria-hidden="true"
            style={{ backgroundColor: seriesColor(platform) }} />{sourceLabel}</span>
            <small className="analytics-push-chip">{[batch.source_handle, batch.sort].filter(Boolean).join(' · ')}</small>
          </td>
          <CaptureCells row={batch} photosAttached={batch.photos_attached} />
        </tr>
      })}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{count(batches.length)} pushes</td>
        <CaptureCells row={totalCaptureCounts(batches)} /></tr></tfoot>
    </table>
  </div>
}

function PollCells({ run }: { run: PollCounts }) {
  return <>
    <td><strong>{count(run.fetched_items)}</strong> fetched
      <small>{count(run.new_items)} new · {count(run.dup_items)} dupes · {count(run.skipped_items)} skipped</small>
    </td>
    <td><div className="analytics-poll-outcomes">
      <span><strong>{count(run.published)}</strong> Published</span>
      <span><strong>{count(run.queued)}</strong> In /curator</span>
      <span><strong>{count(run.wasted)}</strong> Wasted</span>
      <span><strong>{count(run.failed ?? 0)}</strong> Failed / retryable</span>
    </div></td>
  </>
}

function PollTable({ data, source, now }: { data: PollActivity; source: string; now: number }) {
  const runs = data.runs.filter(run => !source || run.source === source)
  if (!runs.length) return <p className="analytics-empty">
    {source ? 'No recent polls for this source.' : 'No automated polls yet.'}
  </p>

  return <div className="analytics-table-scroll analytics-push-table analytics-poll-table" tabIndex={0} role="region"
    aria-label="Automated poll history">
    <table>
      <thead><tr>{['Time (IST)', 'Source', 'Status', 'Items', 'Outcomes', 'Duration'].map(label =>
        <th key={label} scope="col">{label}</th>)}</tr></thead>
      <tbody>{runs.map(run => <tr key={run.id}>
        <th scope="row"><time dateTime={run.started_at} title={captureTime(run.started_at)}>
          {relativeCaptureTime(run.started_at, now)}
        </time></th>
        <td><span className="analytics-push-source"><i className="analytics-swatch" aria-hidden="true"
          style={{ backgroundColor: seriesColor(run.source) }} />{labelFor(run.source)}</span>
          <small className="analytics-push-chip" title={run.label}>{run.handle}</small>
        </td>
        <td><span className="analytics-push-status" data-status={run.status} title={run.error ?? undefined}>
          {pollStatus[run.status]}
        </span></td>
        <PollCells run={run} />
        <td>{pollDuration(run.duration_ms)}</td>
      </tr>)}</tbody>
      <tfoot><tr><th scope="row">Total</th><td>{count(runs.length)} polls</td><td />
        <PollCells run={totalPollCounts(runs)} /><td />
      </tr></tfoot>
    </table>
  </div>
}

type ActivitySelection = { tab: ActivityTab; setTab: (tab: ActivityTab) => void }

function RecentActivity({ captureQuery, pollQuery, tab, setTab, source = '' }: ActivityQueries & ActivitySelection & { source?: string }) {
  const now = useClock()
  const refreshLock = useRef(false)
  const [refreshingTab, setRefreshingTab] = useState<ActivityTab | null>(null)
  const query = tab === 'capture' ? captureQuery : pollQuery
  const activityName = tab === 'capture' ? 'capture pushes' : 'automated polls'
  const manualRefreshing = refreshingTab === tab
  const fetchedAt = query.data?.fetched_at
  const freshness = fetchedAt ? relativeCaptureTime(fetchedAt, now) : ''
  const status = query.isError ? (fetchedAt ? `Last updated ${freshness}` : 'Live updates unavailable')
    : freshness ? `Live · updated ${freshness}` : `Loading ${activityName}…`

  async function refresh() {
    if (refreshLock.current || query.isFetching) return
    refreshLock.current = true
    setRefreshingTab(tab)
    try {
      await query.refetch({ cancelRefetch: false })
    } finally {
      refreshLock.current = false
      setRefreshingTab(null)
    }
  }

  return <Card title="Recent Activity" total={status} controls={
    <div className="analytics-activity-controls">
      <Toggle choices={activityTabs} selected={tab} onChange={setTab} label="Recent activity type" />
      <button type="button" className="analytics-button" aria-disabled={refreshingTab !== null || undefined}
        onClick={() => { void refresh() }}>
        {manualRefreshing ? 'Refreshing…' : query.isError ? 'Try again' : 'Refresh'}
      </button>
    </div>
  }>
    {manualRefreshing && <div className="analytics-push-progress" role="status" aria-label={`Refreshing ${activityName}`} />}
    {query.isError && <ErrorState size="inline" kind="load"
      title={query.data ? `Could not refresh ${activityName}.` : `Could not load ${activityName}.`}
      description={query.data ? 'Showing the last update.' : undefined} />}
    {tab === 'capture' && captureQuery.data && <CaptureTable data={captureQuery.data} source={source} now={now} />}
    {tab === 'polls' && pollQuery.data && <PollTable data={pollQuery.data} source={source} now={now} />}
  </Card>
}

function DashboardContent({ snapshot, captureQuery, pollQuery, tab, setTab }:
  ActivityQueries & ActivitySelection & { snapshot: Snapshot }) {
  const [params, setParams] = useSearchParams()
  const requestedRange = params.get('range') ?? ''
  const range: Range = ranges.find(value => value === requestedRange) ?? '30d'
  const liveRows = snapshotMetric(snapshot, 'live')
  const listingCities = [...new Set([
    ...cityConfigs.map(({ slug }) => slug),
    ...liveRows.map(row => row[2]).filter(Boolean),
  ])]
  const cityOptions = [...new Set([...snapshot.dimensions.cities, ...listingCities])].sort()
  const requestedCity = params.get('city')
  const city = requestedCity && cityOptions.includes(requestedCity) ? requestedCity : findCity(requestedCity)?.slug ?? ''
  const sources = [...new Set([...snapshot.dimensions.sources,
    ...(captureQuery.data?.batches ?? []).map(batch => captureSource(batch.platform))
      .filter(platform => ['facebook', 'reddit', 'channel'].includes(platform)),
    ...(pollQuery.data?.runs ?? []).map(run => run.source),
  ])]
  const source = sources.find(value => value === params.get('source')) ?? ''
  const scope = { city, source }
  const addedBuckets = bucketDays(snapshot.as_of_day, range)
  const buckets = bucketDays(snapshot.as_of_day, range, false)
  const rowsFor = (metric: Metric, sitewide = false) => {
    const rows = dailyMetric(snapshot, metric)
    return inBuckets(sitewide ? rows : filterRows(rows, scope), buckets)
  }
  const allFor = (metric: SnapshotMetric, sitewide = false) => {
    const rows = snapshotMetric(snapshot, metric)
    return sitewide ? rows : filterRows(rows, scope)
  }
  const totalsFor = (metric: Metric, sitewide = false) => range === 'all' ? allFor(metric, sitewide) : rowsFor(metric, sitewide)
  const sourceScope = { city: '', source }
  const sourceLiveRows = filterRows(liveRows, sourceScope)
  const sourceLiveCount = sumRows(sourceLiveRows)
  const liveByCity = groupRows(sourceLiveRows, 'city')
  for (const slug of listingCities) liveByCity[slug] ??= 0
  const rankedListingCities = ordered(liveByCity).filter(slug => slug !== '')
  const liveCount = city ? liveByCity[city] ?? 0 : sourceLiveCount
  const addedByCity = groupRows(filterRows<Row>(totalsFor('added', true), sourceScope), 'city')
  const removedByCity = groupRows(filterRows<Row>(totalsFor('removed', true), sourceScope), 'city')
  const added = totalsFor('added')
  const removed = totalsFor('removed')
  const wasted = totalsFor('wasted')
  const ingested = totalsFor('ingest_published')
  const addedCount = sumRows(added)
  const removedCount = sumRows(removed)
  const wasteCount = sumRows(wasted)
  const failureCount = sumRows(totalsFor('failed'))
  const wasteRate = pct(wasteCount, wasteCount + sumRows(ingested))
  const review = allFor('review')
  const signups = sumRows(totalsFor('signups', true))
  const formattedDays = range === '7d' ? 7 : range === '30d' ? 30 : 90
  const compactChart = range === '90d' || range === 'all'
  const averageDays = range === 'all' ? trackedDays(snapshot.as_of_day, [...allFor('added'), ...allFor('removed')]) : formattedDays

  function change(key: string, value: string) {
    const next = new URLSearchParams(window.location.search)
    if (!value || (key === 'range' && value === '30d')) next.delete(key)
    else next.set(key, value)
    setParams(next, { preventScrollReset: true })
  }

  return <>
    <div className="analytics-filters" aria-label="Analytics filters">
      <Toggle choices={ranges.map(key => ({ key, label: key === 'all' ? 'All' : key }))} selected={range}
        onChange={value => change('range', value)} label="Date range" />
      <label>City<select aria-label="City" value={city} onChange={event => change('city', event.target.value)}>
        <option value="">All cities</option>
        {cityOptions.map(key => <option value={key} key={key}>{labelFor(key)}</option>)}
      </select></label>
      <label>Source<select aria-label="Source" value={source} onChange={event => change('source', event.target.value)}>
        <option value="">All sources</option>
        {sources.map(key => <option value={key} key={key}>{labelFor(key)}</option>)}
      </select></label>
      <button type="button" className="analytics-clear" onClick={() => setParams({}, { preventScrollReset: true })}>Clear</button>
      <p className="analytics-scope" aria-live="polite">{range === 'all' ? 'All time' : `Last ${formattedDays} days`} ·
        {' '}{city ? labelFor(city) : 'All cities'} · {source ? labelFor(source) : 'All sources'}</p>
    </div>
    <dl className="analytics-kpis">
      <Kpi label="Live Listings" value={liveCount} detail={`${net(addedCount - removedCount)} net in scope`} />
      <Kpi label="Added" value={addedCount} detail={`${count(sumRows(allFor('added')))} all time`} />
      <Kpi label="Removed" value={removedCount} detail={`${(removedCount / averageDays).toFixed(1)} / day in scope`} />
      <Kpi label="Wasted" value={wasteCount} detail={`${wasteRate} waste · ${count(sumRows(review))} in review`} />
      <Kpi label="Failed / retryable" value={failureCount} detail="Ingest system failures" />
      <Kpi label="Users" value={snapshot.totals.signups} detail={`+${count(signups)} in period · sitewide`} />
    </dl>
    <div className="analytics-city-listings" role="group" aria-label="Live listings by city">
      {rankedListingCities.map(slug => {
        const live = liveByCity[slug] ?? 0
        const netChange = (addedByCity[slug] ?? 0) - (removedByCity[slug] ?? 0)
        return <button key={slug} type="button" className="analytics-city-card"
          aria-pressed={city === slug} onClick={() => change('city', city === slug ? '' : slug)}>
          <span className="analytics-city-name">{labelFor(slug)}</span>
          <span className="analytics-city-value">{count(live)}</span>
          <small>{pct(live, sourceLiveCount)} of live · {net(netChange)} net</small>
        </button>
      })}
    </div>
    {failureCount > 0 && <p className="analytics-failure-note" role="status">
      Some posts could not be processed. Check recent ingest activity for failures.
    </p>}
    <div className="analytics-push-card">
      <RecentActivity captureQuery={captureQuery} pollQuery={pollQuery} tab={tab} setTab={setTab} source={source} />
    </div>
    <ChannelRoi asOf={snapshot.as_of_day} range={range} city={city} source={source} />
    {compactChart && <p className="analytics-chart-window">{range === 'all'
      ? 'Timeline charts show the latest 90 days. Period totals and breakdowns cover all time.'
      : 'Listings Added and Removed use weekly buckets.'}</p>}
    <div className="analytics-sections">
      <ErrorBoundary variant="inline" resetKey={params.toString()}><InventoryTrend added={rowsFor('added')} removed={rowsFor('removed')}
        buckets={buckets} liveNow={liveCount} /></ErrorBoundary>
      <ErrorBoundary variant="inline" resetKey={params.toString()}><Added rows={rowsFor('added')} totals={added} buckets={addedBuckets} /></ErrorBoundary>
      <ErrorBoundary variant="inline" resetKey={params.toString()}><Removed rows={rowsFor('removed')} totals={removed}
        buckets={addedBuckets} unknown={sumRows(allFor('date_unknown_removals'))} /></ErrorBoundary>
      <ErrorBoundary variant="inline" resetKey={params.toString()}><Waste rows={wasted} published={ingested} review={review} held={sumRows(allFor('hold'))} /></ErrorBoundary>
      <ErrorBoundary variant="inline" resetKey={params.toString()}><Signups rows={rowsFor('signups', true)}
        buckets={buckets} total={snapshot.totals.signups} /></ErrorBoundary>
      <ErrorBoundary variant="inline" resetKey={params.toString()}><Engagement rows={rowsFor('traffic', true)}
        totals={totalsFor('traffic', true)} buckets={buckets} sessions={snapshot.period_sessions[range]}
        archived={sumRows(totalsFor('archived'))} archivedAll={sumRows(allFor('archived'))} /></ErrorBoundary>
    </div>
  </>
}

function DashboardSkeleton({ activity }: { activity: ReactNode }) {
  return <>
    <LoadingStatus>Loading analytics snapshot…</LoadingStatus>
    <div aria-busy="true">
      <div className="analytics-filters skel-wave" aria-hidden="true"><Bone w="min(410px, 80%)" kind="pill" /></div>
      <div className="analytics-kpis"><Repeat n={6}><div className="analytics-kpi skel-wave" aria-hidden="true">
        <span><Bone w="60%" /></span><div className="skel-kpi-value"><Bone w="52%" /></div><small><Bone w="72%" /></small>
      </div></Repeat></div>
      <div className="analytics-city-listings" aria-hidden="true">
        <Repeat n={cityConfigs.length}><div className="analytics-city-card skel-wave">
          <span className="analytics-city-name"><Bone w="50%" /></span>
          <span className="analytics-city-value"><Bone w="44%" /></span>
          <small><Bone w="84%" /></small>
        </div></Repeat>
      </div>
    </div>
    {activity}
    <div aria-busy="true">
      <div className="analytics-push-card"><div className="analytics-card">
        <header className="analytics-card-head" aria-hidden="true"><h2><Bone w="110px" /></h2></header>
        <ChannelRoiSkeleton />
      </div></div>
      <div className="analytics-sections"><Repeat n={3}><div className="analytics-card skel-wave" aria-hidden="true">
        <header className="analytics-card-head"><h2><Bone w="145px" /></h2></header>
        <div className="skel-chart skel-fill" />
      </div></Repeat></div>
    </div>
  </>
}

export default function Dashboard() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<ActivityTab>('capture')
  const [refreshing, setRefreshing] = useState(false)
  const [refreshError, setRefreshError] = useState<string | null>(null)
  const refreshLock = useRef(false)
  const captureQuery = useCaptureActivity(user?.id)
  const pollQuery = useAutomatedPolls(user?.id)
  const snapshotKey = ['dev-analytics', user?.id]
  const query = useQuery({
    queryKey: snapshotKey,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('dev_analytics').abortSignal(signal)
      if (error) throw error
      return data as Snapshot | null
    },
    enabled: !!user && !!supabase,
    staleTime: entry => nextRefresh(entry.state.dataUpdatedAt) - entry.state.dataUpdatedAt,
    refetchInterval: () => {
      const now = Date.now()
      return nextRefresh(now) - now
    },
    refetchOnWindowFocus: true,
    retry: false,
  })

  async function refreshData() {
    if (refreshLock.current || !user || !supabase) return
    refreshLock.current = true
    setRefreshing(true)
    setRefreshError(null)
    let section = 'analytics data'
    try {
      const { data, error } = await supabase.rpc('dev_refresh_analytics')
      if (error || !data) throw error ?? new Error('Refresh returned no analytics snapshot')

      const liveQueries = liveQueryKeys.map(key => ({ queryKey: [key, user.id], exact: true }))
      await Promise.all([
        queryClient.cancelQueries({ queryKey: snapshotKey, exact: true }),
        ...liveQueries.map(filters => queryClient.cancelQueries(filters)),
      ])
      queryClient.setQueryData<Snapshot>(snapshotKey, data)
      await Promise.all(liveQueries.map(filters => queryClient.invalidateQueries(filters)))

      section = 'Channel ROI'
      const roiKey = [channelRoiQueryKey, user.id]
      let roi = await supabase.rpc('dev_refresh_channel_roi')
      // Older servers refresh both snapshots in the first RPC.
      if (roi.error?.code === 'PGRST202') roi = await supabase.rpc('dev_channel_roi')
      if (roi.error || !roi.data) throw roi.error ?? new Error('Refresh returned no Channel ROI snapshot')
      await queryClient.cancelQueries({ queryKey: roiKey, exact: true })
      queryClient.setQueryData(roiKey, roi.data)
    } catch {
      setRefreshError(`Could not refresh ${section}.`)
    } finally {
      refreshLock.current = false
      setRefreshing(false)
    }
  }

  const activity = <div className="analytics-push-card">
    <RecentActivity captureQuery={captureQuery} pollQuery={pollQuery} tab={tab} setTab={setTab} />
  </div>
  return <div className="analytics-page">
    <Navbar surface="app" />
    <main className="analytics-rail">
      {query.isError && <div style={{ marginBottom: 16 }}>
        <ErrorState size={query.data ? 'inline' : 'panel'} kind="load"
          title={query.data ? 'Could not refresh the analytics snapshot.' : 'Could not load the analytics snapshot.'}
          description={query.data ? 'Showing cached data.' : undefined}
          onRetry={() => void query.refetch()} retryLabel="Try again" retrying={query.isFetching} />
      </div>}
      <header className="analytics-heading">
        <div><p className="analytics-eyebrow">Dev · Analytics</p><h1>Analytics</h1></div>
        <div className="analytics-heading-actions">
          {query.data && <Freshness timestamp={query.data.generated_at} />}
          <button type="button" className="analytics-button" onClick={() => void refreshData()}
            disabled={refreshing || !user || !supabase} aria-busy={refreshing || undefined}>
            {refreshing ? 'Refreshing…' : 'Refresh data'}
          </button>
        </div>
      </header>
      {refreshError && <div className="analytics-refresh-error">
        <ErrorState size="inline" kind="inline" title={refreshError}
          description="Select Refresh data to try again." />
      </div>}
      <PipelineHealthAlerts userId={user?.id} />
      {query.data && <DashboardContent snapshot={query.data} captureQuery={captureQuery} pollQuery={pollQuery} tab={tab} setTab={setTab} />}
      {query.isSuccess && !query.data && <p className="analytics-note">The first analytics snapshot is pending.</p>}
      {query.isPending ? <DashboardSkeleton activity={activity} /> : !query.data && activity}
      {!query.data && !query.isPending && <ChannelRoi
        asOf={new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date())} range="30d" city="" source="" />}
    </main>
  </div>
}
