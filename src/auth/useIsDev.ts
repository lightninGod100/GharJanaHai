import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { useAuth } from './session'

export function useDevStatus() {
  const { user } = useAuth()
  const role = useQuery({
    queryKey: ['is-dev', user?.id],
    enabled: !!user && !!supabase,
    staleTime: 5 * 60_000,
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('is_dev_user').abortSignal(signal)
      if (error) throw error
      return data === true
    },
    retry: false,
  })
  return { isDev: !!user && role.data === true, checking: !!user && role.isLoading }
}

export function useIsDev() {
  return useDevStatus().isDev
}
