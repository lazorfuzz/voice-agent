import { useEffect, useRef, useState } from 'react'
import {
  Car, Cat, Check, ChevronRight, CircleDot, Copy, Lightbulb, MessagesSquare,
  List, Monitor, Plus, Radar, ShoppingBag, Terminal, Thermometer, Trash2, Video,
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
  return <span className="serviceBadge" style={{ color }} aria-hidden="true"><Icon size={19} /></span>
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
      <Field label="Light name" maxLength={48} value={name} placeholder="Desk" onChange={e => update(i, {name:e.target.value})} />
      <Field label="MAC address" value={mac} placeholder="aabbcc112233" onChange={e => update(i, {mac:e.target.value})} />
      <button className="circle" type="button" aria-label={'Remove light ' + (name || i+1)}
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
  const [copied, setCopied] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(callback)
      setCopied('Copied')
    } catch { setCopied('Select the URL to copy it manually.') }
  }

  return <>
    {reusable && <label className="setupPermission">
      <input type="checkbox" name="reuse" checked={reuse} onChange={e => setReuse(e.target.checked)} />
      Use saved developer app
    </label>}
    <div className="fieldHint">{reuse ? 'Check that your app allows this redirect URL.' : <>
      {id === 'nest'
        ? <>Create a <a href="https://developers.google.com/nest/device-access/get-started" target="_blank" rel="noreferrer">Device Access project</a>. Enable Smart Device Management and link a Google web OAuth client.</>
        : <>Create a North American <a href="https://developer.tesla.com/" target="_blank" rel="noreferrer">Tesla Fleet API app</a> for this domain. Kronik will publish the signing key and register your app.</>}
      {' '}Register this exact redirect URL.
    </>}</div>
    <div className="redirectCopy">
      <span>{callback}</span>
      <button className="circle" type="button" aria-label="Copy redirect URL" onClick={copy}>
        {copied === 'Copied' ? <Check /> : <Copy />}
      </button>
    </div>
    {copied && <p className="fieldHint" role="status">{copied}</p>}
    {!reuse && <>
      {id === 'nest' && <Field name="project" label="Device Access project ID" />}
      <Field name="client_id" label="OAuth client ID" />
      <Field name="client_secret" type="password" label="Client secret" />
    </>}
  </>
}

const permissions = {
  opencode: 'Allow background agents to run commands and edit files on the host.',
  imessage: 'Trust these people to use all enabled tools, including home controls and ordering.',
  doordash: 'Allow Kronik to place real orders using my saved payment method.',
}

function prerequisite(id, info) {
  if (id === 'tesla' && !info.callback.startsWith('https:')) return 'Open Kronik on its public HTTPS domain to register Tesla.'
  if (id === 'imessage' && !info.mac) return 'This connection needs Kronik running on a Mac.'
  if (id === 'opencode' && !info.opencode) return <>On the host, put the extracted <a href="https://github.com/anomalyco/opencode/releases" target="_blank" rel="noreferrer">OpenCode binary</a> in ~/.opencode/bin, then reopen Integrations.</>
  if (id === 'doordash' && !info.doordash) return <>Get the approved <a href="https://developer.doordash.com/en-US/docs/cli/tutorials/get_started/" target="_blank" rel="noreferrer">DoorDash CLI</a> and place dd-cli in ~/.local/bin on the host, then reopen Integrations.</>
}

function ConnectForm({ id, info, run, busy, hidden }) {
  const [lights, setLights] = useState(info.lights)
  const [host, setHost] = useState(info.tvHost || '')
  const [devices, setDevices] = useState(null)
  const [note, setNote] = useState('')
  const missing = prerequisite(id, info)
  if (missing) return <p className="fieldHint" hidden={hidden}>{missing}</p>

  async function discover() {
    setNote('')
    const result = await run('discover')
    if (!result) return
    const found = result.devices
    setDevices(found)
    if (id === 'wiz') {
      const fresh = found.filter(d => !lights.some(l => macId(l.mac) === d.mac))
      setLights([...lights, ...fresh.map(d => ({...d, name:''}))])
      setNote(!found.length ? 'No bulbs replied. Check Wi-Fi or add a bulb manually.'
        : fresh.length ? 'Name the new lights below.' : 'Scan complete. Saved bulbs stay on your list.')
    } else {
      setNote(found.length ? 'Select your TV or type its address.' : info.tvHost
        ? 'No TVs replied. Check the saved address below and make sure the TV is awake.'
        : 'No TVs found. Enter the address from your TV’s network settings.')
    }
  }

  function submit(e) {
    e.preventDefault()
    if (id === 'wiz') return run('connect', {lights})
    const input = Object.fromEntries(new FormData(e.currentTarget))
    run('connect', {...input, reuse:input.reuse === 'on', confirm:input.confirm === 'on',
      login:e.nativeEvent.submitter?.name === 'login'})
  }

  return <form onSubmit={submit} hidden={hidden}>
    <fieldset disabled={!!busy}>
      {['wiz','tv'].includes(id) && <>
        <p className="fieldHint">{id === 'wiz'
          ? 'Enable local communication in WiZ. Scanning won’t change any lights.'
          : 'Turn on your TV and connect it to Kronik’s network. Pairing displays a code on the TV.'}</p>
        <button className="sheetAction" type="button" onClick={discover}>
          <Radar />{busy === 'discover' ? 'Looking nearby…' : id === 'tv' ? 'Find nearby TVs' : 'Find nearby lights'}
        </button>
        {note && <p role="status" className="fieldHint">{note}</p>}
      </>}
      {id === 'wiz' && <Lights rows={lights} setRows={setLights} found={devices && new Set(devices.map(d => d.mac))} />}
      {id === 'tv' && <>
        {devices?.map(t => <button type="button" className="command" key={t.host} onClick={() => setHost(t.host)}
          aria-pressed={host === t.host}>{t.name} · {t.host}{host === t.host ? <Check /> : <ChevronRight />}</button>)}
        <Field name="host" label={info.tvHost && host === info.tvHost ? 'Saved TV address' : 'TV address'}
          value={host} onChange={e => setHost(e.target.value)} placeholder="192.168.1.42" />
      </>}
      {['roomba','petlibro'].includes(id) && <>
        <p className="fieldHint">{id === 'roomba'
          ? 'Close the iRobot app. Kronik uses your login once to retrieve the robot’s local credentials.'
          : 'Use your US PetLibro account. Kronik stores a login hash to renew access. Setup won’t dispense food.'}</p>
        <Field name="email" type="email" label="Account email" autoComplete="username" />
        <Field name="password" type="password" label="Password" autoComplete="current-password" />
        {id === 'roomba' && <Field name="host" label="Robot’s local IP address" placeholder="192.168.1.42" />}
      </>}
      {['nest','tesla'].includes(id) && <Provider id={id} callback={info.callback} reusable={info.reusable?.includes(id)} />}
      {id === 'imessage' && <>
        <p className="fieldHint">Sign in to Messages on the Mac. In Privacy &amp; Security, grant Kronik’s Python Full Disk Access.</p>
        <Field name="allow" label="Trusted senders, separated by commas" placeholder="+14155550123, you@example.com" />
        <p className="fieldHint">Saving replaces the whole list. The first sender receives replies and alerts.</p>
      </>}
      {id === 'opencode' && <p className="fieldHint">Kronik adds its local agent and keeps your existing provider settings.</p>}
      {id === 'doordash' && <p className="fieldHint">Verify your saved address or sign in using the browser on the host. Setup won’t place an order.</p>}
      {permissions[id] && <label className="setupPermission">
        <input type="checkbox" name="confirm" required />{permissions[id]}
      </label>}
      {(id !== 'wiz' || lights.length > 0) && <button className="primary">
        {busy === 'connect' ? 'Checking…' : services[id][3]}
      </button>}
      {id === 'doordash' && <button name="login" className="sheetAction">
        {busy === 'login' ? 'Finish sign-in on the host…' : 'Sign in on host'}
      </button>}
    </fieldset>
  </form>
}

function DeviceExtras({ id, busy, run, info }) {
  if (id === 'tesla' && info.callback.startsWith('https:')) return (
    <a className="sheetAction" href={'https://tesla.com/_ak/' + location.hostname}>Add virtual key in the Tesla app</a>
  )
  if (id === 'tv') return <details className="tvSearch">
    <summary>Enable in-app search</summary>
    <p className="fieldHint">Turn on ADB debugging on the TV and approve the host when prompted.</p>
    <button className="linkBtn" disabled={!!busy} onClick={() => run('adb')}>{busy === 'adb' ? 'Checking…' : 'Check app search'}</button>
  </details>
}

function Setup({ id, info, resume, back, reload }) {
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [step, setStep] = useState(null)
  const [searchReady, setSearchReady] = useState(false)
  const name = services[id][0]
  const linked = info.enabled.includes(id)
  const ticket = useRef(null)
  const active = useRef(true)
  const title = useRef(null)
  const request = (action, body) => integrations('/' + id + '/' + action, body)
  const cancel = key => key && request('cancel', {ticket:key}).catch(() => {})

  async function run(action, data = {}) {
    setError('')
    setSearchReady(false)
    setBusy(data.login ? 'login' : action)
    try {
      const result = await request(action, data)
      if (result.status === 'ok' && action !== 'discover' && action !== 'adb') {
        window.dispatchEvent(new Event('kronik:integrations'))
        reload()
      }
      if (!active.current) { cancel(result.ticket); return }
      if (action === 'discover') return result
      if (action === 'adb') return setSearchReady(true)
      if (result.status === 'authorize') {
        try { sessionStorage.setItem('kronik.link', JSON.stringify({id, ticket:result.ticket})) }
        catch {
          cancel(result.ticket)
          throw new Error('Allow site storage to finish sign-in, then try again.')
        }
        location.assign(result.url)
      } else if (result.ticket) {
        ticket.current = result.ticket
        setStep(result)
      } else {
        ticket.current = null
        setStep({status: action === 'disconnect' ? 'off' : 'saved'})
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

  useEffect(() => {
    if (step?.status !== 'pin') title.current.focus({preventScroll:true})
    title.current.closest('dialog')?.scrollTo(0, 0)
  }, [step])

  function content() {
    if (busy === 'authorize') return <p role="status">Looking up devices…</p>
    switch (step?.status) {
      case 'off':
      case 'saved':
        return <>
          <p className="setupSuccess" role="status"><Check />{step.status === 'off' ? 'Disconnected' : 'Settings saved'}</p>
          {step.status === 'saved' && id === 'imessage' && <p className="fieldHint">Allow Messages automation on the Mac when prompted. Only new messages will be processed.</p>}
          {step.status === 'saved' && <DeviceExtras {...{id, busy, run, info}} />}
          <button className="primary" onClick={back}>Done</button>
        </>
      case 'remove':
        return <>
          <p className="fieldHint">Disconnect {name} for everyone using Kronik? Routines that rely on it will stop working. This won’t delete the provider account or sign out other apps.</p>
          <button className="primary" disabled={!!busy} onClick={() => { setError(''); setStep(null) }}>Keep connected</button>
          <button className="linkBtn danger" disabled={!!busy} onClick={() => run('disconnect')}>Confirm disconnect</button>
        </>
      case 'choose':
        return <>
          <span className="fieldLabel">Which device should Kronik use?</span>
          {step.choices.map((label,index) => <button key={index} disabled={!!busy} className="command"
            onClick={() => run('choose', {index, ticket:step.ticket})}>{label}<ChevronRight /></button>)}
        </>
      case 'pin':
        return <form onSubmit={e => {
          e.preventDefault()
          run('pin', {ticket:step.ticket, pin:e.currentTarget.elements.pin.value})
        }}>
          <fieldset disabled={!!busy}>
            <Field name="pin" label="Code on the TV" autoFocus autoComplete="one-time-code" maxLength={6}
              pattern="[a-fA-F0-9]{6}" title="Enter the six characters shown on the TV" />
            <button className="primary">{busy ? 'Pairing…' : 'Finish pairing'}</button>
            <button type="button" className="linkBtn" onClick={() => {
              cancel(ticket.current)
              ticket.current = null
              setStep(null)
            }}>Back to TV selection</button>
          </fieldset>
        </form>
      default:
        return linked && <DeviceExtras {...{id, busy, run, info}} />
    }
  }

  return <section className="setup" aria-busy={!!busy}>
    <div className="setupNav">
      <Badge id={id} />
      <div ref={title} tabIndex={-1}><strong>{name}</strong>
        {linked && !step && <span className="serviceState linked">Enabled</span>}
      </div>
      <button className="linkBtn" aria-label="All integrations" onClick={back}><List />All services</button>
    </div>
    {busy !== 'authorize' && (!step || step.status === 'pin' || step.status === 'remove') &&
      <ConnectForm {...{id, info, run, busy}} hidden={!!step} />}
    {content()}
    {searchReady && <p role="status" className="setupSuccess"><Check />App search is ready.</p>}
    {error && <p role="alert" className="formErr">{error}</p>}
    {linked && !step && <button className="linkBtn danger" disabled={!!busy} onClick={() => {
      setError(''); setSearchReady(false); setStep({status:'remove'})
    }}>Disconnect {name}</button>}
  </section>
}

function resumeLink() {
  if (location.hash !== '#finish-link') return null
  history.replaceState(null, '', location.pathname + location.search)
  try {
    const saved = sessionStorage.getItem('kronik.link')
    sessionStorage.removeItem('kronik.link')
    const step = saved && JSON.parse(saved)
    if (step?.ticket && ['nest','tesla'].includes(step.id)) return step
  } catch { /* Another tab or storage restrictions can prevent resuming. */ }
  return {error:'Sign-in expired. Reopen the service and start again in this tab.'}
}

const groups = {
  'Home & devices': ['wiz','tv','ring','nest','roomba','petlibro','tesla'],
  'Apps & services': ['doordash','imessage','opencode'],
}

export default function Integrations({ cameras }) {
  const [info, setInfo] = useState(null)
  const [error, setError] = useState('')
  const [resume, setResume] = useState(resumeLink)
  const [id, select] = useState(resume?.id)
  const reload = () => integrations().then(data => { setInfo(data); setError('') }).catch(e => setError(e.message))
  useEffect(() => { reload() }, [])
  return <>
    {error && <><p className="formErr" role="alert">{error}</p><button className="linkBtn" onClick={reload}>Try again</button></>}
    {resume?.error && <p className="formErr" role="alert">{resume.error}</p>}
    {!info && !error && <p className="fieldHint">Checking connections…</p>}
    {info && (id ? <Setup id={id} resume={resume} back={() => { setResume(null); select(null) }} info={info} reload={reload} /> :
      <div className="serviceList">
        {Object.entries(groups).map(([group, ids]) => <section key={group}>
          <h3>{group}</h3>
          {ids.map(key => {
            const enabled = info.enabled.includes(key)
            return <button className="serviceRow" key={key} onClick={key === 'ring' ? cameras : () => { setResume(null); select(key) }}>
              <Badge id={key} />{services[key][0]}
              <span className={'serviceState' + (enabled ? ' linked' : '')}>{enabled ? 'Enabled' : key === 'ring' ? 'Manage' : 'Set up'}</span>
              <ChevronRight size={15} />
            </button>
          })}
        </section>)}
        <p className="fieldHint">Changes apply to the household. Start a new voice call to use updated tools.</p>
      </div>)}
  </>
}
