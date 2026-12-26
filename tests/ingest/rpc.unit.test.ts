import { afterEach, describe, expect, it, vi } from 'vitest'
import { createIngestProcessor } from '../../supabase/functions/_shared/ingest/runner.ts'

function processor(backendFetch: typeof fetch) {
  return createIngestProcessor({
    url: 'https://db.test',
    serviceKey: 'test-key',
    invocationSecret: 'test-secret',
    phonePepper: 'test-pepper',
    backendFetch,
  })
}

function mockTimeouts() {
  return vi.spyOn(AbortSignal, 'timeout').mockImplementation(ms => {
    const controller = new AbortController()
    setTimeout(() => controller.abort(), ms)
    return controller.signal
  })
}

function blockedBackend() {
  const complete: Array<() => void> = []
  const backendFetch = vi.fn<typeof fetch>((_url, init) => new Promise((resolve, reject) => {
    const signal = init?.signal
    signal?.addEventListener('abort', () => reject(signal.reason), { once: true })
    complete.push(() => resolve(Response.json(null)))
  }))
  return { backendFetch, complete }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.useRealTimers()
})

describe('ingest RPC timeouts and concurrency', () => {
  it.each([
    ['ingest_check_item', 10_000],
    ['ingest_save_item', 10_000],
    ['ingest_localities', 5_000],
  ])('times out %s after %i ms', async (name, ms) => {
    vi.useFakeTimers()
    mockTimeouts()
    const { backendFetch } = blockedBackend()
    const result = processor(backendFetch).rpc(name).catch(error => error)
    await vi.advanceTimersByTimeAsync(ms - 1)
    expect(backendFetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await result).toMatchObject({ name: 'TimeoutError', message: name + ' timed out' })
  })

  it('shares three permits across processors and starts the timeout when a permit opens', async () => {
    vi.useFakeTimers()
    const timeouts = mockTimeouts()
    const { backendFetch, complete } = blockedBackend()
    const { rpc } = processor(backendFetch)
    const { rpc: otherRpc } = processor(backendFetch)
    const initial = [rpc('ingest_check_item'), rpc('ingest_save_item'), otherRpc('ingest_save_item')]
    const settled = Promise.allSettled(initial)
    const queued = otherRpc('ingest_check_item').catch(error => error)
    try {
      await vi.advanceTimersByTimeAsync(9_000)
      expect(backendFetch).toHaveBeenCalledTimes(3)
      expect(timeouts.mock.calls).toEqual([[10_000], [10_000], [10_000]])
      complete[0]?.()
      await initial[0]
      await vi.advanceTimersByTimeAsync(0)
      expect(backendFetch).toHaveBeenCalledTimes(4)
      expect(timeouts).toHaveBeenLastCalledWith(10_000)
      complete[1]?.()
      complete[2]?.()
      await Promise.all(initial)

      await vi.advanceTimersByTimeAsync(9_999)
      expect(backendFetch.mock.calls[3]?.[1]?.signal?.aborted).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(await queued).toMatchObject({ name: 'TimeoutError' })
    } finally {
      complete.forEach(finish => finish())
      await settled
      complete.forEach(finish => finish())
      await queued
    }
  })

  it('cancels a queued call when the caller budget aborts', async () => {
    const { backendFetch, complete } = blockedBackend()
    const { rpc } = processor(backendFetch)
    const initial = [rpc('ingest_check_item'), rpc('ingest_save_item'), rpc('ingest_save_item')]
    const budget = new AbortController()
    const queued = rpc('ingest_save_item', {}, budget.signal)
    const outcome = queued.catch(error => error)
    budget.abort()
    try {
      await vi.waitFor(() => expect(backendFetch).toHaveBeenCalledTimes(3))
    } finally {
      complete.forEach(finish => finish())
      await Promise.all(initial)
      await Promise.resolve()
      complete.forEach(finish => finish())
    }
    expect(await outcome).toBe(budget.signal.reason)
    expect(backendFetch).toHaveBeenCalledTimes(3)
  })
})
