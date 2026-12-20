import { Link, type LinkProps } from 'react-router-dom'
import { protectedIntent } from './intent'
import { useAuth } from './session'
import { useSignIn } from './useSignIn'

export function ProtectedLink({ to, onClick, ...props }: Omit<LinkProps, 'to'> & { to: string }) {
  const { user } = useAuth()
  const signIn = useSignIn()

  return <Link {...props} to={to} onClick={event => {
    onClick?.(event)
    if (user || event.defaultPrevented || event.button !== 0 || event.metaKey ||
      event.ctrlKey || event.shiftKey || event.altKey || props.target === '_blank') return

    event.preventDefault()
    signIn(protectedIntent(to))
  }} />
}
