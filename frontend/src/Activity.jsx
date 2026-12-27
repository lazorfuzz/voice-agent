import { useEffect, useRef, useState } from 'react'
import {
  Bell, Bolt, Cat, CheckCheck, ChevronDown, CircleAlert, Lightbulb, MoonStar, Newspaper, Search,
  RotateCw, Thermometer, AlarmClock, Ticket, X,
} from 'lucide-react'
import { fetchActivity } from './api.js'
import { activityResults, needsAttention, statusLabel } from './activity.js'
import RichText from './RichText.jsx'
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

const icons = { control_lights: Lightbulb, feed_cat: Cat, set_thermostat_temperature: Thermometer,
  set_thermostat_mode: Thermometer, reminder: AlarmClock, watch_tickets: Ticket }

function Entry({ item, unread, mark }) {
  const [open, setOpen] = useState(false)
  const { title, source, status, text, tool, ts } = item
  const Icon = source === 'dream' ? MoonStar : source === 'brief' ? Newspaper :
    source === 'rec_watch' ? Ticket : icons[tool] || Bolt
  const label = statusLabel(item)
  const date = new Date(ts * 1000)
  return (
    <article className={'event ' + source + (needsAttention(item) ? ' attention' : '')}>
      <button className="eventButton" aria-expanded={open} onClick={() => { if (unread) mark([item.id]); setOpen(!open) }}>
        <span className="eventIcon"><Icon />{unread && <i role="img" aria-label="Unread" />}</span>
        <span className="eventCopy">
          <span className="eventMeta">
            <time dateTime={date.toISOString()}>{clock.format(date)}</time>
            {label && <span className={status}>{label}</span>}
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
  const [attention, setAttention] = useState(false)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const searchButton = useRef(null)
  const { visible, issueCount } = activityResults(items || [], filter, query, attention)
  const unread = visible.filter(item => !seen.has(item.id))

  function changeFilter(next) {
    setFilter(next)
    setAttention(false)
  }

  function endSearch() {
    setSearching(false)
    setQuery('')
    searchButton.current.focus()
  }

  useEffect(() => { dialog.current.showModal() }, [])
  const groups = new Map()
  for (const item of visible) {
    const label = dayLabel(item.ts * 1000)
    if (!groups.has(label)) groups.set(label, [])
    groups.get(label).push(item)
  }
  return (
    <dialog ref={dialog} className="activitySheet" aria-labelledby="activity-title" onClose={close}
      onCancel={e => { if (searching) { e.preventDefault(); endSearch() } }}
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
            <button key={label} aria-pressed={filter === label} onClick={() => changeFilter(label)}>{label}</button>)}
          <button className="circle" ref={searchButton} aria-label={searching ? 'Close search' : 'Search activity'}
            aria-expanded={searching} onClick={() => searching ? endSearch() : setSearching(true)}>
            {searching ? <X /> : <Search />}
          </button>
        </div>
        {searching && <input type="search" autoFocus aria-label="Search activity" className="activitySearch formInput"
          value={query} onChange={e => setQuery(e.target.value)} placeholder="Search your activity"
          onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); endSearch() } }} />}
        <div className="activityLog" key={filter + query}>
          {error && <div className="activityMessage" role="alert">{error}
            <button className="linkBtn" onClick={retry}><RotateCw />Retry</button>
          </div>}
          {!error && !items && <p className="activityMessage" role="status">Loading activity…</p>}
          {items && (issueCount > 0 || attention || unread.length > 0) && <div className="activityTools">
            {(issueCount > 0 || attention) && <button aria-label="Needs attention" aria-pressed={attention}
              className="issueToggle" onClick={() => setAttention(!attention)}>
              <CircleAlert />Needs attention <b>{issueCount}</b>
            </button>}
            {unread.length > 0 && <button className="linkBtn" onClick={() => mark(unread.map(row => row.id))}>
              <CheckCheck />{query || attention ? 'Mark read' : 'Mark all read'}
            </button>}
          </div>}
          {!error && items && !groups.size && <div className="activityMessage" role="status">
            {query ? <Search /> : filter === 'Overnight' ? <MoonStar /> : <Bell />}
            <strong>{query ? 'No matching results' : attention ? 'Nothing needs attention' :
              filter === 'Overnight' ? 'No overnight reviews yet' :
              filter === 'Automations' ? 'No runs yet' : 'Nothing here yet'}</strong>
            {(query || attention) ?
              <button className="linkBtn" onClick={() => { setQuery(''); changeFilter('All') }}>Show all activity</button> :
              filter === 'Overnight' ? 'Kronik’s next review will appear here in the morning.' :
              filter === 'Automations' ? 'Your next scheduled run will appear here.' :
              'Overnight reviews and automation results will appear here.'}
          </div>}
          {[...groups].map(([day, rows]) =>
            <section key={day}>
              <h3 className="dayTitle">{day}</h3>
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
