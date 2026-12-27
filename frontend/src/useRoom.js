import { useCallback, useEffect, useRef, useState } from 'react'
import { request } from './api.js'
import { useConversation } from './useConversation.js'
import { useProfiles } from './useProfiles.js'
import { useHome } from './useHome.js'


const idle = { state: '', text: 'Disconnected' }
const micKey = 'kronik.microphone'

function savedMic() {
  try { return localStorage.getItem(micKey) || '' } catch { return '' }
}

function captureError(error) {
  switch (error.name) {
    case 'NotAllowedError': return 'Allow microphone access for calls, or use the keyboard to chat.'
    case 'NotFoundError':
    case 'OverconstrainedError': return 'No microphone found. Connect one or choose another in Settings.'
    case 'NotReadableError': return 'Microphone unavailable. Close other apps using it or choose another in Settings.'
    default: return 'Couldn’t open the microphone. Check your browser’s microphone settings.'
  }
}

export function useRoom() {
  const [phase, setPhase] = useState('idle')
  const [agentState, setAgentState] = useState('')
  const [status, setStatus] = useState(idle)
  const [muted, setMuted] = useState(false)
  const [mics, setMics] = useState([])
  const [selectedMic, setSelectedMic] = useState(savedMic)
  const [switchingMic, setSwitchingMic] = useState(false)
  const [audioBlocked, setAudioBlocked] = useState(false)
  const [micError, setMicError] = useState('')
  const current = useRef(null)
  const audioContext = useRef(null)
  const analysersRef = useRef({ you: null, agent: null })
  const profiles = useProfiles(selectedMic)
  const { transcribe, ...chat } = useConversation(profiles)
  const home = useHome()

  // A joining call can be canceled at any point, even while the system
  // microphone prompt is open. No completion from an old call owns a new one.
  const disconnect = useCallback(() => {
    const call = current.current
    current.current = null
    call?.controller.abort()
    clearTimeout(call?.timeout)
    call?.track?.stop()
    call?.wakeLock?.release().catch(() => {})
    if (call) {
      for (const [track, el] of call.audio) {
        track.detach(el)
        el.remove()
      }
      call.room?.disconnect().catch(() => {})
    }
    analysersRef.current = { you:null, agent:null }
    setPhase('idle')
    setAgentState('')
    setMuted(false)
    setSwitchingMic(false)
    setAudioBlocked(false)
    setStatus(idle)
  }, [])

  // Keep Safari from suspending microphone capture on auto-lock. Visibility
  // changes can release the lock before LiveKit ever sees a disconnect.
  const acquireWakeLock = useCallback(async () => {
    const call = current.current
    if (!call?.room || !navigator.wakeLock || document.hidden || call.wakeLock?.released === false) return
    try {
      const lock = await navigator.wakeLock.request('screen')
      if (current.current !== call || call.wakeLock?.released === false) await lock.release()
      else call.wakeLock = lock
    } catch { /* optional on battery saver and older browsers */ }
  }, [])

  function meter(track) {
    try {
      const ctx = audioContext.current
      const analyser = ctx.createAnalyser()
      analyser.fftSize = 1024
      ctx.createMediaStreamSource(new MediaStream([track.mediaStreamTrack])).connect(analyser)
      return analyser
    } catch { return null }
  }

  const populateMics = useCallback(async () => {
    try {
      // Enumerating doesn't request permission. Labels arrive on first call.
      const devices = await navigator.mediaDevices.enumerateDevices()
      const found = devices.filter(d => d.kind === 'audioinput')
        .map((d, i) => ({ id:d.deviceId, label:d.label || (d.deviceId ? 'Microphone ' + (i+1) : 'Default microphone') }))
      setMics(found)
      // Device IDs can be blank until the first permission grant.
      if (found.some(d => d.id)) {
        setSelectedMic(prev => found.some(d => d.id === prev) ? prev : found[0].id)
      }
    } catch { /* no media API in insecure contexts */ }
  }, [])

  async function changeMic(id) {
    setMicError('')
    const call = current.current
    if (call?.room) {
      setSwitchingMic(true)
      try {
        const switched = await call.room.switchActiveDevice('audioinput', id)
        if (switched === false) throw new Error()
        if (call !== current.current) return
        analysersRef.current.you = meter(call.microphone()?.audioTrack)
      } catch {
        if (call === current.current) setMicError('Couldn’t switch microphones. Check that the device is connected.')
        return
      } finally { if (call === current.current) setSwitchingMic(false) }
    }
    setSelectedMic(id)
    try { localStorage.setItem(micKey, id) } catch { /* Private browsing */ }
  }

  async function resumeAudio() {
    const call = current.current
    if (!call?.room) return
    try {
      await call.room.startAudio()
      if (current.current === call) { setAudioBlocked(false); setStatus(idle) }
    } catch {
      if (current.current === call) setStatus({state:'error', text:'Allow sound for this site, then try again.'})
    }
  }

  async function connect() {
    if (current.current) return
    const call = { controller:new AbortController(), audio:new Map() }
    current.current = call
    const { signal } = call.controller
    const { ambient, persona } = profiles
    setPhase('connecting')
    setMicError('')
    setStatus(idle)
    try {
      // Capture on the tap itself, then hand this same track to LiveKit.
      // Ambient mode uses server denoising to preserve distant speech.
      const audio = {
        ...(selectedMic && selectedMic !== 'default' ? {deviceId:selectedMic} : {}),
        echoCancellation:true, noiseSuppression:!ambient, autoGainControl:true,
      }
      const stream = await navigator.mediaDevices.getUserMedia({audio})
      const [mic] = stream.getAudioTracks()
      if (signal.aborted) return mic.stop()
      call.track = mic
      call.timeout = setTimeout(() => {
        if (current.current !== call) return
        disconnect()
        setStatus({state:'error', text:'The call timed out. Check your connection and try again.'})
      }, 30000)
      try {
        audioContext.current ??= new (window.AudioContext || window.webkitAudioContext)()
        if (audioContext.current.state === 'suspended') audioContext.current.resume().catch(() => {})
      } catch { /* waveform is optional */ }
      const identity = 'user-' + Math.random().toString(36).slice(2, 9)
      const params = new URLSearchParams({
        room:new URLSearchParams(location.search).get('room') || 'voice',
        identity, persona, ambient:ambient ? 'on' : 'off',
      })
      const [{ Room, RoomEvent, Track, LocalAudioTrack }, res] = await Promise.all([
        import('livekit-client'), request('/token?' + params, {signal}),
      ])
      if (!res.ok) throw new Error('Voice service unavailable')
      const { token, url, iceServers } = await res.json()
      if (signal.aborted) return
      const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)
      const lkUrl = location.protocol === 'https:' ? 'wss://' + location.host
        : loopback ? 'ws://127.0.0.1:7880' : url
      const opts = iceServers?.length ? { rtcConfig: { iceServers } } : undefined
      const room = new Room({ adaptiveStream:true, dynacast:true })
      call.room = room
      call.microphone = () => room.localParticipant.getTrackPublication(Track.Source.Microphone)
      const on = (event, fn) => room.on(event, (...args) => {
        if (current.current === call) fn(...args)
      })
      const syncAgent = () => {
        const agent = [...room.remoteParticipants.values()].find(p => p.isAgent)
        setAgentState(agent?.attributes['lk.agent.state'] || (agent ? 'listening' : 'initializing'))
      }
      on(RoomEvent.ParticipantAttributesChanged, syncAgent)
      on(RoomEvent.ParticipantConnected, syncAgent)
      on(RoomEvent.ParticipantDisconnected, syncAgent)
      on(RoomEvent.AudioPlaybackStatusChanged, playing => setAudioBlocked(!playing))
      on(RoomEvent.TranscriptionReceived, (segments, participant) => {
        transcribe(segments, !!participant?.identity && participant.identity !== identity)
      })
      on(RoomEvent.TrackSubscribed, track => {
        if (track.kind !== Track.Kind.Audio) return
        const el = track.attach()
        el.style.display = 'none'
        document.body.appendChild(el)
        call.audio.set(track, el)
        analysersRef.current.agent = meter(track)
      })
      on(RoomEvent.TrackUnsubscribed, track => {
        const el = call.audio.get(track)
        if (!el) return
        track.detach(el)
        el.remove()
        call.audio.delete(track)
        analysersRef.current.agent = null
      })
      on(RoomEvent.Reconnecting, () => setPhase('reconnecting'))
      on(RoomEvent.Reconnected, () => { syncAgent(); setPhase('connected') })
      on(RoomEvent.Disconnected, () => {
        disconnect()
        setStatus({state:'error', text:'The voice connection ended. You can call again or keep typing.'})
      })

      await room.connect(lkUrl, token, opts)
      if (signal.aborted) return room.disconnect()
      syncAgent()
      // Let LiveKit manage restarts when the user changes devices.
      call.track = new LocalAudioTrack(mic, audio, false)
      await room.localParticipant.publishTrack(call.track, {source:Track.Source.Microphone})
      if (signal.aborted) return room.disconnect()
      clearTimeout(call.timeout)
      setAudioBlocked(room.canPlaybackAudio === false)
      analysersRef.current.you = meter(call.microphone()?.audioTrack)
      populateMics()
      setPhase('connected')
      acquireWakeLock()
    } catch (error) {
      if (signal.aborted) return
      disconnect()
      setStatus({ state:'error', text:call.track ? 'Couldn’t connect to voice. Try again or send a message.'
        : captureError(error) })
    }
  }

  async function toggleMute() {
    const call = current.current
    const pub = call?.microphone?.()
    if (!pub || call.muting) return
    call.muting = true
    try {
      if (muted) await pub.unmute()
      else await pub.mute()
      if (current.current === call) { setMuted(!muted); setStatus(idle) }
    } catch {
      if (current.current === call) setStatus({state:'error', text: muted
        ? 'Couldn’t unmute your microphone.' : 'Mute failed. Your microphone may still be on.'})
    } finally { call.muting = false }
  }

  useEffect(() => {
    populateMics()
    navigator.mediaDevices?.addEventListener('devicechange', populateMics)
    document.addEventListener('visibilitychange', acquireWakeLock)
    window.addEventListener('pagehide', disconnect)
    return () => {
      navigator.mediaDevices?.removeEventListener('devicechange', populateMics)
      document.removeEventListener('visibilitychange', acquireWakeLock)
      window.removeEventListener('pagehide', disconnect)
      disconnect()
      audioContext.current?.close().catch(() => {})
    }
  }, [populateMics, acquireWakeLock, disconnect])

  return {
    ...profiles, ...chat, ...home,
    connected:phase === 'connected' || phase === 'reconnecting',
    connecting:phase === 'connecting', reconnecting:phase === 'reconnecting',
    connect, disconnect, cancelConnect:disconnect, toggleMute, changeMic,
    agentState, status, mics, selectedMic, micError, switchingMic, muted, analysersRef,
    audioBlocked, resumeAudio,
    dismissError: () => setStatus(idle),
  }
}
