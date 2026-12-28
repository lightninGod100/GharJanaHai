import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { useAuth } from './session'

export function useDevStatus() {
  const { user } = useAuth()
  const role = useQuery({
    queryKey: ['is-dev', user?.id],
    enabled: !!user,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      if (!supabase) throw new Error('Developer access is unavailable.')
      const { data, error } = await supabase.rpc('is_dev_user').abortSignal(signal)
      if (error) throw error
      if (typeof data !== 'boolean') throw new Error('Invalid developer access result.')
      return data
    },
    retry: false,
    // The access screen and its navbar both observe this query. Let the
    // Retry action restart a failed check when the navbar remounts.
    retryOnMount: false,
  })
  return {
    isDev: !!user && role.data === true,
    checking: !!user && role.isPending,
    error: role.error,
    retrying: role.isFetching,
    refetch: role.refetch,
  }
}

export function useIsDev() {
  return useDevStatus().isDev
}
