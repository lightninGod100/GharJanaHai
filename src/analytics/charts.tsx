import { useEffect, useRef, useState } from 'react'
import { bucketLabel, chartTicks, count, labelFor, stackSegments, type Point } from './model'

const colors = [
  '#39725e', '#92502f', '#416487', '#855070', '#806415',
  '#456b73', '#725a42', '#6b5288', '#565f34', '#a34440', '#526066',
]
const colorKeys = [
  'reddit', 'facebook', 'telegram', 'magicbricks', 'rentmeup',
  'channel', 'nextflat', 'flatmate', 'nobroker', 'expired', 'direct',
]
const reasonColors: Record<string, string> = {
  expired: '#806415', taken: '#39725e', unpublished: '#92502f', duplicate: '#416487',
  skipped_prefilter: '#725a42', rejected_intent: '#855070', failed: '#a34440',
  incomplete: '#456b73', dismissed: '#6b5288', expired_before_publish: '#565f34',
}
export function seriesColor(key: string) {
  const fixed = reasonColors[key]
  if (fixed) return fixed
  const index = colorKeys.indexOf(key)
  const hash = [...key].reduce((value, letter) => value * 31 + letter.charCodeAt(0) >>> 0, 0)
  return colors[index >= 0 ? index : hash % colors.length] ?? colors[0]
}

const axisNumber = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 })
const lineColor = '#26364f'
type Inspection = { key: string; label: string; x: number; y: number; values: [string, string][] }

function useChart() {
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(320)
  const [inspection, setInspection] = useState<Inspection | null>(null)
  useEffect(() => {
    const element = root.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => {
      if (entry && entry.contentRect.width > 0) setWidth(Math.floor(entry.contentRect.width))
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  return { root, width, inspection, setInspection }
}

function targets(data: Inspection, inspect: (value: Inspection | null) => void) {
  return {
    role: 'button',
    tabIndex: 0,
    'aria-label': [data.label, ...data.values.map(([key, value]) => `${key}: ${value}`)].join(', '),
    onFocus: () => inspect(data),
    onBlur: () => { if (window.matchMedia('(hover: hover)').matches) inspect(null) },
    onPointerEnter: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') inspect(data) },
    onPointerLeave: (event: React.PointerEvent) => { if (event.pointerType === 'mouse') inspect(null) },
    onClick: () => inspect(data),
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Escape') inspect(null)
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        inspect(data)
      }
    },
  }
}

function ChartReadout({ inspection, width }: { inspection: Inspection | null; width: number }) {
  return <div
    className={`analytics-readout${inspection ? ' is-active' : ''}`}
    style={inspection ? { left: Math.max(0, Math.min(inspection.x + 10, width - 185)), top: inspection.y } : undefined}
    role="status"
  >
    {inspection ? <><strong>{inspection.label}</strong>
      {inspection.values.map(([label, value]) => <span key={label}>{label}: {value}</span>)}</> : 'Tap a bar to inspect its values.'}
  </div>
}

type VerticalProps = {
  title: string
  points: Point[]
  keys: string[]
  line?: { label: string; values: number[]; separateAxis?: boolean }
}

export function StackedBarChart(props: Omit<VerticalProps, 'line'>) {
  return <VerticalChart {...props} />
}

export function ComboBarLineChart(props: VerticalProps) {
  return <VerticalChart {...props} />
}

function VerticalChart({ title, points, keys, line }: VerticalProps) {
  const { root, width, inspection, setInspection } = useChart()
  const height = width < 500 ? 208 : 250
  const left = 36
  const right = width - (line?.separateAxis ? 38 : 10)
  const top = 12
  const bottom = height - 27
  const column = (right - left) / Math.max(1, points.length)
  const barWidth = Math.min(40, Math.max(2, column * .7))
  const stacks = points.map(point => stackSegments(point.values, keys))
  const barMax = Math.max(0, ...stacks.map(stack => stack.at(-1)?.end ?? 0))
  const sharesAxis = line && !line.separateAxis
  const ticks = chartTicks(
    sharesAxis ? Math.min(0, ...line.values) : 0,
    sharesAxis ? Math.max(barMax, ...line.values) : barMax,
  )
  const lineTicks = line?.separateAxis ? chartTicks(0, Math.max(0, ...line.values)) : ticks
  const toY = (value: number, marks: number[]) => {
    const min = marks[0] ?? 0
    const max = marks.at(-1) ?? 1
    return bottom - (value - min) / (max - min) * (bottom - top)
  }
  const x = (index: number) => left + column * (index + .5)
  const labelEvery = Math.ceil(points.length / Math.max(2, Math.floor((right - left) / 55)))
  const active = points.some(point => point.key === inspection?.key) ? inspection : null
  return <div className="analytics-chart" ref={root}>
    <svg viewBox={`0 0 ${width} ${height}`} width={width} height={height} role="group" aria-label={title}>
      {ticks.map(tick => <g key={tick} className="analytics-axis">
        <line x1={left} x2={right} y1={toY(tick, ticks)} y2={toY(tick, ticks)} data-baseline={tick === 0} />
        <text x={left - 7} y={toY(tick, ticks)} textAnchor="end" dominantBaseline="middle">{axisNumber.format(tick)}</text>
      </g>)}
      {line?.separateAxis && lineTicks.map(tick => <text className="analytics-axis" key={tick} x={right + 6}
        y={toY(tick, lineTicks)} dominantBaseline="middle">{axisNumber.format(tick)}</text>)}
      {points.map((point, index) => <g key={point.key}>
        {index % labelEvery === 0 && <text className="analytics-axis" x={x(index)} y={height - 7}
          textAnchor="middle">{bucketLabel(point.key)}</text>}
        {stacks[index]?.map(({ key, start, end }) => <rect key={key} x={x(index) - barWidth / 2}
          y={toY(end, ticks)} width={barWidth} height={toY(start, ticks) - toY(end, ticks)} fill={seriesColor(key)} />)}
      </g>)}
      {line && <polyline points={line.values.map((value, index) => `${x(index)},${toY(value, lineTicks)}`).join(' ')}
        fill="none" stroke={lineColor} strokeWidth="2" strokeLinejoin="round" />}
      {line && points.length === 1 && <circle cx={x(0)} cy={toY(line.values[0] ?? 0, lineTicks)} r="3" fill={lineColor} />}
      {points.map((point, index) => {
        const values: Inspection['values'] = keys.map(key => [labelFor(key), count(point.values[key] ?? 0)])
        if (line) values.push([line.label, count(line.values[index] ?? 0)])
        if (!values.length) values.push(['Total', '0'])
        return <rect className="analytics-chart-target" key={point.key} x={left + column * index} y={top}
          width={column} height={bottom - top} data-active={active?.key === point.key}
          {...targets({ key: point.key, label: point.label, values, x: x(index), y: top }, setInspection)} />
      })}
    </svg>
    <ChartReadout inspection={active} width={width} />
  </div>
}

export function HorizontalStackedBars({ title, points, keys, rate = false }: {
  title: string; points: Point[]; keys: string[]; rate?: boolean
}) {
  const { root, width, inspection, setInspection } = useChart()
  const rowHeight = 39
  const barStart = width < 450 ? 88 : 106
  const barWidth = Math.max(20, width - barStart - 55)
  const stacks = points.map(point => stackSegments(point.values, keys))
  const max = rate ? 100 : Math.max(1, ...stacks.map(stack => stack.at(-1)?.end ?? 0))
  const active = points.some(point => point.key === inspection?.key) ? inspection : null
  const display = (value: number) => rate ? `${Math.round(value)}%` : count(value)
  return <div className="analytics-chart" ref={root}>
    {points.length === 0 ? <p className="analytics-empty">No activity in this scope.</p> :
      <svg viewBox={`0 0 ${width} ${rowHeight * points.length}`} width={width} height={rowHeight * points.length}
      role="group" aria-label={title}>
      {points.map((point, index) => {
        const y = index * rowHeight
        const stack = stacks[index] ?? []
        const total = stack.at(-1)?.end ?? 0
        const values: Inspection['values'] = keys.map(key => [labelFor(key), display(point.values[key] ?? 0)])
        return <g key={point.key}>
          <text className="analytics-axis" x="2" y={y + 19} dominantBaseline="middle">{point.label}</text>
          <rect x={barStart} y={y + 11} width={barWidth} height="16" rx="2" fill="#efede4" />
          {stack.map(({ key, start, end }) => <rect key={key} x={barStart + start / max * barWidth} y={y + 11}
            width={(end - start) / max * barWidth} height="16" fill={seriesColor(key)} />)}
          <text className="analytics-axis" textAnchor="end" x={width - 3} y={y + 19} dominantBaseline="middle">{display(total)}</text>
          <rect className="analytics-chart-target" x="0" y={y} width={width} height={rowHeight}
            data-active={active?.key === point.key}
            {...targets({ key: point.key, label: point.label, values, x: barStart, y }, setInspection)} />
        </g>
      })}
    </svg>}
    {points.length > 0 && <ChartReadout inspection={active} width={width} />}
  </div>
}
