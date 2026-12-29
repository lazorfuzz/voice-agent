const labels = {
  lights_status: 'Checking lights', control_lights: 'Adjusting lights',
  feed_cat: 'Contacting feeder', cat_feeder_status: 'Checking feeder',
  check_camera: 'Checking the camera', camera_recent_activity: 'Looking at camera activity',
  roomba_status: 'Checking the vacuum', control_roomba: 'Contacting the vacuum',
  control_tv: 'Connecting to the TV', play_on_tv: 'Finding something to play',
  run_agent: 'Starting a background task', get_session_status: 'Checking task progress',
  list_sessions: 'Checking tasks', delete_session: 'Removing the task',
  thermostat_status: 'Checking the thermostat', set_thermostat_temperature: 'Adjusting temperature',
  set_thermostat_mode: 'Setting thermostat mode', create_automation: 'Scheduling',
  list_automations: 'Checking routines', modify_automation: 'Updating the routine',
  delete_automation: 'Removing the routine',
}

export function activityLabel(name) {
  if (name?.startsWith('doordash_')) return 'Contacting DoorDash'
  if (name?.startsWith('tesla_')) return 'Contacting the car'
  return labels[name] || 'Working'
}

// A failed device request may have executed. Never replay it in the next
// turn or pass an incomplete response back as if the assistant confirmed it.
export function historyFor(messages, text) {
  const failed = new Set(messages.filter(m => m.error).map(m => m.requestId))
  const history = messages
    .filter(m => m.final && !m.error && !failed.has(m.id) && m.text.trim())
    .slice(-23) // The server uses 24 messages including the new one.
    .map(m => ({ role: m.isAgent ? 'assistant' : 'user', content: m.text }))
  return [...history, { role: 'user', content: text }]
}

// The chat server emits one JSON event per data line. Stop at 'done' even
// if the proxy keeps the connection open, and detect truncated responses.
export async function readReply(body, onEvent) {
  const reader = body.getReader()
  const decoder = new TextDecoder()
  let pending = ''
  let receivedText = false
  try {
    while (true) {
      const { done, value } = await reader.read()
      pending += decoder.decode(value, { stream: !done })
      const lines = pending.split('\n')
      pending = done ? '' : lines.pop()
      for (const line of lines) {
        if (!line.startsWith('data:')) continue
        const event = JSON.parse(line.slice(5))
        if (event.type === 'done') return receivedText
        if (event.type === 'error') return false
        if (event.type === 'delta' && event.text?.trim()) receivedText = true
        onEvent(event)
      }
      if (done) return false
    }
  } finally {
    reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
