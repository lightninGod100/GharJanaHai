import { useQuery } from '@tanstack/react-query'
import { supabase } from '../supabase'
import { nextRefresh } from './model'
import type { ChannelRoiSnapshot } from './channelRoiModel'

export const channelRoiQueryKey = 'dev-channel-roi'

export function useChannelRoi(userId: string | undefined, supported: boolean) {
  return useQuery({
    queryKey: [channelRoiQueryKey, userId],
    queryFn: async ({ signal }) => {
      const { data, error } = await supabase!.rpc('dev_channel_roi').abortSignal(signal)
      if (error) throw error
      return data as ChannelRoiSnapshot
    },
    enabled: !!userId && !!supabase && supported,
    staleTime: entry => nextRefresh(entry.state.dataUpdatedAt) - entry.state.dataUpdatedAt,
    refetchInterval: () => {
      const now = Date.now()
      return nextRefresh(now) - now
    },
    retry: false,
  })
}
