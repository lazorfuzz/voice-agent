import { useEffect, useRef, useState } from 'react'
import {
  ArrowUp, Cat, CirclePlus, Ellipsis, Lightbulb, Lamp, Mic, MicOff, PhoneOff,
  Settings, Sparkles, SquarePen, SunMedium, Video, X, ChevronRight,
} from 'lucide-react'
import { useRoom } from './useRoom.js'
import Presence from './Presence.jsx'
import Preferences from './Preferences.jsx'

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

function Shortcuts({ commands, send, more }) {
  if (!commands.length) return null
  return (
    <nav className="shortcuts" aria-label="Frequent commands">
      {commands.slice(0, 3).map(({ text, label }) => {
        const Icon = shortcut(text)
        return <button key={text} onClick={() => send(text)} title={label}><Icon /><span>{label}</span></button>
      })}
      {commands.length > 2 && (
        <button className="more" aria-label="All commands" title="All commands" onClick={more}><Ellipsis /></button>
      )}
    </nav>
  )
}

function Transcript({ messages, who }) {
  const scroll = useRef(null)
  const follow = useRef(true)
  useEffect(() => {
    const el = scroll.current
    if (follow.current || !messages.at(-1)?.isAgent) el.scrollTop = el.scrollHeight
  }, [messages])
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
  const [draft, setDraft] = useState('')
  const [panel, setPanel] = useState('')
  const who = r.persona === '__gemma__' ? 'Gemma Ears' : r.personaList.find(p => p.key === r.persona)?.label || 'Kronik'
  const commands = commandList(r.cmdPills)
  const chat = r.messages.length > 0
  const callStatus = r.muted ? 'Muted' : r.ambient ? 'Ambient mode' : 'Listening'
  const error = r.status.state === 'error' ? r.status.text : r.cameraError
  const close = () => setPanel('')
  const send = text => {
    if (!text.trim() || r.sending) return
    r.sendChatMessage(text.trim())
    setDraft('')
    close()
  }
  const presence = <Presence analysersRef={r.analysersRef} connected={r.connected} muted={r.muted} />
  const start = (
    <button className="primary start" disabled={r.connecting} onClick={r.connect}>
      <Mic /> {r.connecting ? 'Connecting…' : 'Start talking'}
    </button>
  )
  const controls = (
    <div className="controls">
      <button className="circle mute" aria-label={r.muted ? 'Unmute microphone' : 'Mute microphone'}
        title={r.muted ? 'Unmute microphone' : 'Mute microphone'} onClick={r.toggleMute}>
        {r.muted ? <MicOff /> : <Mic />}
      </button>
      <button className="primary hangup" onClick={r.disconnect}><PhoneOff /> End call</button>
    </div>
  )
  return (
    <div className={'app' + (chat ? ' chatting' : '')}>
      <div className="scenery" />
      <header>
        <div className="brand">Kronik</div>
        <div className="actions">
          {r.availability === 'signed out' ? <a href="/login">Sign in</a> :
            <span className={'status ' + r.availability} role="status">{r.availability}</span>}
          {chat && !r.connected && (
            <button className="circle" disabled={r.sending || r.connecting} aria-label="New chat" title="New chat"
              onClick={() => setPanel('New chat')}><SquarePen /></button>
          )}
          <button className="circle" aria-label="Settings" title="Settings" onClick={() => setPanel('Settings')}><Settings /></button>
        </div>
      </header>

      {r.liveActive && (
        <section className="camera">
          <div className="cameraBar">
            <Video /> Bedroom · {r.liveStatus || 'connecting'}
            <button className="circle" onClick={r.stopLiveView} aria-label="Close live view"><X /></button>
          </div>
          <video ref={r.liveVideoRef} autoPlay playsInline />
        </section>
      )}

      {chat ? <Transcript messages={r.messages} who={who} /> : (
        <main className="welcome">
          {presence}
          <h1>{r.connected ? callStatus : <>How can I <em>help?</em></>}</h1>
          {r.connected ? controls : start}
          {(who !== 'Kronik' || r.ambient) && <button className="personaNote" onClick={() => setPanel('Settings')}>
            {r.ambient ? 'Say “Hey ' + who + '” during calls' : 'Talking with ' + who}
          </button>}
        </main>
      )}

      <footer>
        {error && <div role="alert" className="notice">{error}
          <button className="circle" aria-label="Dismiss" onClick={r.dismissError}><X /></button>
        </div>}
        {!chat && !r.connected && !r.connecting && (
          <Shortcuts commands={commands} send={send} more={() => setPanel('Frequent commands')} />
        )}
        {chat && r.connected && <div className="callBar">
          {presence}<span role="status">{callStatus}</span>{controls}
        </div>}
        <form className="composer" onSubmit={e => { e.preventDefault(); send(draft) }}>
          <input aria-label="Message" placeholder={`Message ${who}…`} value={draft} autoComplete="off"
            onChange={e => setDraft(e.target.value)} enterKeyHint="send" />
          {chat && !r.connected && <button type="button" className="circle" aria-label="Start talking"
            onClick={r.connect} disabled={r.connecting} title="Start talking"><Mic /></button>}
          <button className="circle send" type="submit" disabled={!draft.trim() || r.sending} aria-label="Send"><ArrowUp /></button>
        </form>
      </footer>

      {panel && <Dialog title={panel} close={close}>
        {panel === 'Settings' && <Preferences r={r} who={who} close={close} />}
        {panel === 'Frequent commands' && commands.map(({ text, label }) => {
          const Icon = shortcut(text)
          return <button key={text} className="command" onClick={() => send(text)}><Icon />{label}<ChevronRight /></button>
        })}
        {panel === 'New chat' && <>
          <p>Clear the current conversation from this screen?</p>
          <div className="btnRow">
            <button className="primary" onClick={() => { r.clearChat(); close() }}><CirclePlus />New chat</button>
            <button className="linkBtn" onClick={close}>Cancel</button>
          </div>
        </>}
      </Dialog>}
    </div>
  )
}
