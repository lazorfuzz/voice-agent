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

async function settings(path, options) {
  const res = await request(path, options)
  if (res.status === 401) throw new Error('Sign in again to change settings.')
  const data = await res.json()
  if (!res.ok) throw new Error((res.status === 400 && data.error) || 'Couldn’t update settings. Try again.')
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
  const [speakers, setSpeakers] = useState(null)
  const [enrollLabel, setLabel] = useState('')
  const [enrollError, setError] = useState('')
  const cancelEnrollment = useCallback(() => {
    recording.current?.abort()
    recording.current = null
    setLabel('')
    setError('')
  }, [])

  const loadSpeakers = useCallback(async () => {
    setError('')
    try {
      const { speakers } = await settings('/enrolled')
      setSpeakers(speakers)
    } catch { setError('Couldn’t load allowed speakers.') }
  }, [])

  useEffect(() => {
    loadSpeakers()
    window.addEventListener('online', loadSpeakers)
    return () => window.removeEventListener('online', loadSpeakers)
  }, [loadSpeakers])

  async function enrollVoice(name) {
    if (!name.trim() || recording.current) return false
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
      if (!attempt.signal.aborted) setError(e.name === 'NotAllowedError'
        ? 'Allow microphone access to record your voice.'
        : e.name === 'AbortError' ? 'Recording stopped. Keep this tab open while you record.'
        : 'Couldn’t save this voice. Check the microphone and try again.')
      return false
    } finally {
      if (attempt === recording.current) { recording.current = null; setLabel('') }
    }
  }

  async function deleteSpeaker(name) {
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

  useEffect(() => {
    function load() {
      settings('/personas').then(({ personas }) => {
        setPersonaList(personas)
        setPersona(key => personas.some(p => p.key === key) ? key : 'kronik')
      }).catch(() => {})
      settings('/voices').then(data => setVoices(data.voices)).catch(() => {})
    }
    load()
    window.addEventListener('online', load)
    return () => window.removeEventListener('online', load)
  }, [setPersona])

  async function savePersona(fields) {
    const { persona } = await settings('/personas', {
      method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(fields),
    })
    setPersonaList(list => [...list.filter(p => p.key !== persona.key), persona])
    return persona
  }

  async function deletePersona(key) {
    await settings('/personas?key=' + encodeURIComponent(key), { method:'DELETE' })
    setPersonaList(list => list.filter(p => p.key !== key))
    if (persona === key) setPersona('kronik')
  }

  return {
    persona, setPersona, personaList, voices, savePersona, deletePersona,
    ambient: ambient === '1', setAmbient: value => saveAmbient(value ? '1' : '0'),
    ...preview, ...speakers,
  }
}
