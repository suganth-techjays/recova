import { useCallback, useEffect, useRef, useState } from 'react'
import { subscribe } from './live'

// Load data with loading/error state. `deps` re-run the loader.
export function useApi(loader, deps = [], { interval } = {}) {
  const [data, setData] = useState(null)
  const [error, setError] = useState(null)
  const [loading, setLoading] = useState(true)
  const loaderRef = useRef(loader)
  loaderRef.current = loader

  const reload = useCallback(async (quiet = false) => {
    if (!quiet) setLoading(true)
    try {
      const d = await loaderRef.current()
      setData(d)
      setError(null)
    } catch (e) {
      setError(e.message || String(e))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    reload()
    if (!interval) return undefined
    const id = setInterval(() => reload(true), interval)
    return () => clearInterval(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps)

  return { data, error, loading, reload, setData }
}

// Subscribe to live events for the component's lifetime.
export function useLive(handler) {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => subscribe((msg) => ref.current(msg)), [])
}

// Re-render every `ms` (clocks, timers).
export function useTick(ms = 1000) {
  const [, setT] = useState(0)
  useEffect(() => {
    const id = setInterval(() => setT((t) => t + 1), ms)
    return () => clearInterval(id)
  }, [ms])
}

// Debounced call of fn on live events matching a predicate.
export function useLiveRefresh(reload, predicate = () => true, wait = 600) {
  const t = useRef(null)
  useLive((msg) => {
    if (!predicate(msg)) return
    clearTimeout(t.current)
    t.current = setTimeout(() => reload(true), wait)
  })
  useEffect(() => () => clearTimeout(t.current), [])
}
