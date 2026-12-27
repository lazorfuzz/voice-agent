import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp, Cat, CirclePlus, AudioLines, Keyboard, Maximize2, Minimize2, Lightbulb, Lamp, Mic, MicOff, PhoneOff,
  SlidersHorizontal, Thermometer, Sparkles, SquarePen, SunMedium, Video, X, ChevronRight, Blocks,
} from 'lucide-react'
import { useRoom } from './useRoom.js'
import Cameras, { Viewer } from './Cameras.jsx'
import Presence from './Presence.jsx'
import Integrations from './Integrations.jsx'
import Preferences from './Preferences.jsx'
import Activity from './Activity.jsx'
import { Penthouse, useSky } from './Penthouse.jsx'

function Dialog({ title, close, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.showModal() }, [])
  return (
    <dialog ref={ref} onClose={close} aria-label={title}
      onClick={e => { if (e.target === ref.current) ref.current.close() }}>
      <section className="panel">
        <div className="panelTitle">
          <h2>{title}</h2>
          <button className="circle" onClick={() => ref.current.close()} aria-label="Close"><X /></button>
        </div>
        {children}
      </section>
    </dialog>
  )
}

function shortcut(text) {
  if (/\b(cat|feeder|feed|pet)\b/i.test(text)) return Cat
  if (/\b(lights?|lamps?)\b/i.test(text)) {
    if (/bed|beside/i.test(text)) return Lamp
    return /\d|dim/i.test(text) ? SunMedium : Lightbulb
  }
  return Sparkles
}

// Saved commands come from speech transcripts. Keep the original request for
// dispatch, but remove fragments and group equivalent light shortcuts.
function commandList(commands) {
  const items = new Map()
  for (const { text, tools = [] } of commands) {
    if (!text || /^(yes|no|yeah|nope|actually|she|he|they)\b/i.test(text)) continue
    let label = text
    if (tools.includes('control_lights')) {
      const level = text.match(/^(?:turn |set )?(?:the )?(bedside |beside )?(?:lamps|lights) to (\d{1,3})%?$/i)
      if (level && +level[2] <= 100) label = (level[1] ? 'Bedside lamps' : 'Lights') + ' · ' + level[2] + '%'
      if (/^turn (?:off (?:all )?(?:the )?lights|(?:all )?(?:the )?lights off)$/i.test(text)) label = 'Turn lights off'
    }
    if (!items.has(label)) items.set(label, { label, text })
  }
  return [...items.values()]
}

function Transcript({ messages, who, compact }) {
  const scroll = useRef(null)
  const follow = useRef(true)
  useEffect(() => {
    const el = scroll.current
    if (follow.current || !messages.at(-1)?.isAgent) el.scrollTop = el.scrollHeight
  }, [messages, compact])
  return (
    <main ref={scroll} className="thread" aria-label="Conversation" role="log"
      onScroll={({ currentTarget: el }) => { follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 64 }}>
      {messages.map((m, i) => (
        <div key={m.id} className={m.isAgent ? 'reply' : 'request'}>
          {m.isAgent && !messages[i - 1]?.isAgent && <strong>{who}</strong>}
          <p>{m.text || (!m.final && <span className="waiting">{m.activity || 'Thinking'}…</span>)}</p>
        </div>
      ))}
    </main>
  )
}

export default function App() {
  const r = useRoom()
  const sky = useSky()
  const [draft, setDraft] = useState('')
  const [typing, setTyping] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [panel, setPanel] = useState(location.hash === '#finish-link' ? 'Integrations' : '')
  const [camera, setCamera] = useState(null)
  const cameras = () => setPanel('Cameras')
  const who = r.personaList.find(p => p.key === r.persona)?.label || 'Kronik'
  const commands = commandList(r.cmdPills)
  const chat = r.messages.length > 0
  const compact = chat && r.connected && !expanded
  const composing = typing || (chat && !compact)
  const listening = r.connected && !r.muted && r.agentState === 'listening'
  const callStatus = r.muted ? 'Muted' : listening ? (r.ambient ? 'Ambient mode' : 'Listening')
    : ({ speaking:'Speaking', thinking:'Thinking', initializing:'Getting ready', idle:'Ready' })[r.agentState] || 'Connected'
  const error = r.status.state === 'error' ? r.status.text : ''
  const close = () => setPanel('')
  const send = text => {
    if (!text.trim() || r.sending) return
    r.sendChatMessage(text.trim())
    setDraft('')
    setTyping(false)
    close()
  }
  const start = () => {
    setExpanded(false)
    setTyping(false)
    r.connect()
  }
  const keyboard = (
    <button className="keyboard" aria-label="Type a message" title="Type a message"
      onClick={() => setTyping(true)}><Keyboard /></button>
  )
  return (
    <div className={'app' + (compact ? ' compact' : chat ? ' chatting' : '')}>
      <Penthouse sky={sky} listening={listening} analysers={r.analysersRef} />
      <header>
        <div className="brand">Kronik
          {r.availability === 'signed out' ? <a href="/login">Sign in</a> :
            <span className={'status ' + r.availability} role="status" title={r.availability}>
              <span>{r.availability}</span>
            </span>}
        </div>
        <div className="actions">
          {chat && (r.connected ?
            <button className="circle" aria-label={compact ? 'Expand conversation' : 'Show skyline'}
              title={compact ? 'Expand conversation' : 'Show skyline'}
              onClick={() => { setExpanded(!expanded); setTyping(false) }}>
              {compact ? <Maximize2 /> : <Minimize2 />}
            </button> :
            <button className="circle" disabled={r.sending || r.connecting} aria-label="New chat" title="New chat"
              onClick={() => setPanel('New chat')}><SquarePen /></button>
          )}
          <button className="circle" aria-label="Cameras" title="Cameras" onClick={cameras}><Video /></button>
          <Activity />
          <button className="circle" aria-label="Settings" title="Settings" onClick={() => setPanel('Settings')}><SlidersHorizontal /></button>
        </div>
      </header>

      {camera && <Viewer key={camera.id} camera={camera} choose={cameras} stop={() => setCamera(null)} />}

      {chat ? <Transcript messages={r.messages} who={who} compact={compact} /> : (
        <main className="welcome">
          <h1>Good {sky.greeting},<br /><em>Leon.</em></h1>
          {(who !== 'Kronik' || r.ambient) && <button className="personaNote" onClick={() => setPanel('Settings')}>
            {r.ambient ? 'Say “Hey ' + who + '” during calls' : 'Talking with ' + who}
          </button>}
        </main>
      )}

      <footer>
        {error && <div role="alert" className="notice">{error}
          <button className="circle" aria-label="Dismiss" onClick={r.dismissError}><X /></button>
        </div>}
        {!chat && !r.connected && !composing && <>
          <nav className="shortcuts" aria-label="Quick actions">
            <button onClick={() => send('Turn off all the lights')}><Lightbulb />Lights off</button>
            <button onClick={() => setPanel('Feed cat')}><Cat />Feed cat</button>
            <button onClick={() => setPanel('Set temp')}><Thermometer />Set temp</button>
          </nav>
          <div className="launch">
            <button className="primary start" disabled={r.connecting} onClick={start}>
              <AudioLines /> <span>{r.connecting ? 'Connecting…' : 'Talk to ' + who}</span>
            </button>
            {keyboard}
          </div>
        </>}
        {r.connected && <div className="callBar">
          <Presence analysersRef={r.analysersRef} connected muted={r.muted} />
          <span role="status">{callStatus}</span>
          <button className="circle mute" aria-label={r.muted ? 'Unmute microphone' : 'Mute microphone'}
            title={r.muted ? 'Unmute microphone' : 'Mute microphone'} onClick={r.toggleMute}>
            {r.muted ? <MicOff /> : <Mic />}
          </button>
          <button className="primary hangup" onClick={r.disconnect}><PhoneOff /> End call</button>
          {!composing && keyboard}
        </div>}
        {composing && <form className="composer" onSubmit={e => { e.preventDefault(); send(draft) }}>
          {(!chat || compact) && <button type="button" className="circle" aria-label="Close keyboard"
            onClick={() => setTyping(false)}><X /></button>}
          <input aria-label="Message" placeholder={`Message ${who}…`} value={draft} autoComplete="off"
            autoFocus={typing} onKeyDown={e => { if (e.key === 'Escape') setTyping(false) }}
            onChange={e => setDraft(e.target.value)} enterKeyHint="send" />
          {chat && !r.connected && <button type="button" className="circle" aria-label="Start talking"
            onClick={start} disabled={r.connecting} title="Start talking"><Mic /></button>}
          <button className="circle send" type="submit" disabled={!draft.trim() || r.sending} aria-label="Send"><ArrowUp /></button>
        </form>}
      </footer>

      {panel && <Dialog title={panel} close={close}>
        {panel === 'Integrations' && <Integrations cameras={cameras} />}
        {panel === 'Settings' && <>
          <button className="sheetAction" onClick={() => setPanel('Integrations')}>
            <Blocks />Integrations<ChevronRight />
          </button>
          {commands.length > 0 && <button className="sheetAction" onClick={() => setPanel('Frequent commands')}>
            <Sparkles />Frequent commands<ChevronRight />
          </button>}
          <Preferences r={r} who={who} close={close} cameras={cameras} />
        </>}
        {panel === 'Cameras' && <Cameras playing={camera} stop={() => setCamera(null)}
          view={c => { setCamera(c); close() }} />}
        {panel === 'Frequent commands' && commands.map(({ text, label }) => {
          const Icon = shortcut(text)
          return <button key={text} className="command" disabled={r.sending} onClick={() => send(text)}><Icon />{label}<ChevronRight /></button>
        })}
        {panel === 'Set temp' && <form className="temperature" onSubmit={e => {
          e.preventDefault()
          send(`Set the thermostat to ${e.currentTarget.elements.temp.value} degrees Fahrenheit`)
        }}>
          <label>Target temperature (°F)
            <input type="number" name="temp" className="formInput" inputMode="numeric" required placeholder="72" />
          </label>
          <button className="primary" type="submit">Set temperature</button>
        </form>}
        {panel === 'Feed cat' && <>
          <p>Dispense 2 portions from the feeder?</p>
          <div className="btnRow">
            <button className="primary" onClick={() => send('Feed the cat 2 portions')}><Cat />Feed cat</button>
            <button className="linkBtn" onClick={close}>Cancel</button>
          </div>
        </>}
        {panel === 'New chat' && <>
          <p>Clear the current conversation from this screen?</p>
          <div className="btnRow">
            <button className="primary" onClick={() => { r.clearChat(); setTyping(false); close() }}><CirclePlus />New chat</button>
            <button className="linkBtn" onClick={close}>Cancel</button>
          </div>
        </>}
      </Dialog>}
    </div>
  )
}
