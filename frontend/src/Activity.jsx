import { useEffect, useRef, useState } from 'react'
import {
  Bell, Bolt, Cat, CheckCheck, ChevronDown, Lightbulb, MoonStar, Newspaper,
  RotateCw, Thermometer, AlarmClock, Ticket, X,
} from 'lucide-react'
import { fetchActivity } from './useRoom.js'
import './activity.css'

const readKey = 'kronik.activity.read'
function readIds() {
  try { return new Set(JSON.parse(localStorage.getItem(readKey) || '[]')) }
  catch { return new Set() }
}

const clock = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
function dayLabel(time) {
  const date = new Date(time)
  const today = new Date()
  if (date.toDateString() === today.toDateString()) return 'Today'
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)
  if (date.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return date.toLocaleDateString(undefined, { month:'short', day:'numeric',
    year: date.getFullYear() === today.getFullYear() ? undefined : 'numeric' })
}

const labels = {
  created: 'Routine added', paused: 'Paused for approval', error: 'Needs attention',
  sent: 'Sent by iMessage', skipped: 'Skipped', unchanged: 'No changes',
}
const icons = { control_lights: Lightbulb, feed_cat: Cat, set_thermostat_temperature: Thermometer,
  set_thermostat_mode: Thermometer, reminder: AlarmClock, watch_tickets: Ticket }

// Render links in briefs as links, keeping all other content as plain React text.
function RichText({ text }) {
  const parts = text.split(/(\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s]+|\*\*[^*]+\*\*)/gi)
  return parts.map((part, i) => {
    if (i % 2 === 0) return part
    if (part.startsWith('**')) return <strong key={i}>{part.slice(2, -2)}</strong>
    const link = part.match(/^\[(.+)\]\((.+)\)$/)
    const href = link ? link[2] : part.replace(/[.,;!?]+$/, '')
    return <span key={i}><a href={href} target="_blank" rel="noopener noreferrer">{link ? link[1] : href}</a>
      {!link && part.slice(href.length)}</span>
  })
}

function Entry({ item, unread, mark }) {
  const [open, setOpen] = useState(false)
  const { title, source, status, text, tool, ts } = item
  const Icon = source === 'dream' ? MoonStar : source === 'brief' ? Newspaper :
    source === 'rec_watch' ? Ticket : icons[tool] || Bolt
  const label = labels[status] || (source === 'brief' ? 'Brief' : '')
  const date = new Date(ts * 1000)
  return (
    <article className={'event ' + source + (unread ? ' unread' : '')}>
      <button className="eventButton" aria-expanded={open} onClick={() => { mark([item.id]); setOpen(!open) }}>
        <span className="eventIcon"><Icon /></span>
        <span className="eventCopy">
          <span className="eventMeta">
            <time dateTime={date.toISOString()}>{clock.format(date)}</time>
            {label && <span className={status}>{label}</span>}
            {unread && <i aria-label="Unread" />}
          </span>
          <strong>{title}</strong>
          {!open && <span className="eventPreview">{text.replace(/\[([^\]]+)\]\(https?:\/\/[^)]+\)/g, '$1').replaceAll('**', '')}</span>}
        </span>
        <ChevronDown className="eventArrow" />
      </button>
      {open && <div className="eventDetail"><RichText text={text} /></div>}
    </article>
  )
}

function ActivitySheet({ items, seen, mark, close, error, retry }) {
  const dialog = useRef(null)
  const [filter, setFilter] = useState('All')
  useEffect(() => { dialog.current.showModal() }, [])
  const groups = new Map()
  for (const item of items || []) {
    if (filter !== 'All' && (filter === 'Overnight') !== (item.source === 'dream')) continue
    const label = dayLabel(item.ts * 1000)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(item)
  }
  const visible = [...groups.values()].flat()
  const unread = visible.some(item => !seen.has(item.id))
  return (
    <dialog ref={dialog} className="activitySheet" aria-labelledby="activity-title" onClose={close}
      onClick={e => { if (e.target === dialog.current) dialog.current.close() }}>
      <section>
        <div className="activitySky">
          <svg viewBox="0 0 110 72" aria-hidden="true">
            <path fill="#ffe4b6" d="M66 7a23 23 0 1 0 22 32A25 25 0 0 1 66 7Z"/>
            <path fill="#fff1d8" d="m31 22 1.7 6 5.3 1.5-5.3 1.5-1.7 6-1.6-6-5.4-1.5 5.4-1.5ZM89 9l1 4 4 1-4 1-1 4-1-4-4-1 4-1Z"/>
            <circle cx="11" cy="49" r="1.5" fill="#fff1d8"/>
          </svg>
          <h2 id="activity-title">Activity</h2>
          <button className="circle" aria-label="Close activity" onClick={() => dialog.current.close()}><X /></button>
        </div>
        <div className="activityTabs" role="group" aria-label="Filter activity">
          {['All','Overnight','Automations'].map(label =>
            <button key={label} aria-pressed={filter === label} onClick={() => setFilter(label)}>{label}</button>)}
        </div>
        <div className="activityLog" key={filter}>
          {error && <div className="activityMessage" role="alert">{error}
            <button className="linkBtn" onClick={retry}><RotateCw />Retry</button>
          </div>}
          {!error && !items && <p className="activityMessage" role="status">Loading activity…</p>}
          {!error && items && !groups.size && <div className="activityMessage">
            {filter === 'Overnight' ? <MoonStar /> : <Bell />}
            <strong>{filter === 'Overnight' ? 'No overnight reviews yet' :
              filter === 'Automations' ? 'No runs yet' : 'Nothing here yet'}</strong>
            {filter === 'Overnight' ? 'Kronik’s next review will appear here in the morning.' :
              filter === 'Automations' ? 'Your next scheduled run will appear here.' :
              'Overnight reviews and automation results will appear here.'}
          </div>}
          {[...groups].map(([day, rows], index) =>
            <section key={day}>
              <div className="dayTitle"><h3>{day}</h3>
                {index === 0 && unread && <button className="linkBtn" onClick={() => mark(visible.map(row => row.id))}><CheckCheck />Mark all read</button>}
              </div>
              {rows.map(item => <Entry key={item.id} item={item} unread={!seen.has(item.id)} mark={mark} />)}
            </section>)}
        </div>
      </section>
    </dialog>
  )
}

export default function Activity() {
  const [open, setOpen] = useState(false)
  const [seen, setSeen] = useState(readIds)
  const [items, setItems] = useState(null)
  const [ids, setIds] = useState([])
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    let controller
    async function refresh() {
      if (document.hidden) return
      controller?.abort()
      const request = controller = new AbortController()
      const timeout = setTimeout(() => request.abort('timeout'), 12000)
      try {
        const rows = await fetchActivity(!open, request.signal)
        if (request.signal.aborted) return
        setIds(rows.map(item => item.id))
        if (open) setItems(rows)
        setError('')
      } catch (err) {
        if (request.signal.aborted && request.signal.reason !== 'timeout') return
        const signedOut = err.status === 401
        if (signedOut) { setItems(null); setIds([]) }
        setError(signedOut ? err.message : 'Couldn’t refresh activity.')
      } finally { clearTimeout(timeout) }
    }
    const sync = event => { if (event.key === readKey) setSeen(readIds()) }
    refresh()
    const timer = setInterval(refresh, open ? 15000 : 60000)
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('storage', sync)
    return () => {
      controller?.abort()
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
      window.removeEventListener('storage', sync)
    }
  }, [open, attempt])
  const mark = keys => {
    const updated = new Set([...seen, ...keys])
    const next = new Set(ids.filter(key => updated.has(key)))
    setSeen(next)
    try { localStorage.setItem(readKey, JSON.stringify([...next])) } catch { /* Private browsing */ }
  }
  const count = ids.filter(id => !seen.has(id)).length
  return <>
    <button className="activityTrigger" aria-haspopup="dialog"
      aria-label={count ? 'Activity, ' + count + ' unread' : 'Activity'} onClick={() => setOpen(true)}>
      <Bell /><span>Activity</span>{count > 0 && <b>{count > 99 ? '99+' : count}</b>}
    </button>
    {open && <ActivitySheet items={items} seen={seen} mark={mark} error={error}
      close={() => { setOpen(false); setItems(null) }}
      retry={() => { setError(''); setAttempt(attempt + 1) }} />}
  </>
}
