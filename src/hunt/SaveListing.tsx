import { useEffect, useRef } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent, readIntent, setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'
import type { CatalogRef } from '../discover/catalog'
import { loadHunt, saveListing } from './data'

export function SaveListing({ source }: { source: CatalogRef }) {
  const { user } = useAuth()
  return <SaveListingAction key={user?.id ?? 'guest'} source={source} />
}

function SaveListingAction({ source }: { source: CatalogRef }) {
  const { user, ready } = useAuth()
  const navigate = useNavigate()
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
    if (!ready || !user || resumed.current) return
    const intent = readIntent()
    if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) {
      resumed.current = true
      mutate({ kind, id })
    }
  }, [id, kind, mutate, ready, user])

  function save() {
    if (user) mutate(source)
    else {
      setIntent({ kind: 'save', source })
      navigate('/choose')
    }
  }

  return <div className="hunt-actions">
    {user && savedLeadId ? <><span role="status">Saved to My Hunt</span><Link to={`/hunt/${savedLeadId}`}>Open saved lead</Link></>
      : <button className="hunt-primary" type="button" disabled={!ready || isPending} onClick={save}>
        {isPending ? 'Saving…' : 'Save to My Hunt'}
      </button>}
    {error && <p role="alert">{error.message}</p>}
  </div>
}
