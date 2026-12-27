import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, ChevronRight, CirclePlay, Link2, LoaderCircle, Pencil, Plus, RefreshCw,
  ShieldCheck, Video, X, ChevronDown, Trash2, Scan, Eye, EyeOff,
} from 'lucide-react'
import { cameraUrl, openRing, ringRequest, savedLinks, saveLinks } from './camera.js'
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
    <h3>{verify ? 'Check your verification code' : 'Connect Ring'}</h3>
    {verify ? <>
      <p className="fieldHint">Enter the code Ring sent you to finish signing in.</p>
      <label>Verification code<input className="formInput" autoFocus name="code" autoComplete="one-time-code"
        inputMode="numeric" required maxLength={12} /></label>
      <button type="button" className="linkBtn" disabled={busy} onClick={() => {
        credentials.current = null
        setVerify(false); setShow(false); setError('')
      }}>Start over to request a new code</button>
    </> : <>
      <p className="fieldHint">Sign in with your Ring account to make its cameras and doorbells available to everyone with access to Kronik.</p>
      <label>Email<input className="formInput" name="email" type="email" required autoComplete="username" autoCapitalize="none" /></label>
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
      autoCapitalize="none" required defaultValue={camera?.url} /></label>
    <label>Format<select className="fieldSelect" name="type" defaultValue={camera?.type || 'video'}>
      <option value="video">Video · MP4, WebM or native HLS</option>
      <option value="mjpeg">MJPEG · image stream</option>
    </select></label>
    <p className="fieldHint">Use a direct stream this browser can play. Links are saved on this browser only. Avoid passwords or private tokens in the URL.</p>
    {error && <p role="alert" className="formErr">{error}</p>}
    <button className="primary">{camera ? 'Save changes' : 'Save and view'}</button>
    {camera && <button type="button" className="linkBtn danger" onClick={() => remove ? save(null) : setRemove(true)}>
      <Trash2 />{remove ? 'Confirm removal' : 'Remove camera'}
    </button>}
  </form>
}

export default function Cameras({ view, playing, stop }) {
  const [links, setLinks] = useState(savedLinks)
  const [ring, setRing] = useState({ status: 'loading', cameras: [] })
  const [form, setForm] = useState(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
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
    return () => request.current?.abort()
  }, [])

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
  const change = (camera) => {
    const next = links.filter(c => c.id !== form.camera?.id)
    if (camera) next.push(camera)
    try { saveLinks(next) }
    catch { setError('Allow browser storage to save camera links.'); return }
    setLinks(next)
    if (form.camera && playing?.id === form.camera.id) stop()
    if (camera && !form.camera) view(camera)
    else back()
  }
  const connected = ring.status === 'connected'
  const expired = ring.status === 'expired'
  const cameras = [...ring.cameras.map(c => ({ ...c, type: 'ring' })), ...links]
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
    {cameras.length > 0 && <div className="cameraList">
      {cameras.map(c => <div key={c.id} className="cameraRow">
        <button className="cameraChoice" onClick={() => view(c)}>
          <span className="lens"><CirclePlay /></span>
          <span><strong>{c.name}</strong><small>{c.type === 'ring' ? 'Ring' : c.type === 'mjpeg' ? 'MJPEG' : 'Video link'}
            {counts.get(c.name) > 1 && ' · ' + (c.type === 'ring' ? c.id : new URL(c.url).hostname)}
            {playing?.id === c.id && ' · Selected'}</small></span>
        </button>
        {c.type !== 'ring' && <button className="circle" aria-label={'Edit ' + c.name}
          onClick={() => setForm({ type: 'link', camera: c })}><Pencil /></button>}
      </div>)}
    </div>}
    <div className="cameraSection">
      <div className="fieldTop">
        <span className="fieldLabel">{cameras.length ? 'Connections' : 'Connect a camera'}</span>
        <button className="linkBtn" disabled={busy} onClick={() => refresh(true)}><RefreshCw />Refresh</button>
      </div>
      {connected || busy || ring.status === 'loading' || ring.status === 'error' ?
        <div className="cameraChoice source">
          <span className="lens ringLens"><Video /></span>
          <span><strong>Ring</strong><small>{busy || ring.status === 'loading' ? 'Checking cameras…' : ring.error ||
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
  const [ready, setReady] = useState(false)
  const [error, setError] = useState('')
  const image = camera.type === 'mjpeg'
  useEffect(() => {
    const el = media.current
    const timer = setTimeout(() => fail('No video yet. Check the camera or stream link.'), 25000)
    let close
    function fail(message) {
      clearTimeout(timer)
      setError(message)
      close?.()
      el.removeAttribute('src')
      if (!image) el.load()
    }
    function loaded() { clearTimeout(timer); setReady(true) }
    function failed() { fail('This stream couldn’t play. Check the link and format.') }
    el.addEventListener(image ? 'load' : 'playing', loaded)
    el.addEventListener('error', failed)
    if (camera.type === 'ring') {
      try { close = openRing(camera.id, el, fail) }
      catch { fail('This browser couldn’t connect to Ring.') }
    } else el.src = camera.url
    return () => {
      clearTimeout(timer)
      el.removeEventListener(image ? 'load' : 'playing', loaded)
      el.removeEventListener('error', failed)
      close?.()
      el.removeAttribute('src')
      if (!image) el.load()
    }
  }, [attempt, camera, image])

  return <section className="camera" aria-label="Camera viewer">
    <div className="cameraBar">
      <button className="switchCamera" onClick={choose} aria-label="Switch camera">
        <span className={'lensDot' + (ready && !error ? ' on' : '')} />
        <strong>{camera.name}</strong><ChevronDown />
      </button>
      {image && document.fullscreenEnabled && <button className="circle" aria-label="Full screen" onClick={() => frame.current.requestFullscreen()}><Scan /></button>}
      <button className="circle" onClick={stop} aria-label="Close live view"><X /></button>
    </div>
    <div className="viewFrame" ref={frame}>
      {image ? <img ref={media} referrerPolicy="no-referrer" alt={camera.name} /> :
        <video ref={media} autoPlay muted playsInline controls />}
      {error ? <div role="alert">{error}
        <button className="linkBtn" onClick={() => { setError(''); setReady(false); setAttempt(n => n + 1) }}><RefreshCw />Try again</button>
      </div> : !ready && <div role="status"><LoaderCircle />Connecting…</div>}
    </div>
  </section>
}
