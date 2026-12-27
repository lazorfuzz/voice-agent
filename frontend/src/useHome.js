import { useEffect, useState } from 'react'
import { request } from './api.js'

export function useHome() {
  const [availability, setAvailability] = useState('checking')
  const [cmdPills, setCommands] = useState([])
  const [homeActions, setActions] = useState([])

  useEffect(() => {
    let pending
    async function refresh() {
      if (document.hidden) return
      pending?.abort()
      const controller = new AbortController()
      pending = controller
      const timer = setTimeout(() => controller.abort(), 10000)
      try {
        const response = await request('/commands', { cache: 'no-store', signal: controller.signal })
        if (pending !== controller) return
        if (response.status === 401) {
          setCommands([])
          setActions([])
          setAvailability('signed out')
          return
        }
        if (!response.ok) throw new Error()
        const data = await response.json()
        if (pending !== controller) return
        setAvailability('online')
        setCommands(data.commands || [])
        setActions(data.homeActions || [])
      } catch {
        if (pending === controller) setAvailability('offline')
      } finally { clearTimeout(timer) }
    }
    const offline = () => { pending?.abort(); setAvailability('offline') }
    refresh()
    const timer = setInterval(refresh, 60000)
    window.addEventListener('online', refresh)
    window.addEventListener('offline', offline)
    window.addEventListener('kronik:integrations', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      pending?.abort()
      clearInterval(timer)
      window.removeEventListener('online', refresh)
      window.removeEventListener('offline', offline)
      window.removeEventListener('kronik:integrations', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])

  return { availability, cmdPills, homeActions }
}
