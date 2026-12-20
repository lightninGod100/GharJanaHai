import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent, readIntent } from '../auth/intent'
import { useSignIn } from '../auth/useSignIn'
import { useAuth } from '../auth/session'
import type { CatalogRef } from '../discover/catalog'
import { DetailIcon } from '../discover/DetailIcon'
import { loadHunt, saveListing } from './data'

type Props = { source: CatalogRef; variant?: 'tbtn'|'savebtn' }
export function SaveListing({ source, variant }: Props) {
  const { user } = useAuth()
  return <SaveListingAction key={user?.id ?? 'guest'} source={source} variant={variant} />
}

function SaveListingAction({ source, variant }: Props) {
  const { user, ready } = useAuth()
  const navigate = useNavigate()
  const signIn = useSignIn()
  const queryClient = useQueryClient()
  const resumed = useRef(false)
  const { kind, id } = source
  const leads = useQuery({
    queryKey: ['hunt', user?.id, 'list'],
    queryFn: ({ signal }) => loadHunt(signal),
    enabled: Boolean(user), retry: false,
  })

  const { mutate, data, error, isPending } = useMutation({
    mutationFn: saveListing,
    onSuccess: () => {
      const intent = readIntent()
      if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) clearIntent()
      if (user) void queryClient.invalidateQueries({ queryKey: ['hunt', user.id] })
    },
  })
  const existing = leads.data?.find((item) => item.source_ref?.kind === kind && item.source_ref.id === id)
  const savedLeadId = data ?? existing?.id ?? null

  useEffect(() => {
    if (variant === 'savebtn' || !ready || !user || resumed.current) return
    const intent = readIntent()
    if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) {
      resumed.current = true
      mutate({ kind, id })
    }
  }, [id, kind, mutate, ready, user, variant])

  function save() {
    if (user) mutate(source)
    else signIn({ kind: 'save', source })
  }

  if (variant) return <><button type="button" className={variant} aria-label={savedLeadId ? 'Open saved listing' : 'Save to My Hunt'}
    aria-pressed={!!savedLeadId} disabled={!ready || isPending} onClick={()=>savedLeadId ? navigate('/hunt/'+savedLeadId) : save()}>
    <DetailIcon name="heart"/><span className="lbl">{savedLeadId ? 'Saved' : 'Save'}</span></button>
    {error && <span role="alert">{error.message}</span>}</>
  return <div className="hunt-actions">
    {user && savedLeadId ? <><span role="status">Saved to My Hunt</span><Link to={`/hunt/${savedLeadId}`}>Open saved listing</Link></>
      : <button className="hunt-primary" type="button" disabled={!ready || isPending} onClick={save}>
        {isPending ? 'Saving…' : 'Save to My Hunt'}
      </button>}
    {error && <p role="alert">{error.message}</p>}
  </div>
}
