import assert from 'node:assert/strict'
import test from 'node:test'
import { historyFor, readReply } from './conversation.js'

function stream(text, finish = true) {
  return new ReadableStream({
    start(controller) {
      for (const byte of new TextEncoder().encode(text)) controller.enqueue(Uint8Array.of(byte))
      if (finish) controller.close()
    },
  })
}

test('a split UTF-8 reply finishes on done even without a network close', async () => {
  const events = []
  const body = stream(':keepalive\r\ndata: {"type":"tool","name":"lights_status"}\r\n\r\n' +
    'data: {"type":"delta","text":"Café 🌃"}\n\ndata: {"type":"done"}\n\n', false)
  assert.equal(await readReply(body, e => events.push(e)), true)
  assert.equal(events[0].name, 'lights_status')
  assert.equal(events[1].text, 'Café 🌃')
  assert.equal(body.locked, false)
})

test('incomplete and error replies are not confirmations', async () => {
  for (const s of ['data: {"type":"delta","text":"Done"}', 'data: {"type":"done"}', 'data: {"type":"error"}']) {
    assert.equal(await readReply(stream(s), () => {}), false)
  }
})

test('later turns exclude failed device requests and partial speech', () => {
  const history = historyFor([
    {id:1, text:'Hi', final:true}, {id:2, text:'Hello', final:true, isAgent:true},
    {id:3, text:'Feed cat', final:true}, {id:4, text:'Fed', final:true, isAgent:true, requestId:3, error:'Lost reply'},
    {id:5, text:'Wait', final:false},
  ], 'What time is it?')
  assert.deepEqual(history, [{role:'user',content:'Hi'},{role:'assistant',content:'Hello'},
    {role:'user',content:'What time is it?'}])
})

test('a long conversation only resends the context the server can use', () => {
  const transcript = Array.from({ length: 80 }, (_, id) => ({
    id, text: 'Line ' + id, final: true, isAgent: id % 2 === 1,
  }))
  const history = historyFor(transcript, 'Continue')
  assert.equal(history.length, 24)
  assert.equal(history[0].content, 'Line 57')
  assert.deepEqual(history.at(-1), {role:'user', content:'Continue'})
})
