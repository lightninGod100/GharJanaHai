import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'

const pune = [{ id: 'kharadi', name: 'Kharadi', aliases: [], lng: 73.94, lat: 18.55 }]
const bengaluru = [{ id: 'bellandur', name: 'Bellandur', aliases: [], lng: 77.67, lat: 12.93 }]

let nextBackend = 0
function setup() {
  const config = {
    url: 'https://locality-cache-' + ++nextBackend + '.example.test',
    serviceKey: 'test', invocationSecret: 'test', phonePepper: 'test',
  }
  const send = vi.fn<typeof fetch>(async (_input, init) =>
    Response.json(JSON.parse(String(init?.body)).p_city === 'bengaluru' ? bengaluru : pune))
  vi.stubGlobal('fetch', send)
  return { config, send, load: createIngestProcessor(config).loadLocalities }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('ingest locality cache', () => {
  it('shares a cached lookup across processors for 15 minutes', async () => {
    vi.useFakeTimers()
    const { config, load, send } = setup()
    expect(await load('pune')).toEqual(pune)
    vi.setSystemTime(Date.now() + 15 * 60_000 - 1)

    expect(await createIngestProcessor(config).loadLocalities('pune')).toEqual(pune)
    expect(send).toHaveBeenCalledTimes(1)
    expect(String(send.mock.calls[0]?.[0])).toBe(config.url + '/rest/v1/rpc/ingest_localities')
  })

  it('refetches at the TTL boundary', async () => {
    vi.useFakeTimers()
    const { load, send } = setup()
    await load()
    vi.setSystemTime(Date.now() + 15 * 60_000)
    const updated = [{ ...pune[0]!, aliases: ['Kharadi Gaon'] }]
    send.mockResolvedValueOnce(Response.json(updated))

    expect(await load()).toEqual(updated)
    expect(await load()).toEqual(updated)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('evicts a failed or aborted RPC and retries on the next lookup', async () => {
    const { load, send } = setup()
    send.mockResolvedValueOnce(new Response(null, { status: 503 }))
    send.mockRejectedValueOnce(new DOMException('Aborted', 'AbortError'))

    await expect(load()).rejects.toThrow('HTTP 503')
    await expect(load()).rejects.toThrow('request failed')
    expect(await load()).toEqual(pune)
    expect(await load()).toEqual(pune)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('stores Pune and Bengaluru independently', async () => {
    const { load, send } = setup()
    expect(await load('pune')).toEqual(pune)
    expect(await load('bengaluru')).toEqual(bengaluru)
    expect(await load('pune')).toEqual(pune)
    expect(await load('bengaluru')).toEqual(bengaluru)
    expect(send).toHaveBeenCalledTimes(2)
  })

  it('deduplicates in-flight lookups and isolates the initiating caller’s abort', async () => {
    const { load, send } = setup()
    let finish!: (response: Response) => void
    send.mockReturnValueOnce(new Promise(resolve => { finish = resolve }))
    const controller = new AbortController()
    const cancelled = load('pune', controller.signal)
    const waiting = load('pune')
    controller.abort()
    await expect(cancelled).rejects.toBe(controller.signal.reason)
    expect(send).toHaveBeenCalledTimes(1)

    finish(Response.json(pune))
    expect(await waiting).toEqual(pune)
    expect(await load()).toEqual(pune)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('evicts empty and invalid lists', async () => {
    const { load, send } = setup()
    send.mockResolvedValueOnce(Response.json([]))
    send.mockResolvedValueOnce(Response.json([{ name: 'Invalid locality' }]))

    expect(await load()).toEqual([])
    await expect(load()).rejects.toThrow('Invalid locality list')
    expect(await load()).toEqual(pune)
    expect(send).toHaveBeenCalledTimes(3)
  })

  it('bypasses cached data when backendFetch is injected', async () => {
    const { config, load, send } = setup()
    await load()
    const backendFetch = vi.fn<typeof fetch>(async () => Response.json(bengaluru))
    const customLoad = createIngestProcessor({ ...config, backendFetch }).loadLocalities

    expect(await customLoad()).toEqual(bengaluru)
    expect(await customLoad()).toEqual(bengaluru)
    expect(backendFetch).toHaveBeenCalledTimes(2)
    expect(await load()).toEqual(pune)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
