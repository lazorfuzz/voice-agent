import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from './api.js'

function usePreference(key, fallback) {
  const [value, setValue] = useState(() => {
    try { return localStorage.getItem(key) || fallback }
    catch { return fallback }
  })
  useEffect(() => {
    try { localStorage.setItem(key, value) } catch {}
  }, [key, value])
  return [value, setValue]
}

class SettingsError extends Error {}

async function settings(path, options) {
  const res = await request(path, {cache:'no-store', signal:AbortSignal.timeout(15000), ...options})
  if (res.status === 401) throw new SettingsError('Sign in again to change settings.')
  const data = await res.json()
  if (!res.ok) throw new SettingsError((res.status === 400 && data.error) || 'Couldn’t update settings. Try again.')
  return data
}

function usePreview() {
  const current = useRef(null)
  const [previewingVoice, setVoice] = useState('')
  const [previewError, setError] = useState('')
  const stopPreview = useCallback(() => {
    const old = current.current
    current.current = null
    old?.controller.abort()
    old?.audio?.pause()
    if (old?.url) URL.revokeObjectURL(old.url)
    setVoice('')
    setError('')
  }, [])

  async function previewVoice(voice) {
    stopPreview()
    if (!voice || voice === previewingVoice) return
    const play = { controller: new AbortController() }
    current.current = play
    setVoice(voice)
    const finish = failed => {
      if (play !== current.current) return
      stopPreview()
      if (failed) setError('Couldn’t play this voice. Try again.')
    }
    try {
      const res = await request('/voice_preview?voice=' + encodeURIComponent(voice), { signal: play.controller.signal })
      if (!res.ok) throw new Error()
      const blob = await res.blob()
      if (play !== current.current) return
      play.url = URL.createObjectURL(blob)
      play.audio = new Audio(play.url)
      play.audio.onended = () => finish(false)
      play.audio.onerror = () => finish(true)
      await play.audio.play()
    } catch { finish(true) }
  }
  return { previewingVoice, previewError, previewVoice, stopPreview }
}

// Capture one short sample. Release the microphone before waiting for the
// server, and never upload audio if the person closed Settings mid-recording.
async function sample(signal, setLabel, deviceId) {
  const stream = await navigator.mediaDevices.getUserMedia({ audio: deviceId ? { deviceId } : true })
  let timer, recorder
  let interrupted = document.hidden
  const stop = () => {
    clearInterval(timer)
    if (recorder?.state === 'recording') recorder.stop()
    stream.getTracks().forEach(track => track.stop())
  }
  const onHide = () => {
    if (document.hidden) { interrupted = true; stop() }
  }
  try {
    signal.throwIfAborted()
    if (interrupted) throw new DOMException('Recording interrupted', 'AbortError')
    recorder = new MediaRecorder(stream)
    const chunks = []
    await new Promise((resolve, reject) => {
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data) }
      recorder.onstop = resolve
      recorder.onerror = () => reject(new Error('Recording failed'))
      recorder.start()
      let seconds = 6
      setLabel('Recording · 6s')
      timer = setInterval(() => {
        if (--seconds === 0) stop()
        else setLabel('Recording · ' + seconds + 's')
      }, 1000)
      signal.addEventListener('abort', stop, { once: true })
      document.addEventListener('visibilitychange', onHide)
    })
    signal.throwIfAborted()
    if (interrupted) throw new DOMException('Recording interrupted', 'AbortError')
    if (!chunks.length) throw new Error('No audio recorded')
    return new Blob(chunks, { type: recorder.mimeType })
  } finally {
    signal.removeEventListener('abort', stop)
    document.removeEventListener('visibilitychange', onHide)
    stop()
  }
}

function useSpeakers(deviceId) {
  const recording = useRef(null)
  const loading = useRef(null)
  const [speakers, setSpeakers] = useState(null)
  const [enrollLabel, setLabel] = useState('')
  const [enrollError, setError] = useState('')
  const cancelEnrollment = useCallback(() => {
    loading.current = null
    recording.current?.abort()
    recording.current = null
    setLabel('')
    setError('')
  }, [])

  const loadSpeakers = useCallback(async () => {
    if (recording.current) return
    const attempt = Symbol()
    loading.current = attempt
    setError('')
    try {
      const { speakers } = await settings('/enrolled')
      if (loading.current === attempt) setSpeakers(speakers)
    } catch (e) {
      if (loading.current === attempt) setError(e instanceof SettingsError ? e.message : 'Couldn’t load allowed speakers.')
    }
  }, [])

  async function enrollVoice(name) {
    if (!name.trim() || recording.current) return false
    loading.current = null
    const attempt = new AbortController()
    recording.current = attempt
    setError('')
    setLabel('Waiting for microphone…')
    try {
      const audio = await sample(attempt.signal, setLabel, deviceId)
      setLabel('Saving voice…')
      const data = await settings('/enroll?name=' + encodeURIComponent(name.trim()), {
        method: 'POST', body: audio, signal: attempt.signal,
        headers: { 'Content-Type': 'application/octet-stream' },
      })
      if (attempt.signal.aborted) return false
      setSpeakers(data.speakers)
      return true
    } catch (e) {
      if (attempt.signal.aborted) return false
      if (e instanceof SettingsError) setError(e.message)
      else if (e.name === 'NotAllowedError') setError('Allow microphone access to record your voice.')
      else if (e.name === 'AbortError') setError('Recording stopped. Keep this tab open while you record.')
      else setError('Couldn’t save this voice. Check your microphone and connection.')
      return false
    } finally {
      if (attempt === recording.current) { recording.current = null; setLabel('') }
    }
  }

  async function deleteSpeaker(name) {
    loading.current = null
    setError('')
    try {
      const data = await settings('/enroll?name=' + encodeURIComponent(name), { method:'DELETE' })
      setSpeakers(data.speakers)
      return true
    } catch {
      setError('Couldn’t remove this voice. Try again.')
      return false
    }
  }

  return {
    loadSpeakers, enrolled: speakers || [], speakersReady: Array.isArray(speakers),
    enrolling: !!enrollLabel, enrollLabel, enrollError, enrollVoice, cancelEnrollment, deleteSpeaker,
  }
}

export function useProfiles(deviceId) {
  const [persona, setPersona] = usePreference('persona', 'kronik')
  const [ambient, saveAmbient] = usePreference('ambient', '0')
  const [personaList, setPersonaList] = useState([])
  const [voices, setVoices] = useState([])
  const preview = usePreview()
  const speakers = useSpeakers(deviceId)

  const [profileError, setProfileError] = useState('')
  const loading = useRef(null)
  const loadProfiles = useCallback(async () => {
    const attempt = Symbol()
    loading.current = attempt
    setProfileError('')
    try {
      const { personas } = await settings('/personas')
      if (loading.current !== attempt) return
      setPersonaList(personas)
      setPersona(key => personas.some(p => p.key === key) ? key : 'kronik')
      const data = await settings('/voices')
      if (loading.current === attempt) setVoices(data.voices)
    } catch (e) {
      if (loading.current === attempt) setProfileError(e instanceof SettingsError ? e.message : 'Couldn’t load personas and voices.')
    }
  }, [setPersona])

  useEffect(() => {
    loadProfiles()
    window.addEventListener('online', loadProfiles)
    return () => window.removeEventListener('online', loadProfiles)
  }, [loadProfiles])

  async function savePersona(fields) {
    const { persona } = await settings('/personas', {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(fields),
    })
    loading.current = null
    setPersonaList(list => [...list.filter(p => p.key !== persona.key), persona])
    return persona
  }

  async function deletePersona(key) {
    await settings('/personas?key=' + encodeURIComponent(key), { method:'DELETE' })
    loading.current = null
    setPersonaList(list => list.filter(p => p.key !== key))
    if (persona === key) setPersona('kronik')
  }

  return {
    persona, setPersona, personaList, voices, savePersona, deletePersona, profileError, loadProfiles,
    ambient: ambient === '1', setAmbient: value => saveAmbient(value ? '1' : '0'),
    ...preview, ...speakers,
  }
}
