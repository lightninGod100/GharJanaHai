import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import type { Intent } from './intent'
import { useAuth } from './session'

export function useSignIn() {
  const navigate = useNavigate()
  const background = useLocation()
  return useCallback((intent?: Intent) => {
    navigate('/choose', { state: { background, intent } })
  }, [background, navigate])
}

export function useRequireSignIn(intent: Intent) {
  const { ready, user } = useAuth()
  const signIn = useSignIn()
  const { key } = useLocation()
  const prompted = useRef<string | null>(null)
  useEffect(() => {
    if (!ready || user || prompted.current === key) return
    prompted.current = key
    if (window.location.pathname !== '/choose') signIn(intent)
  }, [ready, user, signIn, intent, key])
}
