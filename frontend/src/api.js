// Only Vite and the native static server lack a same-origin API proxy.
// Docker, including its private setup listener, goes through Caddy.
const direct = location.protocol === 'http:' && ['5173', '8000'].includes(location.port)
const base = direct ? 'http://127.0.0.1:8790' : ''

export function request(path, options = {}) {
  return fetch(base + path, {
    ...options,
    headers: { ...(!direct && { 'ngrok-skip-browser-warning': 'true' }), ...options.headers },
  })
}

export async function fetchActivity(summary, signal) {
  const response = await request('/commands/activity' + (summary ? '?summary=1' : ''), { cache: 'no-store', signal })
  if (!response.ok) {
    const error = new Error(response.status === 401 ? 'Sign in to see your activity.' : 'Couldn’t refresh activity.')
    error.status = response.status
    throw error
  }
  return (await response.json()).items
}
