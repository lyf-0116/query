import { createKey } from '@tanstack/query-test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { InfiniteQueryObserver, QueryClient } from '..'
import type { InfiniteQueryObserverResult } from '..'

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('infinite pagination repro', () => {
  let queryClient: QueryClient

  beforeEach(() => {
    vi.useFakeTimers()
    queryClient = new QueryClient()
    queryClient.mount()
  })

  afterEach(() => {
    queryClient.clear()
    vi.useRealTimers()
  })

  it('B: fetchNextPage in flight then refetch(cancelRefetch false)', async () => {
    const key = createKey()
    const page11 = deferred<number>()
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: key,
      queryFn: ({ pageParam }) =>
        pageParam === 10 ? Promise.resolve(10) : page11.promise,
      initialPageParam: 10,
      getNextPageParam: (lastPage) => lastPage + 1,
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(observer.getCurrentResult().data).toStrictEqual({
      pages: [10],
      pageParams: [10],
    })

    const next = observer.fetchNextPage()
    const refetch = observer.refetch({ cancelRefetch: false })
    await vi.advanceTimersByTimeAsync(0)

    page11.resolve(11)
    await vi.advanceTimersByTimeAsync(0)
    const nextResult = await next
    const refetchResult = await refetch
    console.log('B next', nextResult.data, 'refetch', refetchResult.data)
    expect(refetchResult.data).toStrictEqual({
      pages: [10],
      pageParams: [10],
    })
    unsubscribe()
  })

  it('C: remount while fetchNextPage in flight', async () => {
    const key = createKey()
    const page11 = deferred<number>()
    const queryFn = vi.fn(
      ({ pageParam }: { pageParam: number }) =>
        pageParam === 10 ? Promise.resolve(10) : page11.promise,
    )
    const options = {
      queryKey: key,
      queryFn,
      initialPageParam: 10,
      getNextPageParam: (lastPage: number) => lastPage + 1,
      retry: false as const,
    }
    const observer1 = new InfiniteQueryObserver(queryClient, options)
    const unsub1 = observer1.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)

    const next = observer1.fetchNextPage()
    unsub1()

    const observer2 = new InfiniteQueryObserver(queryClient, options)
    const unsub2 = observer2.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)

    page11.resolve(11)
    await vi.advanceTimersByTimeAsync(0)
    await next
    const result2 = observer2.getCurrentResult()
    console.log('C calls', queryFn.mock.calls.length, 'data', result2.data)
    expect(queryFn).toHaveBeenCalledTimes(2)
    expect(result2.data).toStrictEqual({
      pages: [10, 11],
      pageParams: [10, 11],
    })
    unsub2()
  })

  it('D: refetch retries accumulate pages', async () => {
    const key = createKey()
    let failures = 0
    const queryFn = vi.fn(
      ({ pageParam }: { pageParam: number }) => {
        console.log('D queryFn', pageParam, failures)
        if (pageParam === 11 && failures < 2) {
          failures++
          return Promise.reject(new Error('boom'))
        }
        return Promise.resolve(pageParam)
      },
    )
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: key,
      queryFn,
      initialPageParam: 10,
      getNextPageParam: (lastPage) => lastPage + 1,
      retry: 2,
      retryDelay: 1,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)
    await observer.fetchNextPage()
    expect(observer.getCurrentResult().data).toStrictEqual({
      pages: [10, 11],
      pageParams: [10, 11],
    })

    failures = 0
    const refetch = observer.refetch()
    await vi.advanceTimersByTimeAsync(100)
    console.log('D state', observer.getCurrentResult().fetchStatus, observer.getCurrentResult().error)
    const result = await refetch
    console.log('D calls', queryFn.mock.calls, 'data', result.data)
    expect(result.data).toStrictEqual({
      pages: [10, 11],
      pageParams: [10, 11],
    })
    unsubscribe()
  })

  it('E: gc removes query before cancelled fetch settles', async () => {
    const key = createKey()
    const pending = deferred<number>()
    const observer = new InfiniteQueryObserver(queryClient, {
      queryKey: key,
      queryFn: ({ signal }) => {
        signal.addEventListener('abort', () => {})
        return pending.promise
      },
      initialData: { pages: [10], pageParams: [10] },
      initialPageParam: 10,
      getNextPageParam: (lastPage) => lastPage + 1,
      gcTime: 1,
      retry: false,
    })
    const unsubscribe = observer.subscribe(() => {})
    await vi.advanceTimersByTimeAsync(0)

    // Refetch starts because initial data is stale.
    const refetch = observer.refetch()
    await vi.advanceTimersByTimeAsync(0)
    unsubscribe()

    const query = queryClient.getQueryCache().find({ queryKey: key })
    console.log('E after unmount', query?.state.fetchStatus, query?.getObserversCount())
    await vi.advanceTimersByTimeAsync(5)
    console.log('E after gc', queryClient.getQueryCache().find({ queryKey: key }))
    pending.resolve(20)
    await refetch
    console.log('E after settle', queryClient.getQueryData(key))
  })
})
