import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { useAuth } from './session'

export function useIsDev() {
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
  return !!user && role.data === true
}
