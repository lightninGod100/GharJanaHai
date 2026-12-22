import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { User } from '@supabase/supabase-js'
import { useQueryClient } from '@tanstack/react-query'
import { supabase } from '../supabase'

const SessionContext = createContext<{ user: User | null; ready: boolean }>({ user: null, ready: false })

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<{ user: User | null; ready: boolean }>({ user: null, ready: !supabase })
  const currentOwner = useRef<string | null>(null)
  const queryClient = useQueryClient()

  useEffect(() => {
    if (!supabase) return
    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, session) => {
      const nextOwner = session?.user.id ?? null
      if (currentOwner.current && currentOwner.current !== nextOwner) {
        queryClient.removeQueries({ queryKey: ['hunt', currentOwner.current] })
        queryClient.removeQueries({ queryKey: ['dev-analytics', currentOwner.current] })
        queryClient.removeQueries({ queryKey: ['dev-push-batches', currentOwner.current] })
        queryClient.removeQueries({ queryKey: ['dev-ingest-runs', currentOwner.current] })
        queryClient.removeQueries({ queryKey: ['is-dev', currentOwner.current] })
      }
      currentOwner.current = nextOwner
      setSession({ user: session?.user ?? null, ready: true })
    })
    return () => subscription.unsubscribe()
  }, [queryClient])

  return <SessionContext.Provider value={session}>{children}</SessionContext.Provider>
}

export const useAuth = () => useContext(SessionContext)
