import { ErrorState } from '../components/ui/ErrorState'
import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent, readIntent } from '../auth/intent'
import { useSignIn } from '../auth/useSignIn'
import { useAuth } from '../auth/session'
import type { CatalogRef } from '../discover/catalog'
import { DetailIcon } from '../discover/DetailIcon'
import { deleteLead, loadHunt, saveListing } from './data'

type Props = { source: CatalogRef; variant?: 'tbtn'|'savebtn' }
export function SaveListing({ source, variant }: Props) {
  const { user } = useAuth()
  return <SaveListingAction key={user?.id ?? 'guest'} source={source} variant={variant} />
}

function useListingSave(source: CatalogRef, mode: 'resume' | 'save' | 'toggle') {
  const { user, ready } = useAuth()
  const signIn = useSignIn()
  const queryClient = useQueryClient()
  const resumed = useRef(false)
  const { kind, id } = source
  const leads = useQuery({
    queryKey: ['hunt', user?.id, 'list'],
    queryFn: ({ signal }) => loadHunt(signal),
    enabled: Boolean(user), retry: false,
  })

  const mutationKey = ['hunt', user?.id, 'save', kind, id]
  const { mutate, data, error, isPending, variables } = useMutation({
    mutationKey,
    mutationFn: async (removeId: string | null) => {
      if (!removeId) return saveListing({ kind, id })
      await deleteLead(removeId)
      return null
    },
    onSuccess: (savedId) => {
      if (savedId) {
        const intent = readIntent()
        if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) clearIntent()
      }
      if (user) {
        const refresh = queryClient.invalidateQueries({ queryKey: ['hunt', user.id, 'list'] })
        if (mode === 'toggle') return refresh
      }
    },
  })
  const existing = leads.data?.find((item) => item.source_ref?.kind === kind && item.source_ref.id === id)

  useEffect(() => {
    if (mode !== 'resume' || !ready || !user || resumed.current) return
    const intent = readIntent()
    if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) {
      resumed.current = true
      mutate(null)
    }
  }, [id, kind, mode, mutate, ready, user])

  function save() {
    if (queryClient.isMutating({ mutationKey, exact: true })) return
    if (user) mutate(mode === 'toggle' ? existing?.id ?? null : null)
    else signIn({ kind: 'save', source })
  }

  return {
    save, error, isPending,
    savedLeadId: data ?? existing?.id ?? null,
    pressed: mode === 'toggle' && isPending ? variables === null : Boolean(existing),
    disabled: !ready || isPending || (mode === 'toggle' && Boolean(user) && leads.isPending),
  }
}

export function useFavoriteListing(source: CatalogRef) {
  return useListingSave(source, 'toggle')
}

function SaveListingAction({ source, variant }: Props) {
  const navigate = useNavigate()
  const { user } = useAuth()
  const { save, savedLeadId, disabled, error, isPending } = useListingSave(source, variant === 'savebtn' ? 'save' : 'resume')
  if (variant) return <><button type="button" className={variant} aria-label={savedLeadId ? 'Open saved listing' : 'Save to My Hunt'}
    aria-pressed={!!savedLeadId} disabled={disabled} onClick={()=>savedLeadId ? navigate('/hunt/'+savedLeadId) : save()}>
    <DetailIcon name="heart"/><span className="lbl">{savedLeadId ? 'Saved' : 'Save'}</span></button>
    {error && <ErrorState size="inline" kind="inline" title={error.message} />}</>
  return <div className="hunt-actions">
    {user && savedLeadId ? <><span role="status">Saved to My Hunt</span><Link to={`/hunt/${savedLeadId}`}>Open saved listing</Link></>
      : <button className="hunt-primary" type="button" disabled={disabled} onClick={save}>
        {isPending ? 'Saving…' : 'Save to My Hunt'}
      </button>}
    {error && <ErrorState size="inline" kind="inline" title={error.message} />}
  </div>
}
