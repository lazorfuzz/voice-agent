import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  ArrowDown, ArrowLeft, Building2, LoaderCircle,
  ArrowUp, Cat, CirclePlus, AudioLines, Keyboard, Maximize2, Minimize2, Lightbulb, Lamp, Mic, MicOff, PhoneOff,
  SlidersHorizontal, Thermometer, Sparkles, SquarePen, SunMedium, Video, Volume2, X, ChevronRight, Blocks,
} from 'lucide-react'
import { useRoom } from './useRoom.js'
import Cameras, { Viewer } from './Cameras.jsx'
import Presence from './Presence.jsx'
import Integrations from './Integrations.jsx'
import Preferences from './Preferences.jsx'
import Activity from './Activity.jsx'
import RichText from './RichText.jsx'
import { Penthouse, useSky } from './Penthouse.jsx'

function Dialog({ title, previous, back, close, children }) {
  const ref = useRef(null)
  useEffect(() => { ref.current.showModal() }, [])
  useEffect(() => {
    ref.current.scrollTop = 0
    ref.current.querySelector('.panelTitle button').focus({preventScroll:true})
  }, [title])
  return (
    <dialog ref={ref} onClose={close} aria-label={title}
      onCancel={e => { if (previous) { e.preventDefault(); back() } }}
      onClick={e => { if (e.target === ref.current) ref.current.close() }}>
      <section className="panel">
        <div className="panelTitle">
          {previous && <button className="circle" onClick={back}
            aria-label={'Back to ' + previous} title={'Back to ' + previous}><ArrowLeft /></button>}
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

function Transcript({ messages, review }) {
  const scroll = useRef(null)
  const [following, setFollowing] = useState(true)
  const latest = () => {
    const el = scroll.current
    if (el) el.scrollTop = el.scrollHeight
  }
  // Follow new turns and keyboard resizes, without pulling a reader back
  // to the bottom while a long response is still streaming.
  const request = messages.findLast(m => !m.isAgent)?.id
  useLayoutEffect(() => { setFollowing(true) }, [request])
  useLayoutEffect(() => { if (following) latest() }, [messages, following])
  useEffect(() => {
    if (!following) return
    const observer = new ResizeObserver(latest)
    observer.observe(scroll.current)
    return () => observer.disconnect()
  }, [following])
  return <>
    <main ref={scroll} className="thread" aria-label="Conversation" role="log" tabIndex={0}
      onScroll={({ currentTarget: el }) => setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 52)}>
      {messages.map((m, i) => (
        <div key={m.id} className={m.isAgent ? 'reply' : 'request'}>
          {m.isAgent && messages[i - 1]?.speaker !== m.speaker && <strong>{m.speaker}</strong>}
          {m.text ? <p>{m.isAgent && m.final ? <RichText text={m.text} /> : m.text}</p> : !m.final && !m.error && <p className="waiting">{m.activity || 'Thinking'}…</p>}
          {m.error && <p className="chatError" role="alert">{m.error}</p>}
          {m.signedOut ? <a className="linkBtn" href="/login">Sign in</a> :
            m.error && !m.activity && messages[i - 1]?.id === m.requestId &&
            <button className="linkBtn" onClick={() => review(messages[i - 1].text)}>Edit message</button>}
        </div>
      ))}
    </main>
    {!following && <div className="jump"><button className="circle" onClick={() => setFollowing(true)}
      title="Jump to latest" aria-label="Jump to latest"><ArrowDown /></button></div>}
  </>
}

function Draft({ value, onChange, who, typing, hide }) {
  const field = useRef(null)
  useLayoutEffect(() => {
    const el = field.current
    el.style.height = 'auto'
    el.style.height = el.scrollHeight + 'px'
  }, [value])
  return <textarea ref={field} rows={1} aria-label="Message" placeholder={`Message ${who}…`}
    value={value} autoComplete="off" autoFocus={typing} enterKeyHint="send"
    onChange={e => onChange(e.target.value)} onKeyDown={e => {
      if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
      if (e.key === 'Escape') { e.target.blur(); hide() }
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault()
        e.currentTarget.form.requestSubmit()
      }
    }} />
}

export default function App() {
  const r = useRoom()
  const sky = useSky()
  const [draft, setDraft] = useState('')
  const [reviewText, setReviewText] = useState('')
  const [typing, setTyping] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const [panels, setPanels] = useState(location.hash === '#finish-link' ? ['Integrations'] : [])
  const panel = panels.at(-1)
  const open = title => setPanels(stack => [...stack, title])
  const review = text => { setReviewText(text); open('Review message') }
  const close = () => setPanels([])
  const [camera, setCamera] = useState(null)
  const cameras = () => open('Cameras')
  const { who } = r
  const commands = commandList(r.cmdPills)
  const chat = r.messages.length > 0
  const compact = chat && r.connected && !expanded
  const composing = typing || (chat && !compact)
  const listening = r.connected && !r.reconnecting && !r.muted && r.agentState === 'listening'
  const callStatus = r.reconnecting ? 'Reconnecting…' : r.muted ? 'Muted' : listening ? (r.ambient ? 'Ambient mode' : 'Listening')
    : ({ speaking:'Speaking', thinking:'Thinking', initializing:'Getting ready', idle:'Ready' })[r.agentState] || 'Connected'
  const error = r.status.state === 'error' ? r.status.text : ''
  const send = text => {
    if (!text.trim() || r.sending) return
    r.sendChatMessage(text.trim())
    setTyping(false)
    close()
    return true
  }
  const start = () => {
    setExpanded(false)
    setTyping(false)
    r.connect()
  }
  const actions = [
    { id:'wiz', label:'Lights off', Icon:Lightbulb, run:() => send('Turn off all the lights') },
    { id:'petlibro', label:'Feed cat', Icon:Cat, run:() => open('Feed cat') },
    { id:'nest', label:'Set temp', Icon:Thermometer, run:() => open('Set temp') },
  ].filter(action => r.homeActions?.includes(action.id))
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
              onClick={() => open('New chat')}><SquarePen /></button>
          )}
          <button className="circle" aria-label="Cameras" title="Cameras" onClick={cameras}><Video /></button>
          <Activity />
          <button className="circle" aria-label="Settings" title="Settings" onClick={() => open('Settings')}><SlidersHorizontal /></button>
        </div>
      </header>

      {camera && <Viewer key={camera.id} camera={camera} choose={cameras} stop={() => setCamera(null)} />}

      {chat ? <Transcript messages={r.messages} review={review} /> : (
        <main className="welcome">
          <div className="skyline"><Building2 />{document.documentElement.dataset.city}</div>
          <h1>Good {sky.greeting},<br /><em>Leon.</em></h1>
          {(who !== 'Kronik' || r.ambient) && <button className="personaNote" onClick={() => open('Settings')}>
            {r.ambient ? 'Say “Hey ' + who + '” during calls' : 'Talking with ' + who}
          </button>}
        </main>
      )}

      <footer>
        {error && <div role="alert" className="notice">{error}
          <button className="circle" aria-label="Dismiss" onClick={r.dismissError}><X /></button>
        </div>}
        {r.connecting && <div className="callBar connecting">
          <LoaderCircle /><span role="status">Connecting…</span>
          <button className="linkBtn" onClick={r.cancelConnect}>Cancel</button>
        </div>}
        {!chat && !r.connected && !r.connecting && !composing && <>
          {!!actions.length && <nav className="shortcuts" aria-label="Quick actions">
            {actions.map(({id, label, Icon, run}) =>
              <button key={id} className={id} onClick={run}><Icon />{label}</button>)}
          </nav>}
          <div className="launch">
            <button className="primary start" onClick={start}>
              <AudioLines /> <span>Talk to {who}</span>
            </button>
            {keyboard}
          </div>
        </>}
        {r.connected && r.audioBlocked && <button className="resumeAudio" onClick={r.resumeAudio}>
          <Volume2 />Enable call audio
        </button>}
        {r.connected && !r.connecting && <div className="callBar">
          <Presence analysersRef={r.analysersRef} connected muted={r.muted} />
          <span role="status">{callStatus}</span>
          <button className="circle mute" aria-label={r.muted ? 'Unmute microphone' : 'Mute microphone'}
            title={r.muted ? 'Unmute microphone' : 'Mute microphone'} onClick={r.toggleMute}>
            {r.muted ? <MicOff /> : <Mic />}
          </button>
          <button className="primary hangup" onClick={r.disconnect}><PhoneOff /> End call</button>
          {!composing && keyboard}
        </div>}
        {composing && <form className="composer" onSubmit={e => { e.preventDefault(); if (send(draft)) setDraft('') }}>
          {(!chat || compact) && <button type="button" className="circle" aria-label="Close keyboard"
            onClick={() => setTyping(false)}><X /></button>}
          <Draft value={draft} onChange={setDraft} who={who} typing={typing} hide={() => setTyping(false)} />
          {chat && !r.connected && <button type="button" className="circle" aria-label="Start talking"
            onClick={start} disabled={r.connecting} title="Start talking"><Mic /></button>}
          <button className="circle send" type="submit" disabled={!draft.trim() || r.sending} aria-label="Send"><ArrowUp /></button>
        </form>}
      </footer>

      {panel && <Dialog title={panel} previous={panels.at(-2)}
        back={() => setPanels(stack => stack.slice(0,-1))} close={close}>
        {panel === 'Integrations' && <Integrations cameras={cameras} />}
        {panel === 'Settings' && <Preferences r={r} who={who} close={close} cameras={cameras}>
          <button className="sheetAction" onClick={() => open('Integrations')}>
            <Blocks />Integrations<ChevronRight />
          </button>
          {commands.length > 0 && <button className="sheetAction" onClick={() => open('Frequent commands')}>
            <Sparkles />Frequent commands<ChevronRight />
          </button>}
        </Preferences>}
        {panel === 'Cameras' && <Cameras playing={camera} stop={() => setCamera(null)}
          view={c => { setCamera(c); close() }} />}
        {panel === 'Frequent commands' && commands.map(({ text, label }) => {
          const Icon = shortcut(text)
          return <button key={text} className="command" onClick={() => review(text)}><Icon />{label}<ChevronRight /></button>
        })}
        {panel === 'Review message' && <form onSubmit={e => { e.preventDefault(); send(reviewText) }}>
          <textarea className="formArea" aria-label="Message" rows={4} value={reviewText}
            onChange={e => setReviewText(e.target.value)} />
          <div className="btnRow">
            <button className="primary" type="submit" disabled={r.sending || !reviewText.trim()}>
              <ArrowUp />Send
            </button>
          </div>
        </form>}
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
            <button className="primary" onClick={() => { r.clearChat(); setTyping(!!draft); close() }}><CirclePlus />New chat</button>
            <button className="linkBtn" onClick={close}>Cancel</button>
          </div>
        </>}
      </Dialog>}
    </div>
  )
}
