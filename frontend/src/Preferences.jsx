import { useEffect, useState } from 'react'
import { ChevronRight, Mic, Pencil, Play, Plus, Square, Trash2, Video, X } from 'lucide-react'
import SkylinePicker from './SkylinePicker.jsx'
import './preferences.css'

function ProfileError({ r }) {
  return r.profileError && <p className="formErr" role="alert">{r.profileError}{' '}
    <button type="button" className="linkBtn" onClick={r.loadProfiles}>Retry</button>
  </p>
}

function PersonaEditor({ r, persona, close }) {
  const [selected, setVoice] = useState(persona.voice)
  const voice = selected || r.voices[0] || ''
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const playing = voice && r.previewingVoice === voice
  useEffect(() => r.stopPreview, [r.stopPreview])

  async function save(event) {
    event.preventDefault()
    const data = new FormData(event.currentTarget)
    setError('')
    setSaving(true)
    r.stopPreview()
    try {
      const saved = await r.savePersona({
        key: persona.key, voice, label: data.get('label').trim(),
        personality: data.get('personality').trim(), greeting: data.get('greeting').trim(),
      })
      r.setPersona(saved.key)
      close()
    } catch (err) {
      setError(err.message || 'Couldn’t save your persona. Try again.')
    } finally { setSaving(false) }
  }

  return <form onSubmit={save} className="personaEditor" aria-label={persona.key ? 'Edit persona' : 'New persona'}>
    <fieldset disabled={saving}>
      <legend>{persona.key ? 'Edit persona' : 'New persona'}</legend>
      <label>Name
        <input name="label" className="formInput" required autoFocus autoComplete="off"
          defaultValue={persona.label} placeholder="e.g. Nova" />
      </label>
      <label>Personality
        <textarea name="personality" className="formArea" rows={4} required defaultValue={persona.personality}
          placeholder="How should they sound? Try “Calm and direct, with a dry sense of humor.”" />
      </label>
      <label><span>Greeting <small>Optional</small></span>
        <input name="greeting" className="formInput" defaultValue={persona.greeting} placeholder="How should they say hello?" />
      </label>
      <div className="prefField">
        <label htmlFor="personaVoice">Voice</label>
        <div className="voiceSample">
          <select id="personaVoice" className="fieldSelect" required value={voice}
            onChange={e => { r.stopPreview(); setVoice(e.target.value) }}>
            {!r.voices.includes(voice) && <option value="" disabled>
              {r.profileError ? 'Voices unavailable' : r.voices.length ? 'Choose a voice' : 'Loading voices…'}
            </option>}
            {r.voices.map(v => <option key={v} value={v}>{v.replaceAll('_', ' ')}</option>)}
          </select>
          <button type="button" className="previewBtn" disabled={!voice || !r.voices.length}
            onClick={() => r.previewVoice(voice)}>
            {playing ? <><Square />Stop</> : <><Play />Preview</>}
          </button>
        </div>
        {r.previewError && <p role="alert" className="formErr">{r.previewError}</p>}
        <ProfileError r={r} />
      </div>
      {error && <p role="alert" className="formErr">{error}</p>}
      <div className="prefActions">
        <button className="primary" disabled={!r.voices.includes(voice)}>
          {saving ? 'Saving…' : persona.key ? 'Save changes' : 'Create persona'}
        </button>
        <button type="button" className="linkBtn" onClick={close}>Cancel</button>
      </div>
    </fieldset>
  </form>
}

function ConfirmRemoval({ question, action, cancel, remove }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function confirm() {
    setBusy(true)
    try { await remove() }
    catch (err) { setError(err.message || 'Couldn’t remove this item.') }
    finally { setBusy(false) }
  }
  return <div className="confirmRemoval" role="group" aria-label={question}>
    <p>{question}</p>
    {error && <p role="alert" className="formErr">{error}</p>}
    <div className="prefActions">
      <button className="linkBtn" autoFocus disabled={busy} onClick={cancel}>Cancel</button>
      <button className="linkBtn danger" disabled={busy} onClick={confirm}>{action}</button>
    </div>
  </div>
}

function Speakers({ r, who }) {
  const [adding, setAdding] = useState(false)
  const [remove, setRemove] = useState('')
  useEffect(() => {
    r.loadSpeakers()
    window.addEventListener('online', r.loadSpeakers)
    return () => {
      window.removeEventListener('online', r.loadSpeakers)
      r.cancelEnrollment()
    }
  }, [r.loadSpeakers, r.cancelEnrollment])
  if (!r.speakersReady) return <p className="fieldHint" role="status">
    {r.enrollError ? <>{r.enrollError} <button className="linkBtn" onClick={r.loadSpeakers}>Retry</button></> : 'Loading allowed speakers…'}
  </p>
  async function enroll(event) {
    event.preventDefault()
    const name = new FormData(event.currentTarget).get('name')?.trim()
    if (name && await r.enrollVoice(name)) setAdding(false)
  }
  return <div className="prefField speakers">
    <div className="fieldTop">
      <span className="fieldLabel">Allowed speakers</span>
      {!adding && !remove && !r.connected && !r.connecting &&
        <button className="linkBtn" onClick={() => setAdding(true)}><Plus />Enroll</button>}
    </div>
    {adding ? <form className="enrollForm" onSubmit={enroll}>
      <label>Speaker name
        <input name="name" className="formInput" required autoFocus autoComplete="off" disabled={r.enrolling}
          pattern=".*[\p{L}\p{N}].*" title="Enter a name with a letter or number." placeholder="Whose voice is this?" />
      </label>
      <p className="fieldHint" role="status">{r.enrolling ? r.enrollLabel || 'Starting…'
        : 'Speak naturally for six seconds. Kronik saves a voice profile for ambient calls.'}</p>
      <div className="prefActions">
        <button className="primary" disabled={r.enrolling}><Mic />{r.enrolling ? 'Enrolling…' : 'Record voice'}</button>
        <button type="button" className="linkBtn" onClick={() => { r.cancelEnrollment(); setAdding(false) }}>Cancel</button>
      </div>
    </form> : remove ? <ConfirmRemoval action="Remove speaker" cancel={() => { setRemove(''); r.cancelEnrollment() }}
      question={`Remove ${remove}?${r.enrolled.length === 1 ? ' Anyone will be able to wake ' + who + '.' : ''}`}
      remove={async () => { if (await r.deleteSpeaker(remove)) setRemove('') }} /> : <>
      <p className="fieldHint">{r.enrolled.length
        ? `Only these voices can wake ${who}.`
        : `Anyone can wake ${who} until you enroll a voice.`}
        {(r.connected || r.connecting) && ' End the call to record a new voice.'}</p>
      {!!r.enrolled.length && <div className="chips">
        {r.enrolled.map(n => <button className="chip" key={n} aria-label={'Remove ' + n} onClick={() => setRemove(n)}>
          {n}<X /></button>)}
      </div>}
    </>}
    {r.enrollError && <p role="alert" className="formErr">{r.enrollError}</p>}
  </div>
}

export default function Preferences({ r, who, close, cameras, children }) {
  const [editing, setEditing] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const current = r.personaList.find(p => p.key === r.persona)
  const inCall = r.connected || r.connecting
  if (editing) return <PersonaEditor r={r} persona={editing} close={() => setEditing(null)} />

  return <div className="preferences">
    <div className="prefField">
      <div className="fieldTop">
        <label className="fieldLabel" htmlFor="persona">Persona</label>
        {!inCall && !deleting && <button className="linkBtn" onClick={() => setEditing({})}><Plus />New persona</button>}
      </div>
      <select className="fieldSelect" id="persona" value={r.persona} disabled={inCall || deleting || !r.personaList.length}
        onChange={e => r.setPersona(e.target.value)}>
        {!r.personaList.length && <option value={r.persona}>{who}</option>}
        {['Built-in', 'Custom'].map((label, i) => {
          const list = r.personaList.filter(p => !!p.builtin === (i === 0))
          return list.length > 0 && <optgroup key={label} label={label}>
            {list.map(p => <option key={p.key} value={p.key}>{p.label}</option>)}
          </optgroup>
        })}
      </select>
      <ProfileError r={r} />
      {current && !current.builtin && !inCall && (deleting
        ? <ConfirmRemoval question={`Delete “${current.label}” for everyone?`} action="Delete persona"
          cancel={() => setDeleting(false)} remove={async () => { await r.deletePersona(current.key); setDeleting(false) }} />
        : <div className="prefActions">
          <button className="linkBtn" onClick={() => setEditing(current)}><Pencil />Edit</button>
          <button className="linkBtn danger" onClick={() => setDeleting(true)}><Trash2 />Delete</button>
        </div>)}
      {inCall && <p className="fieldHint">End the call to change persona or ambient mode.</p>}
    </div>
    <div className="prefField">
      <label className="fieldLabel" htmlFor="microphone">Microphone</label>
      <select className="fieldSelect" id="microphone" value={r.selectedMic}
        disabled={r.enrolling || r.connecting || r.switchingMic} onChange={e => r.changeMic(e.target.value)}>
        {r.mics.length ? r.mics.map(m => <option key={m.id} value={m.id}>{m.label}</option>)
          : <option value="">Default microphone</option>}
      </select>
      {r.micError && <p className="formErr" role="alert">{r.micError}</p>}
    </div>
    <div className="ambientPreference">
      <button className="fieldTop" role="switch" aria-label="Ambient mode" aria-checked={r.ambient}
        aria-describedby="ambientHelp" disabled={inCall || r.enrolling} onClick={() => r.setAmbient(!r.ambient)}>
        <span className="rowText">
          <span className="fieldLabel">Ambient mode</span>
          <span className="fieldHint" id="ambientHelp">During calls, respond only to “Hey {who}”.</span>
        </span>
        <span aria-hidden="true" className={'toggle' + (r.ambient ? ' on' : '')}><span /></span>
      </button>
      {r.ambient && <Speakers r={r} who={who} />}
    </div>
    <div className="prefLinks">
      {children}
      <button className="sheetAction" onClick={cameras}><Video />Cameras<ChevronRight /></button>
    </div>
    <SkylinePicker />
    <button className="primary" onClick={close}>Done</button>
    {location.hostname.endsWith('.ngrok.app') && (
      <form className="logout" action="/auth/logout" method="post"><button className="linkBtn">Sign out</button></form>
    )}
  </div>
}
