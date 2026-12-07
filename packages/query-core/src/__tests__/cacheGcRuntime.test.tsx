import { createKey } from '@tanstack/query-test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { QueryClient, QueryObserver } from '..'

describe('cache gcTime option lifecycle', () => {
  let client: QueryClient

  beforeEach(() => {
    vi.useFakeTimers()
    client = new QueryClient()
  })

  afterEach(() => {
    client.clear()
    vi.useRealTimers()
  })

  it('re-arms the removal timer when gcTime is shortened at runtime', async () => {
    const key = createKey()
    const queryFn = vi.fn(async () => 'data')

    await client.query({ queryKey: key, queryFn, gcTime: 5 * 60 * 1000 })
    const query = client.getQueryCache().find({ queryKey: key })!
    expect(query.gcTime).toBe(5 * 60 * 1000)

    // The key's reclaim time is changed from five minutes to thirty seconds
    // while the entry is already inactive and waiting on its GC timer.
    query.setOptions({ ...query.options, gcTime: 30 * 1000 })
    expect(query.gcTime).toBe(30 * 1000)

    await vi.advanceTimersByTimeAsync(30 * 1000 - 1)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()

    await vi.advanceTimersByTimeAsync(1)
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined()
    expect(queryFn).toHaveBeenCalledTimes(1)
  })

  it('cancels the pending removal timer when gcTime becomes Infinity at runtime', async () => {
    const key = createKey()

    await client.query({
      queryKey: key,
      queryFn: vi.fn(async () => 'data'),
      gcTime: 1000,
    })
    const query = client.getQueryCache().find({ queryKey: key })!

    query.setOptions({ ...query.options, gcTime: Infinity })
    expect(query.gcTime).toBe(Infinity)

    // The original one-second timer must not remove the entry after the change.
    await vi.advanceTimersByTimeAsync(10_000)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()
  })

  it('restores the default five-minute window when gcTime is no longer provided', async () => {
    const key = createKey()

    await client.query({
      queryKey: key,
      queryFn: vi.fn(async () => 'data'),
      gcTime: 30 * 1000,
    })
    const query = client.getQueryCache().find({ queryKey: key })!

    // Re-applying options that do not carry gcTime (e.g. the default changed
    // back to the client default) must replace the previously applied value.
    const { gcTime: _gcTime, ...optionsWithoutGcTime } = query.options
    query.setOptions(optionsWithoutGcTime)
    expect(query.gcTime).toBe(5 * 60 * 1000)

    await vi.advanceTimersByTimeAsync(30 * 1000)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()

    await vi.advanceTimersByTimeAsync(5 * 60 * 1000 - 30 * 1000)
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined()
  })

  it('shares one entry and one request across observers and does not refetch on quick remount', async () => {
    const key = createKey()
    const queryFn = vi.fn(async () => 'shift data')
    const options = {
      queryKey: key,
      queryFn,
      staleTime: Infinity,
      gcTime: 60 * 1000,
    }

    const firstObserver = new QueryObserver(client, options)
    const unsubscribeFirst = firstObserver.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(queryFn).toHaveBeenCalledTimes(1)

    // A second component (e.g. the detail page alongside the list) reuses the
    // same cached entry and the same request.
    const secondObserver = new QueryObserver(client, options)
    const unsubscribeSecond = secondObserver.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(
      client.getQueryCache().find({ queryKey: key })?.getObserversCount(),
    ).toBe(2)

    // Navigate away from both components, then return within the gc window
    // while the data is still declared never-stale.
    unsubscribeFirst()
    unsubscribeSecond()
    await vi.advanceTimersByTimeAsync(10 * 1000)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()

    const remountObserver = new QueryObserver(client, options)
    const unsubscribeRemount = remountObserver.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(queryFn).toHaveBeenCalledTimes(1)
    expect(remountObserver.getCurrentResult().data).toBe('shift data')

    unsubscribeRemount()
    await vi.advanceTimersByTimeAsync(60 * 1000 - 1)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined()
  })

  it('coalesces an imperative fetch onto the in-flight observer request', async () => {
    const key = createKey()
    let resolveFetch!: (value: string) => void
    const queryFn = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          resolveFetch = resolve
        }),
    )

    const observer = new QueryObserver(client, {
      queryKey: key,
      queryFn,
      gcTime: 10,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(queryFn).toHaveBeenCalledTimes(1)

    // The imperative prefetch entry joins the same pending fetch instead of
    // issuing a second request for the same key.
    const imperativeFetch = client.query({ queryKey: key, queryFn, gcTime: 10 })
    await vi.advanceTimersByTimeAsync(0)
    expect(queryFn).toHaveBeenCalledTimes(1)

    // Time passes beyond gcTime while the data is still being awaited; the
    // entry must not be removed while someone is waiting on it.
    await vi.advanceTimersByTimeAsync(20)
    expect(client.getQueryCache().find({ queryKey: key })).toBeDefined()

    resolveFetch('fresh data')
    await expect(imperativeFetch).resolves.toBe('fresh data')
    await vi.advanceTimersByTimeAsync(0)
    expect(observer.getCurrentResult().data).toBe('fresh data')

    unsubscribe()
    await vi.advanceTimersByTimeAsync(10)
    expect(client.getQueryCache().find({ queryKey: key })).toBeUndefined()
  })
})
