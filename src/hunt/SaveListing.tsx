import { useEffect, useRef } from 'react'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate } from 'react-router-dom'
import { clearIntent, readIntent, setIntent } from '../auth/intent'
import { useAuth } from '../auth/session'
import type { CatalogRef } from '../discover/catalog'
import { saveListing } from './data'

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

  const { mutate, data, error, isPending } = useMutation({
    mutationFn: saveListing,
    onSuccess: () => {
      const intent = readIntent()
      if (intent?.kind === 'save' && intent.source.kind === kind && intent.source.id === id) clearIntent()
      if (user) void queryClient.invalidateQueries({ queryKey: ['hunt', user.id] })
    },
  })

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
    {user && data ? <><span role="status">Saved to My Hunt</span><Link to={`/hunt/${data}`}>Open saved lead</Link></>
      : <button className="hunt-primary" type="button" disabled={!ready || isPending} onClick={save}>
        {isPending ? 'Saving…' : 'Save to My Hunt'}
      </button>}
    {error && <p role="alert">{error.message}</p>}
  </div>
}
