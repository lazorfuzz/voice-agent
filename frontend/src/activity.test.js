import test from 'node:test'
import assert from 'node:assert/strict'
import { activityResults } from './activity.js'

const events = [
  { source: 'dream', title: 'Coffee', status: 'paused', text: 'Weekdays at nine' },
  { source: 'automation', title: 'Lights', status: 'error', text: 'Desk lamp offline' },
  { source: 'brief', title: 'Morning news', text: 'City lights festival' },
  { source: 'dream', title: 'Night lamp', status: 'created', text: 'Lights off' },
]

test('show failed runs and approvals together in time order without hiding read items', () => {
  assert.deepEqual(activityResults(events, 'All', '', true), { visible: events.slice(0,2), issueCount: 2 })
  assert.deepEqual(activityResults(events, 'Overnight', 'approval', true), { visible: [events[0]], issueCount: 1 })
  assert.deepEqual(activityResults(events, 'Automations', ' LIGHTS   dEsk ', false).visible, [events[1]])
  assert.deepEqual(activityResults(events, 'Automations', 'lights', false).visible, events.slice(1,3))
  assert.deepEqual(activityResults(events, 'Overnight', 'lights', false).visible, [events[3]])
})
