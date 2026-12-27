import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft, Car, Cat, Check, ChevronRight, CircleDot, Copy, Lightbulb, MessagesSquare,
  Monitor, Plus, Radar, ShoppingBag, Terminal, Thermometer, Trash2, Video,
} from 'lucide-react'
import { integrations } from './camera.js'
import './integrations.css'

const services = {
  wiz: ['WiZ lights', Lightbulb, '#ffd589', 'Save lights'],
  tv: ['Google & Android TV', Monitor, '#a9c8ff', 'Show code on TV'],
  ring: ['Cameras', Video, '#91ded6'],
  nest: ['Google Nest', Thermometer, '#ffab88', 'Continue with Google'],
  roomba: ['iRobot Roomba', CircleDot, '#c4b4ff', 'Find robots'],
  petlibro: ['PetLibro', Cat, '#f8acca', 'Find feeders'],
  tesla: ['Tesla', Car, '#ff9c95', 'Continue with Tesla'],
  doordash: ['DoorDash', ShoppingBag, '#ffb483', 'Verify existing login'],
  imessage: ['iMessage', MessagesSquare, '#9fe2aa', 'Save trusted senders'],
  opencode: ['OpenCode', Terminal, '#acb7ff', 'Enable OpenCode'],
}

function Badge({ id }) {
  const [, Icon, color] = services[id]
  return <span className="serviceBadge" style={{ color }}><Icon size={19} /></span>
}

function Field({ label, ...props }) {
  return <label className="setupField">{label}
    <input className="formInput" required autoCapitalize="none" spellCheck="false" autoComplete="off" {...props} />
  </label>
}

function macId(value) {
  return value.toLowerCase().replace(/[:-]/g, '')
}

function Lights({ rows, setRows, found }) {
  function update(index, changes) {
    setRows(rows.map((r, i) => i === index ? { ...r, ...changes } : r))
  }
  return <>
    {rows.map(({ name, mac }, i) => <div key={i} className="setupLight">
      <Field label="Light name" value={name} placeholder="Desk" onChange={e => update(i, {name:e.target.value})} />
      <Field label="MAC address" value={mac} placeholder="aabbcc112233" onChange={e => update(i, {mac:e.target.value})} />
      <button className="circle" type="button" aria-label={'Remove light ' + (i+1)}
        onClick={() => setRows(rows.filter((_, j) => i !== j))}><Trash2 size={16} /></button>
      {found && mac && <span className={'bulbReply' + (found.has(macId(mac)) ? ' found' : '')}>
        {found.has(macId(mac)) ? 'Found nearby' : 'No reply on last scan'}
      </span>}
    </div>)}
    <button className="linkBtn" type="button" onClick={() => setRows([...rows, {name:'', mac:''}])}>
      <Plus />Add manually
    </button>
  </>
}

function Provider({ id, callback, reusable }) {
  const [reuse, setReuse] = useState(reusable)
  const [copied, setCopied] = useState(false)
  return <>
    <div className="fieldHint">{id === 'nest'
      ? <>Create a <a href="https://developers.google.com/nest/device-access/get-started" target="_blank" rel="noreferrer">Device Access project</a> and a Google web OAuth client. Enable Smart Device Management and link the client to your project.</>
      : <>Create a North American <a href="https://developer.tesla.com/" target="_blank" rel="noreferrer">Tesla Fleet API app</a> for this domain. Kronik will publish the signing key and register your app.</>}
      {' '}Register this exact redirect URL.
    </div>
    <button className="redirectCopy" type="button" onClick={async () => {
      try { await navigator.clipboard.writeText(callback); setCopied(true) }
      catch { window.prompt('Copy the redirect URL', callback) }
    }}><span>{callback}</span>{copied ? <Check /> : <Copy />}</button>
    {reusable && <label className="setupPermission">
      <input type="checkbox" name="reuse" checked={reuse} onChange={e => setReuse(e.target.checked)} />
      Use saved developer app
    </label>}
    {!reuse && <>{id === 'nest' && <Field name="project" label="Device Access project ID" />}
    <Field name="client_id" label="OAuth client ID" />
    <Field name="client_secret" type="password" label="Client secret" /></>}
  </>
}

function Permissions({ id }) {
  return <label className="setupPermission">
    <input type="checkbox" name="confirm" required />
    {{opencode:'Allow background agents to run commands and edit files on the host.',
      imessage:'Trust these people to use all enabled tools, including home controls and ordering.',
      doordash:'Allow Kronik to place real orders using my saved payment method.'}[id]}
  </label>
}

function Setup({ id, info, resume, back, reload }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [note, setNote] = useState('')
  const [step, setStep] = useState(null)
  const [lights, setLights] = useState(info.lights)
  const [tvs, setTvs] = useState([])
  const [host, setHost] = useState(info.tvHost || '')
  const [found, setFound] = useState(null)
  const [name,,, action] = services[id]
  const linked = info.enabled.includes(id)
  const ticket = useRef(null)
  const active = useRef(true)
  const request = (action, body) => integrations('/' + id + '/' + action, body)
  const cancel = key => key && request('cancel', {ticket:key}).catch(() => {})
  const unavailable = (['opencode','doordash'].includes(id) && !info[id]) ||
    (id === 'imessage' && !info.mac) || (id === 'tesla' && !info.callback.startsWith('https:'))

  async function run(action, data = {}) {
    setError('')
    setNote('')
    setBusy(action === 'discover' ? 'Looking nearby…' : data.login ? 'Finish sign-in on the host…' : 'Checking…')
    try {
      const result = await request(action, data)
      if (!active.current) { cancel(result.ticket); return }
      if (action === 'discover') {
        const devices = result.devices
        if (id === 'wiz') {
          setFound(new Set(devices.map(d => d.mac)))
          const fresh = devices.filter(d => !lights.some(l => macId(l.mac) === d.mac))
          setLights([...lights, ...fresh.map(d => ({...d, name:''}))])
          setNote(devices.length ? (fresh.length ? 'Name the new lights below.' : 'Scan complete. Saved bulbs stay on your list.') : 'No bulbs replied. Check Wi-Fi or add a bulb manually.')
        } else {
          setTvs(devices)
          setNote(devices.length ? 'Select your TV or type its address.' : info.tvHost
            ? 'No TVs replied. Check the saved address below and make sure the TV is awake.'
            : 'No TVs found. Enter the address from your TV’s network settings.')
        }
      } else if (result.status === 'authorize') {
        sessionStorage.setItem('kronik.link', JSON.stringify({id, ticket:result.ticket}))
        location.assign(result.url)
      } else if (result.ticket) {
        ticket.current = result.ticket
        setStep(result)
      } else if (action === 'adb') {
        setNote('App search is ready.')
      } else {
        ticket.current = null
        setStep({status: action === 'disconnect' ? 'off' : 'saved'})
        reload()
      }
    } catch (e) {
      setError(e.message)
      if (data.ticket) { ticket.current = null; setStep(null) }
    } finally {
      if (active.current) setBusy('')
    }
  }

  useEffect(() => {
    if (resume) run('authorize', {ticket:resume.ticket})
    return () => { active.current = false; cancel(ticket.current) }
  }, [])

  function submit(e) {
    e.preventDefault()
    const input = Object.fromEntries(new FormData(e.currentTarget, e.nativeEvent.submitter))
    if (step?.status === 'pin') return run('pin', {ticket:step.ticket, pin:input.pin})
    if (id === 'wiz') return run('connect', {lights})
    run('connect', {...input, reuse:input.reuse === 'on', confirm:input.confirm === 'on', login:input.login === 'yes'})
  }

  return <section className="setup" aria-busy={!!busy}>
    <div className="setupNav">
      <button className="circle" aria-label="All integrations" onClick={back}><ArrowLeft /></button>
      <Badge id={id} /><strong>{name}</strong>
    </div>
    {step?.status === 'off' || step?.status === 'saved' ? <>
      <div className="setupSuccess"><Check size={18} />{step.status === 'off' ? 'Disconnected' : 'Settings saved'}</div>
      {step.status === 'saved' && id === 'imessage' && <p className="fieldHint">Allow Messages automation on the Mac when prompted. Only new messages will be processed.</p>}
      {step.status === 'saved' && id === 'tesla' && <a className="primary" href={'https://tesla.com/_ak/' + location.hostname}>Add virtual key in the Tesla app</a>}
      {step.status === 'saved' && id === 'tv' && <TvSearch run={run} busy={busy} />}
      <button className="primary" onClick={back}>Done</button>
    </> : step?.status === 'remove' ? <>
      <p className="fieldHint">Disconnect {name} for everyone using Kronik? Routines that rely on it will stop working. This won’t delete the provider account or sign out other apps.</p>
      <button className="primary" disabled={!!busy} onClick={() => run('disconnect')}>Confirm disconnect</button>
      <button className="linkBtn" disabled={!!busy} onClick={() => setStep(null)}>Keep connected</button>
    </> : step?.status === 'choose' ? <>
      <span className="fieldLabel">Which device should Kronik use?</span>
      {step.choices.map((label,index) => <button key={index} disabled={!!busy} className="command"
        onClick={() => run('choose', {index, ticket:step.ticket})}>{label}<ChevronRight /></button>)}
    </> : <form onSubmit={submit}>
      <fieldset disabled={!!busy}>
        {step?.status === 'pin' ? <>
          <Field name="pin" label="Code on the TV" autoFocus autoComplete="one-time-code" maxLength={6} pattern="[a-fA-F0-9]{6}" title="Enter the six characters shown on the TV" />
          <button className="primary">Finish pairing</button>
        </> : <>
          {id === 'wiz' && <p className="fieldHint">Turn on local communication in WiZ. Discovery leaves the lights as they are, including bulbs that are off.</p>}
          {id === 'tv' && <p className="fieldHint">Turn on your TV and connect it to the same network as Kronik. Pairing displays a code on the screen.</p>}
          {['wiz','tv'].includes(id) && <button className="sheetAction" type="button" onClick={() => run('discover')}>
            <Radar />Find nearby {id === 'tv' ? 'TVs' : 'lights'}</button>}
          {note && <p role="status" className="fieldHint">{note}</p>}
          {id === 'wiz' && <Lights rows={lights} setRows={setLights} found={found} />}
          {id === 'tv' && <>
            {tvs.map(t => <button type="button" className="command" key={t.host} onClick={() => setHost(t.host)}>
              {t.name} · {t.host}<ChevronRight /></button>)}
            <Field name="host" label={info.tvHost && host === info.tvHost ? 'Saved TV address' : 'TV address'} value={host} onChange={e => setHost(e.target.value)} placeholder="192.168.1.42" />
          </>}
          {['roomba','petlibro'].includes(id) && <>
            <p className="fieldHint">{id === 'roomba'
              ? 'Close the iRobot app. Kronik uses your login once to retrieve the robot’s local credentials.'
              : 'Use your US PetLibro account. Kronik stores a login hash to renew access. Setup won’t dispense food.'}</p>
            <Field name="email" type="email" label="Account email" autoComplete="username" />
            <Field name="password" type="password" label="Password" autoComplete="current-password" />
            {id === 'roomba' && <Field name="host" label="Robot’s local IP address" placeholder="192.168.1.42" />}
          </>}
          {['nest','tesla'].includes(id) && (unavailable
            ? <p className="fieldHint">Open Kronik on its public HTTPS domain to register Tesla.</p>
            : <Provider id={id} callback={info.callback} reusable={info.reusable?.includes(id)} />)}
          {id === 'imessage' && (info.mac ? <>
            <p className="fieldHint">On the Mac, sign in to Messages. Grant Kronik’s Python Full Disk Access in Privacy &amp; Security. The first sender receives alerts. Saving replaces the whole list.</p>
            <Field name="allow" label="Trusted senders, separated by commas" placeholder="+14155550123, you@example.com" />
          </> : <p className="fieldHint">This connection needs Kronik running on a Mac.</p>)}
          {id === 'opencode' && <p className="fieldHint">{info.opencode
            ? 'Kronik adds its local agent and keeps your existing provider settings.'
            : <>On the host, put the extracted <a href="https://github.com/anomalyco/opencode/releases" target="_blank" rel="noreferrer">OpenCode binary</a> in ~/.opencode/bin, then reopen Integrations.</>}</p>}
          {id === 'doordash' && <p className="fieldHint">{info.doordash
            ? 'Verify your saved address or sign in using the browser on the host. Setup won’t place an order.'
            : <>Get the approved <a href="https://developer.doordash.com/en-US/docs/cli/tutorials/get_started/" target="_blank" rel="noreferrer">DoorDash CLI</a> and place dd-cli in ~/.local/bin on the host, then reopen Integrations.</>}</p>}
          {!unavailable && <>
            {['opencode','imessage','doordash'].includes(id) && <Permissions id={id} />}
            <button className="primary" disabled={id === 'wiz' && !lights.length}>{action}</button>
            {id === 'doordash' && <button name="login" value="yes" className="sheetAction">Sign in on host</button>}
          </>}
        </>}
      </fieldset>
    </form>}
    {linked && !step && id === 'tv' && <TvSearch run={run} busy={busy} />}
    {linked && !step && id === 'tesla' && <a href={'https://tesla.com/_ak/' + location.hostname}>Add virtual key in the Tesla app</a>}
    {busy && <p role="status" className="fieldHint">{busy}</p>}
    {note && step && <p role="status" className="fieldHint">{note}</p>}
    {error && <p role="alert" className="formErr">{error}</p>}
    {linked && !step && <button className="linkBtn danger" disabled={!!busy} onClick={() => setStep({status:'remove'})}>Disconnect {name}</button>}
  </section>
}

function TvSearch({ run, busy }) {
  return <><p className="fieldHint">For in-app search, enable ADB debugging on the TV and approve the host when prompted.</p>
    <button className="linkBtn" disabled={!!busy} onClick={() => run('adb')}>Check app search</button></>
}

export default function Integrations({ cameras }) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [resume, setResume] = useState(() => {
    if (location.hash !== '#finish-link') return null
    history.replaceState(null, '', location.pathname + location.search)
    const saved = sessionStorage.getItem('kronik.link')
    sessionStorage.removeItem('kronik.link')
    try {
      const step = saved && JSON.parse(saved)
      return ['nest','tesla'].includes(step?.id) ? step : null
    } catch { return null }
  })
  const [id, select] = useState(resume?.id)
  const reload = () => integrations().then(data => { setInfo(data); setError('') }).catch(e => setError(e.message))
  useEffect(() => { reload() }, [])
  return <>
    {error && <><p className="formErr" role="alert">{error}</p><button className="linkBtn" onClick={reload}>Try again</button></>}
    {!info && !error && <p className="fieldHint">Checking connections…</p>}
    {info && (id ? <Setup id={id} resume={resume?.id === id ? resume : null} back={() => { setResume(null); select(null) }} info={info} reload={reload} /> :
      <div className="serviceList">
        {Object.entries(services).map(([key, [label]]) => {
          const enabled = info.enabled.includes(key)
          return <button className="serviceRow" key={key} onClick={key === 'ring' ? cameras : () => select(key)}>
            <Badge id={key} />{label}
            <span className={enabled ? 'linked' : ''}>{enabled ? 'Enabled' : key === 'ring' ? 'Manage' : 'Set up'}</span>
            <ChevronRight size={15} />
          </button>
        })}
        <p className="fieldHint">Changes apply to the household. Start a new voice call to use updated tools.</p>
      </div>)}
  </>
}
