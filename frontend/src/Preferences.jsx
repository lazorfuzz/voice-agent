import { useState } from 'react'
import { Video, Play, Plus } from 'lucide-react'

export default function Preferences({ r, who, close }) {
  const [personaForm, setPersonaForm] = useState(null)   // null | {key?, label, personality, voice}
  const [personaErr, setPersonaErr] = useState('')
  const [savingPersona, setSavingPersona] = useState(false)
  const cur = r.personaList.find((p) => p.key === r.persona)
  const builtins = r.personaList.filter((p) => p.builtin)
  const customs = r.personaList.filter((p) => !p.builtin)

  const startNew = () => { setPersonaErr(''); setPersonaForm({ label: '', personality: '', voice: r.voices[0] || 'alba' }) }
  const startEdit = (p) => { setPersonaErr(''); setPersonaForm({ key: p.key, label: p.label, personality: p.personality, voice: p.voice }) }
  const savePersonaForm = async () => {
    setSavingPersona(true); setPersonaErr('')
    try {
      const saved = await r.savePersona(personaForm)
      r.setPersona(saved.key)
      setPersonaForm(null)
    } catch (err) { setPersonaErr(err.message || 'Could not save') }
    finally { setSavingPersona(false) }
  }

  const enroll = () => {
    const nm = prompt('Whose voice are you enrolling?')
    if (nm) r.enrollVoice(nm)
  }

  return (
    <>
      <div className="field">
        <div className="fieldTop">
          <span className="fieldLabel">Persona</span>
          {!personaForm && (
            <button className="linkBtn" disabled={r.connected || r.connecting} onClick={startNew}><Plus /> New persona</button>
          )}
        </div>

        {!personaForm && (
          <>
            <select
              className="fieldSelect" aria-label="Persona"
              value={r.persona}
              disabled={r.connected || r.connecting}
              onChange={(e) => r.setPersona(e.target.value)}
            >
              {builtins.length > 0 && (
                <optgroup label="Built-in">
                  {builtins.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </optgroup>
              )}
              {customs.length > 0 && (
                <optgroup label="Custom">
                  {customs.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </optgroup>
              )}
              <optgroup label="Experimental">
                <option value="__gemma__">Gemma Ears (audio-native)</option>
              </optgroup>
            </select>
            {cur && !cur.builtin && !r.connected && (
              <div className="btnRow">
                <button className="linkBtn" onClick={() => startEdit(cur)}>Edit</button>
                <button
                  className="linkBtn danger"
                  onClick={() => { if (confirm(`Delete “${cur.label}”?`)) r.deletePersona(cur.key) }}
                >Delete</button>
              </div>
            )}
            {r.connected && <span className="fieldHint">Disconnect to switch or edit personas.</span>}
          </>
        )}

        {personaForm && (
          <div className="personaForm">
            <input
              className="formInput"
              aria-label="Name" placeholder="Name"
              value={personaForm.label}
              onChange={(e) => setPersonaForm({ ...personaForm, label: e.target.value })}
            />
            <textarea
              className="formArea"
              rows={6}
              aria-label="Personality" placeholder="Describe their personality and how they speak."
              value={personaForm.personality}
              onChange={(e) => setPersonaForm({ ...personaForm, personality: e.target.value })}
            />
            <div className="formVoiceRow">
              <span className="fieldLabel">Voice</span>
              <select
                className="fieldSelect" aria-label="Voice"
                value={personaForm.voice}
                onChange={(e) => setPersonaForm({ ...personaForm, voice: e.target.value })}
              >
                {r.voices.map((v) => <option key={v} value={v}>{v}</option>)}
              </select>
              <button
                type="button"
                className="previewBtn"
                disabled={r.previewingVoice === personaForm.voice}
                onClick={() => r.previewVoice(personaForm.voice)}
                title="Hear this voice"
              >
                {r.previewingVoice === personaForm.voice ? '♪ …' : <> <Play /> Preview</>}
              </button>
            </div>
            <span className="fieldHint">The first preview may take a few seconds.</span>
            {personaErr && <span className="formErr">{personaErr}</span>}
            <div className="btnRow">
              <button className="primary" disabled={savingPersona} onClick={savePersonaForm}>
                {savingPersona ? 'Saving…' : (personaForm.key ? 'Save changes' : 'Create persona')}
              </button>
              <button className="linkBtn" onClick={() => setPersonaForm(null)}>Cancel</button>
            </div>
          </div>
        )}
      </div>

      {!personaForm && <>
        <div className="rowField">
          <div className="rowText">
            <span className="fieldLabel">Ambient mode</span>
            <span className="fieldHint">During calls, only respond to “Hey {who}”.</span>
          </div>
          <button
            className={'toggle' + (r.ambient ? ' on' : '')}
            disabled={r.connected || r.connecting}
            aria-label="Ambient mode" aria-pressed={r.ambient}
            onClick={() => r.setAmbient(!r.ambient)}
          ><span /></button>
        </div>

        <div className="field">
          <span className="fieldLabel">Microphone</span>
          <select className="fieldSelect" aria-label="Microphone" value={r.selectedMic} onChange={(e) => r.changeMic(e.target.value)}>
            {r.mics.length === 0
              ? <option value="">Default microphone</option>
              : r.mics.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </div>

        {r.ambient && (
          <div className="field">
            <div className="fieldTop">
              <span className="fieldLabel">Allowed speakers{r.enrolled.length ? ` · ${r.enrolled.length}` : ''}</span>
              <button className="linkBtn" disabled={r.enrolling} onClick={enroll}>
                {r.enrolling ? (r.enrollLabel || 'Recording…') : '+ Enroll'}
              </button>
            </div>
            <span className="fieldHint">
              {r.enrolled.length
                ? `Only these voices can wake and talk to ${who}.`
                : `No voices enrolled — ${who} responds to anyone.`}
            </span>
            {r.enrolled.length > 0 && (
              <div className="chips">
                {r.enrolled.map((n) => (
                  <span key={n} className="chip">
                    {n}
                    <button title="Remove" onClick={() => r.deleteSpeaker(n)}>×</button>
                  </span>
                ))}
              </div>
            )}
          </div>
        )}

        <button
          className="sheetAction"
          onClick={() => { r.liveActive ? r.stopLiveView() : r.startLiveView('bedroom'); close() }}
        >
          <Video /><span>{r.liveActive ? 'Close bedroom camera' : 'View bedroom camera'}</span>
        </button>

        {document.documentElement.dataset.city && <div className="fieldTop">
          <span className="fieldHint">Skyline · {document.documentElement.dataset.city}</span>
          <a className="linkBtn" href="/landscape/credits.html" target="_blank" rel="noreferrer">Map credits</a>
        </div>}
        <button className="primary" onClick={close}>Done</button>
        {location.hostname.endsWith('.ngrok.app') && (
          <form action="/auth/logout" method="post"><button className="linkBtn">Sign out</button></form>
        )}
      </>}
    </>
  )
}
