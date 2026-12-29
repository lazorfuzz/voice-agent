import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ChevronRight, CirclePlay, Link2, LoaderCircle, Pencil, Plus, RefreshCw,
  ShieldCheck, Video, X, ChevronDown, Trash2, Scan, Eye, EyeOff, Search, Check, VideoOff, Minimize2,
} from 'lucide-react'
import { cameraLinksKey, cameraUrl, openRing, ringRequest, savedLinks, saveLink, streamFormat } from './camera.js'
import './cameras.css'

function RingForm({ done, back, descriptions }) {
  const [verify, setVerify] = useState(false)
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const credentials = useRef(null)

  async function submit(e) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    if (!verify) credentials.current = { email: form.get('email'), password: form.get('password') }
    setBusy(true)
    setError('')
    try {
      const result = await ringRequest('connect', { ...credentials.current, code: form.get('code') || '' })
      if (result.status === 'verification') setVerify(true)
      else {
        credentials.current = null
        done()
      }
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  return <form className="cameraForm" onSubmit={submit}>
    <button className="linkBtn" type="button" onClick={back} disabled={busy}><ArrowLeft />All cameras</button>
    <h3>{verify ? 'Verify your account' : 'Connect Ring'}</h3>
    {verify ? <>
      <p className="fieldHint">Enter the code Ring sent you to finish signing in.</p>
      <label key="verification">Verification code<input className="formInput" autoFocus name="code" autoComplete="one-time-code"
        inputMode="numeric" required maxLength={12} /></label>
      <button type="button" className="linkBtn" disabled={busy} onClick={() => {
        credentials.current = null
        setVerify(false); setShow(false); setError('')
      }}>Start over to request a new code</button>
    </> : <>
      <p className="fieldHint">Sign in with your Ring account to make its cameras and doorbells available to everyone with access to Kronik.</p>
      <label key="email">Email<input className="formInput" name="email" type="email" required autoComplete="username" autoCapitalize="none" /></label>
      <label>Password<span className="cameraSecret">
        <input className="formInput" name="password" type={show ? 'text' : 'password'} autoComplete="current-password" required />
        <button className="circle" type="button" aria-label={show ? 'Hide password' : 'Show password'} onClick={() => setShow(!show)}>
          {show ? <EyeOff /> : <Eye />}
        </button>
      </span></label>
      {descriptions && <p className="fieldHint">Camera checks and motion alerts during calls send a still to OpenAI for a description.</p>}
      <p className="fieldHint privacy"><ShieldCheck />Kronik keeps a Ring access token. Your password and verification code are used only to sign in.</p>
    </>}
    {error && <p role="alert" className="formErr">{error}</p>}
    <button className="primary" disabled={busy}>{busy ? 'Connecting…' : verify ? 'Verify and connect' : 'Continue'}</button>
  </form>
}

function LinkForm({ camera, back, save }) {
  const [error, setError] = useState('')
  const [remove, setRemove] = useState(false)
  const [format, setFormat] = useState(camera?.type || 'video')
  const manual = useRef(camera && camera.type !== streamFormat(camera.url))
  function submit(e) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    const name = form.get('name').trim()
    if (!name) return setError('Give your camera a name.')
    try {
      const url = cameraUrl(form.get('url'), location.protocol === 'https:')
      save({ name, url, type: form.get('type'), id: camera?.id || crypto.randomUUID() })
    } catch (err) { setError(err.message) }
  }
  return <form className="cameraForm" onSubmit={submit}>
    <button type="button" className="linkBtn" onClick={back}><ArrowLeft />All cameras</button>
    <h3>{camera ? 'Edit camera' : 'Add a camera link'}</h3>
    <label>Camera name<input name="name" className="formInput" placeholder="Front porch" maxLength={80} required defaultValue={camera?.name} /></label>
    <label>Stream URL<input name="url" className="formInput" type="url" placeholder="https://…" autoComplete="off" spellCheck={false}
      autoCapitalize="none" required defaultValue={camera?.url}
      onChange={e => { if (!manual.current) setFormat(streamFormat(e.target.value)) }} /></label>
    <label>Format<select className="fieldSelect" name="type" value={format}
      onChange={e => { manual.current = true; setFormat(e.target.value) }}>
      <option value="video">Video · MP4, WebM or native HLS</option>
      <option value="mjpeg">MJPEG · image stream</option>
    </select></label>
    <p className="fieldHint">Use a direct stream this browser can play. Links are saved on this browser only. Avoid passwords or private tokens in the URL.</p>
    {error && <p role="alert" className="formErr">{error}</p>}
    {remove ? <div className="cameraRemove">
      <p>Remove this camera link from this browser?</p>
      <button type="button" className="linkBtn danger" onClick={() => save(null)}>Confirm removal</button>
      <button type="button" className="linkBtn" onClick={() => setRemove(false)}>Cancel</button>
    </div> : <>
      <button className="primary">{camera ? 'Save changes' : 'Save and view'}</button>
      {camera && <button type="button" className="linkBtn danger" onClick={() => setRemove(true)}>
        <Trash2 />Remove camera
      </button>}
    </>}
  </form>
}

export default function Cameras({ view, playing, stop }) {
  const [links, setLinks] = useState(savedLinks)
  const [ring, setRing] = useState({ status: 'loading', cameras: [] })
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [query, setQuery] = useState('')
  const selectedRow = useRef(null)
  const request = useRef()
  async function refresh(force = false) {
    request.current?.abort()
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    try {
      const data = await ringRequest('cameras' + (force ? '?refresh=1' : ''), undefined, controller.signal)
      if (!controller.signal.aborted) setRing(data)
    } catch (err) {
      if (!controller.signal.aborted) setRing({ status: 'error', error: err.message, cameras: [] })
    } finally { if (!controller.signal.aborted) setBusy(false) }
  }
  useEffect(() => {
    refresh()
    const sync = e => { if (!e.key || e.key === cameraLinksKey) setLinks(savedLinks()) }
    window.addEventListener('storage', sync)
    return () => {
      window.removeEventListener('storage', sync)
      request.current?.abort()
    }
  }, [])

  useEffect(() => {
    if (!form && !query && !busy) selectedRow.current?.scrollIntoView({ block: 'nearest' })
  }, [form, query, busy])

  async function disconnect() {
    setBusy(true)
    try {
      await ringRequest('disconnect', {})
      if (playing?.type === 'ring') stop()
      setForm(null)
      await refresh()
    } catch (err) { setError(err.message) }
    finally { setBusy(false) }
  }

  const back = () => { setForm(null); setError('') }
  const matches = camera => camera.name.toLowerCase().includes(query.trim().toLowerCase())
  const change = (camera) => {
    try { setLinks(saveLink(form.camera, camera)) }
    catch (err) { setError(err.message); return }
    if (!camera || !matches(camera)) setQuery('')
    const active = form.camera && playing?.id === form.camera.id
    if (!camera && active) stop()
    if (camera && (!form.camera || active)) view(camera)
    else back()
  }
  const connected = ring.status === 'connected'
  const expired = ring.status === 'expired'
  const cameras = [...ring.cameras.map(c => ({ ...c, type: 'ring' })), ...links]
  const filtered = cameras.filter(matches)
  const counts = new Map()
  for (const c of cameras) counts.set(c.name, (counts.get(c.name) || 0) + 1)

  if (form?.type === 'ring') return <RingForm descriptions={ring.descriptions} back={back} done={() => { back(); refresh(true) }} />
  if (form?.type === 'link') return <>
    <LinkForm camera={form.camera} back={back} save={change} />
    {error && <p role="alert" className="formErr">{error}</p>}
  </>
  if (form?.type === 'disconnect') return <div className="cameraForm">
    <h3>Disconnect Ring?</h3>
    <p className="fieldHint">This removes Ring access for everyone on this Kronik. Your camera links and Ring account won’t change.</p>
    {error && <p className="formErr" role="alert">{error}</p>}
    <button className="primary" disabled={busy} onClick={disconnect}>Disconnect Ring</button>
    <button className="linkBtn" disabled={busy} onClick={back}>Cancel</button>
  </div>
  return <div className="cameraPicker">
    {(cameras.length > 5 || query) && <div className="cameraFilter">
      <Search />
      <input type="search" className="formInput" aria-label="Find a camera" placeholder={`Search ${cameras.length} cameras`}
        value={query} onChange={e => setQuery(e.target.value)} />
    </div>}
    {query && !filtered.length && <div className="cameraEmpty" role="status">
      No matching cameras
      <button className="linkBtn" onClick={() => setQuery('')}>Clear search</button>
    </div>}
    {filtered.length > 0 && <div className="cameraList" key={query}>
      {filtered.map(c => {
        const selected = playing?.id === c.id
        return <div key={c.id} ref={selected ? selectedRow : null} className={'cameraRow' + (selected ? ' selected' : '')}>
          <button className="cameraChoice" aria-current={selected || undefined} onClick={() => view(c)}>
            <span className="lens">{selected ? <Check /> : <CirclePlay />}</span>
            <span><strong>{c.name}</strong><small>{c.type === 'ring' ? 'Ring' : c.type === 'mjpeg' ? 'MJPEG' : 'Video link'}
              {counts.get(c.name) > 1 && ' · ' + (c.type === 'ring' ? c.id : new URL(c.url).hostname)}
              {selected && ' · Selected'}</small></span>
          </button>
          {c.type !== 'ring' && <button className="circle" aria-label={'Edit ' + c.name}
            onClick={() => setForm({ type: 'link', camera: c })}><Pencil /></button>}
        </div>
      })}
    </div>}
    <div className="cameraSection">
      <div className="fieldTop">
        <span className="fieldLabel">{cameras.length ? 'Connections' : 'Connect a camera'}</span>
        <button className="linkBtn" disabled={busy} onClick={() => refresh(true)}>
          {busy ? <LoaderCircle className="camWait" /> : <RefreshCw />}Refresh
        </button>
      </div>
      {connected || busy || ring.status === 'loading' || ring.status === 'error' ?
        <div className="cameraChoice source">
          <span className="lens ringLens"><Video /></span>
          <span><strong>Ring</strong><small role="status">{busy || ring.status === 'loading' ? 'Checking cameras…' : ring.error ||
            (ring.cameras.length ? 'Connected' : 'No cameras found. Add one in Ring, then refresh.')}</small></span>
          {connected && <button className="linkBtn" disabled={busy} onClick={() => setForm({ type: 'disconnect' })}>Disconnect</button>}
        </div> :
        <button className="cameraChoice source" onClick={() => setForm({ type: 'ring' })}>
          <span className="lens ringLens"><Video /></span>
          <span><strong>{expired ? 'Reconnect Ring' : 'Connect Ring'}</strong>
            <small>{expired ? 'Sign in again to restore your cameras' : 'Find cameras and doorbells automatically'}</small></span>
          <ChevronRight />
        </button>}
      <button className="cameraChoice source" onClick={() => setForm({ type: 'link' })}>
        <span className="lens"><Link2 /></span>
        <span><strong>Add camera link</strong><small>Direct video or MJPEG stream</small></span>
        <Plus />
      </button>
      {expired && <button className="linkBtn" onClick={() => setForm({ type: 'disconnect' })}>Disconnect Ring</button>}
    </div>
  </div>
}

export function Viewer({ camera, choose, stop }) {
  const media = useRef(null)
  const frame = useRef(null)
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState('Connecting…')
  const [error, setError] = useState('')
  const image = camera.type === 'mjpeg'
  useEffect(() => {
    setError('')
    const el = media.current
    const events = new AbortController()
    let close, timer
    function wait(label) {
      clearTimeout(timer)
      timer = setTimeout(() => fail('No video yet. Check the camera or stream link.'), 25000)
      setStatus(label)
    }
    function show(label) { clearTimeout(timer); setStatus(label) }
    function fail(message) {
      cleanup()
      setError(message)
    }
    function listen(name, handler, once = false) {
      el.addEventListener(name, handler, {signal:events.signal, once})
    }
    wait('Connecting…')
    listen('error', () => fail('This stream couldn’t play. Check the link and format.'))
    listen(image ? 'load' : 'playing', () => show('Live'))
    if (!image) {
      // If autoplay is blocked, leave the native play controls accessible.
      listen('canplay', () => {
        if (el.paused) show('Paused')
      }, true)
      listen('pause', () => show(el.ended ? 'Ended' : 'Paused'))
      listen('ended', () => show('Ended'))
      listen('waiting', () => { if (!el.paused) wait('Buffering…') })
    }
    if (camera.type === 'ring') {
      try { close = openRing(camera.id, el, fail) }
      catch { fail('This browser couldn’t connect to Ring.') }
    } else el.src = camera.url
    function cleanup() {
      events.abort()
      clearTimeout(timer)
      close?.()
      el.removeAttribute('src')
      if (!image) el.load()
    }
    return cleanup
  }, [attempt, camera.id, camera.type, camera.url, image])

  const ready = status === 'Live' && !error

  return <section className="camera" aria-label="Camera viewer">
    <div className="cameraBar">
      <button className="switchCamera" onClick={choose} aria-label="Switch camera" title={camera.name}>
        <span className={'lensDot' + (ready ? ' on' : '')} />
        <strong>{camera.name}</strong><ChevronDown />
      </button>
      {!error && !ready && status !== 'Connecting…' && <small role="status">{status}</small>}
      {image && document.fullscreenEnabled && ready && <button className="circle" aria-label="Full screen"
        onClick={() => frame.current.requestFullscreen().catch(() => {})}><Scan /></button>}
      <button className="circle" onClick={stop} aria-label="Close live view"><X /></button>
    </div>
    <div className="viewFrame" ref={frame}>
      {image ? <img ref={media} referrerPolicy="no-referrer" alt={camera.name} /> :
        <video ref={media} autoPlay muted playsInline controls />}
      {image && <button className="circle leaveFullscreen" aria-label="Exit full screen"
        onClick={() => document.exitFullscreen()}><Minimize2 /></button>}
      {error ? <div role="alert"><VideoOff /><p>{error}</p>
        <div className="cameraRecovery">
          <button className="linkBtn" onClick={() => setAttempt(n => n + 1)}><RefreshCw />Try again</button>
          <button className="linkBtn" onClick={choose}>Choose another</button>
        </div>
      </div> : status === 'Ended' ? <div className="cameraEnded">
        <button className="linkBtn" onClick={() => setAttempt(n => n + 1)}><CirclePlay />Replay</button>
      </div> : status === 'Connecting…' && <div role="status"><LoaderCircle className="camWait" />Connecting…</div>}
    </div>
  </section>
}
