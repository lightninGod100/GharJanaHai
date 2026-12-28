import type { ReactNode } from 'react'
import { Link, type LinkProps } from 'react-router-dom'
import { ErrorArtwork, errorIcons, type ErrorIllustration } from './ErrorArtwork'
import { useOnlineStatus } from './useOnlineStatus'
import './ErrorState.css'

export type ErrorKind = 'missing' | 'crash' | 'load' | 'access' | 'inline'
export type ErrorSize = 'page' | 'panel' | 'inline'

export type ErrorAction = {
  label: string
  arrow?: boolean
  onClick?: () => void
} & (
  | Pick<LinkProps, 'to' | 'state' | 'replace'>
  | { href: string }
  | { to?: never; href?: never; onClick: () => void }
)

export type ErrorStateProps = {
  size: ErrorSize
  kind: ErrorKind
  title: ReactNode
  description?: ReactNode
  primary?: ErrorAction
  secondary?: ErrorAction
  tertiary?: ErrorAction
  onRetry?: () => void
  retryLabel?: string
  retrying?: boolean
  announce?: boolean
  illustration?: ErrorIllustration
  icon?: Exclude<keyof typeof errorIcons, 'arrow'>
  plaque?: string
  note?: ReactNode
}

const visuals = {
  missing: { illustration: 'door', icon: 'door' },
  crash: { illustration: 'crack', icon: 'alert' },
  load: { illustration: 'signal', icon: 'signal' },
  access: { illustration: 'lock', icon: 'door' },
  inline: { illustration: 'crack', icon: 'alert' },
} as const

function Icon({ name }: { name: keyof typeof errorIcons }) {
  return <svg className="gjh-err-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={errorIcons[name]} />
  </svg>
}

function Action({ action, primary = false, busy = false }: { action: ErrorAction; primary?: boolean; busy?: boolean }) {
  const className = 'gjh-err-button' + (primary ? ' gjh-err-primary' : '')
  const label = busy ? <><span className="gjh-err-spinner" aria-hidden="true" />Retrying…</>
    : <>{action.label}{action.arrow && <Icon name="arrow" />}</>
  if ('to' in action && action.to !== undefined) {
    return <Link className={className} to={action.to} replace={action.replace} state={action.state} onClick={action.onClick}>{label}</Link>
  }
  if ('href' in action && action.href) return <a className={className} href={action.href} onClick={action.onClick}>{label}</a>
  return <button type="button" className={className} disabled={busy} onClick={action.onClick}>{label}</button>
}

export function ErrorState({
  size, kind, title, description, primary, secondary, tertiary, onRetry, retryLabel = 'Retry',
  retrying = false, announce = kind !== 'missing' && kind !== 'access', illustration, icon, plaque, note,
}: ErrorStateProps) {
  const online = useOnlineStatus()
  const offline = kind === 'load' && !online
  const primaryAction = onRetry ? { label: offline ? 'Retry connection' : retryLabel, onClick: onRetry } : primary
  const Heading = size === 'page' ? 'h1' : size === 'panel' ? 'h2' : 'h3'
  return <div className={`gjh-err gjh-err-state gjh-err-${size}${kind === 'inline' ? ' gjh-err-alert-tone' : ''}`}
    role={retrying ? 'status' : announce ? 'alert' : undefined} aria-busy={retrying || undefined}>
    {size === 'page'
      ? <ErrorArtwork illustration={illustration ?? visuals[kind].illustration} plaque={plaque} />
      : <span className="gjh-err-state-icon"><Icon name={icon ?? visuals[kind].icon} /></span>}
    <div className="gjh-err-copy">
      <Heading>{offline ? <>You’re <em>offline</em>.</> : title}</Heading>
      {(offline || description) && <p>{offline ? 'Reconnect to the internet, then try again.' : description}</p>}
    </div>
    {(primaryAction || secondary || tertiary) && <div className="gjh-err-actions">
      {primaryAction && <Action action={primaryAction} primary={size !== 'inline'} busy={retrying} />}
      {secondary && <Action action={secondary} />}
      {tertiary && <Action action={tertiary} />}
    </div>}
    {note && <p className="gjh-err-note">{note}</p>}
  </div>
}
