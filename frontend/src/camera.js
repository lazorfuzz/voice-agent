// Direct links stay on this browser. Never proxy arbitrary camera URLs through Kronik.
export const cameraLinksKey = 'kronik.cameraLinks.v1'

export function cameraUrl(value, secure = true) {
  let url
  try { url = new URL(value) }
  catch { throw new Error('Enter the full link to a video or MJPEG stream.') }
  if (!['https:', 'http:'].includes(url.protocol)) {
    throw new Error('Use a browser video or MJPEG link, such as https://camera.example/live.')
  }
  if (secure && url.protocol === 'http:') throw new Error('This page requires an HTTPS camera link.')
  if (url.username || url.password) throw new Error('Use a link without an embedded username or password.')
  return url.href
}

export function streamFormat(value) {
  return /\.(?:mjpeg|mjpg)$/i.test(value.split(/[?#]/)[0]) ? 'mjpeg' : 'video'
}

// Apply an edit to the latest saved list, preserving unrelated changes in other tabs.
export function updateLinks(links, original, camera) {
  if (!original) return [...links, camera]
  const saved = links.find(c => c.id === original.id)
  if (!saved || saved.name !== original.name || saved.type !== original.type || saved.url !== original.url) {
    throw new Error('This camera changed in another tab. Go back to All cameras to see the latest list.')
  }
  if (!camera) return links.filter(c => c.id !== original.id)
  return links.map(c => c.id === original.id ? camera : c)
}

export function savedLinks() {
  try {
    const links = JSON.parse(localStorage.getItem(cameraLinksKey) || '[]')
    return links.filter(c => {
      if (!c?.id || typeof c.name !== 'string' || !['video', 'mjpeg'].includes(c.type)) return false
      try { return cameraUrl(c.url, location.protocol === 'https:') === c.url }
      catch { return false }
    })
  } catch { return [] }
}

export function saveLink(original, camera) {
  const links = updateLinks(savedLinks(), original, camera)
  try { localStorage.setItem(cameraLinksKey, JSON.stringify(links)) }
  catch { throw new Error('Allow browser storage to save camera links.') }
  return links
}

function endpoint(path) {
  const local = ['8000', '5173'].includes(location.port) && ['localhost', '127.0.0.1'].includes(location.hostname)
  return new URL('/live/' + path, local ? 'http://127.0.0.1:8791' : location.origin)
}

export function ringRequest(path, body, signal) {
  return liveRequest('cameras', path, body, signal)
}

export function integrations(path = '', body, signal) {
  return liveRequest('integrations', 'integrations' + path, body, signal)
}

async function liveRequest(section, path, body, signal) {
  if (body && !window.isSecureContext) throw new Error('Open Kronik over HTTPS or localhost to manage connections.')
  const headers = { 'X-Kronik': section }
  if (body) headers['Content-Type'] = 'application/json'
  let res
  try {
    res = await fetch(endpoint(path), {
      method: body ? 'POST' : 'GET', headers, body: JSON.stringify(body), cache: 'no-store', signal,
    })
  } catch {
    throw new Error('Can’t reach Kronik. Check your connection and try again.')
  }
  if (res.status === 401) throw new Error('Sign back in to Kronik to manage connections.')
  const result = await res.json().catch(() => null)
  if (!res.ok || !result?.status) throw new Error(result?.error || 'Can’t reach this service. Try again.')
  return result
}

// The caller owns one live connection. Closing a view also cancels signaling
// and prevents delayed messages from the previous device changing the next one.
export function openRing(id, video, fail) {
  const url = endpoint('ws')
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:'
  url.searchParams.set('id', id)
  const ws = new WebSocket(url)
  const stream = new MediaStream()
  const candidates = []
  let pc, closed = false
  const send = data => {
    if (!closed && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(data))
  }
  const close = () => {
    if (closed) return
    send({ type: 'stop' })
    closed = true
    ws.close()
    pc?.close()
    stream.getTracks().forEach(track => track.stop())
    video.srcObject = null
  }
  const stop = (message = 'Ring couldn’t open this camera. Check its connection and try again.') => {
    if (closed) return
    close()
    fail(message)
  }
  ws.onclose = () => stop()
  ws.onmessage = async event => {
    if (closed) return
    try {
      const m = JSON.parse(event.data)
      if (m.type === 'error') return stop(m.message)
      if (m.type === 'ready') {
        pc = new RTCPeerConnection({ iceServers: m.iceServers })
        for (const kind of ['video', 'audio']) pc.addTransceiver(kind, { direction: 'recvonly' })
        pc.ontrack = e => {
          if (closed) return
          stream.addTrack(e.track)
          video.srcObject = stream
        }
        pc.onconnectionstatechange = () => {
          if (pc.connectionState === 'failed') stop()
        }
        pc.onicecandidate = e => {
          if (e.candidate) send({ type: 'ice', ...e.candidate.toJSON() })
        }
        const offer = await pc.createOffer()
        await pc.setLocalDescription(offer)
        send({ type: 'offer', sdp: offer.sdp })
      } else if (m.type === 'answer') {
        await pc.setRemoteDescription({ type: 'answer', sdp: m.sdp })
        for (const candidate of candidates) await pc.addIceCandidate(candidate).catch(() => {})
      } else if (m.type === 'ice') {
        const candidate = { candidate: m.candidate, sdpMLineIndex: m.sdpMLineIndex }
        if (pc.remoteDescription) await pc.addIceCandidate(candidate).catch(() => {})
        else candidates.push(candidate)
      }
    } catch { stop() }
  }
  return close
}
