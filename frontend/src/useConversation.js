import { useCallback, useRef, useState } from 'react'
import { request } from './api.js'
import { activityLabel, historyFor, readReply } from './conversation.js'

export function useConversation({ persona, personaList }) {
  const who = personaList.find(p => p.key === persona)?.label || 'Kronik'
  const [messages, setMessages] = useState([])
  const [sending, setSending] = useState(false)
  const waiting = useRef(false)
  const turn = useRef(0)

  const transcribe = useCallback((segments, isAgent) => {
    setMessages(prev => {
      const next = [...prev]
      for (const { id, text = '', final } of segments) {
        const index = next.findIndex(m => m.id === id)
        if (!text.trim() && final) {
          if (index !== -1) next.splice(index, 1)
          continue
        }
        const message = { id, text, final, isAgent, speaker: isAgent ? who : null }
        if (index === -1) next.push(message)
        else next[index] = message
      }
      return next
    })
  }, [who])

  async function sendChatMessage(input) {
    const text = input.trim()
    if (!text || waiting.current) return
    waiting.current = true
    setSending(true)
    turn.current += 1
    const requestId = 'u-' + turn.current
    const id = 'a-' + turn.current
    setMessages(prev => [...prev,
      { id: requestId, isAgent: false, text, final: true },
      { id, requestId, isAgent: true, speaker: who, text: '', final: false }])
    const update = patch => setMessages(prev => prev.map(m => m.id === id ? { ...m, ...patch } : m))
    let reply = '', activity = '', error = ''
    try {
      const response = await request('/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        signal: AbortSignal.timeout(120_000),
        body: JSON.stringify({ messages: historyFor(messages, text), persona }),
      })
      if (response.status === 401) {
        error = 'Your session expired.'
        update({ signedOut: true })
        return
      }
      if (!response.ok || !await readReply(response.body, event => {
        if (event.type === 'tool') {
          activity = activityLabel(event.name)
          update({ activity })
        } else if (event.type === 'delta') {
          reply += event.text
          update({ text: reply })
        }
      })) throw new Error('Incomplete reply')
    } catch {
      error = activity ? 'I lost the reply. Check the result before repeating this action.'
        : reply ? 'The reply was interrupted.' : 'No reply received. Check your connection.'
    } finally {
      update({ error, final: true })
      waiting.current = false
      setSending(false)
    }
  }

  return { who, transcribe, messages, sending, sendChatMessage, clearChat: () => setMessages([]) }
}
