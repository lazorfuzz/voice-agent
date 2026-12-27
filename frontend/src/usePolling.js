import { useEffect, useState } from 'react'
import { request } from './api.js'

// Keep the last successful result during outages, but clear private data
// immediately if the session expired. Only the latest request can update it.
export function usePolling(path, interval, refreshEvent) {
  const [result, setResult] = useState({})
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let pending
    const offline = () => {
      pending?.abort()
      setResult(prev => ({...prev, error:'offline'}))
    }
    async function refresh() {
      if (document.hidden) return
      pending?.abort()
      const controller = pending = new AbortController()
      const { signal } = controller
      const timeout = setTimeout(() => controller.abort('timeout'), 12000)
      try {
        const response = await request(path, {cache:'no-store', signal})
        signal.throwIfAborted()
        if (response.status === 401) {
          setResult({path, error:'signed out'})
          return
        }
        if (!response.ok) throw new Error()
        const data = await response.json()
        signal.throwIfAborted()
        setResult({path, data})
      } catch {
        if (pending === controller && (!signal.aborted || signal.reason === 'timeout')) {
          setResult(prev => ({...prev, error:'offline'}))
        }
      } finally { clearTimeout(timeout) }
    }
    refresh()
    const timer = setInterval(refresh, interval)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    if (refreshEvent) window.addEventListener(refreshEvent, refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      pending?.abort()
      pending = null
      clearInterval(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      if (refreshEvent) window.removeEventListener(refreshEvent, refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [path, interval, refreshEvent, attempt])

  return {...result, retry:() => {
    setResult(prev => ({...prev, error:null}))
    setAttempt(n => n + 1)
  }}
}
