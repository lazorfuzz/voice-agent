import assert from 'node:assert/strict'
import test from 'node:test'
import { createMotion } from '../public/landscape/cat/motion.js'

const dt = 1 / 30

test('a turn can reverse while the head is still moving', () => {
  const step = createMotion(() => .5)
  let pose = step(0, false)
  let closest = pose.yaw
  for (let i = 0; i < 75; i++) {
    const next = step(dt, i < 6)
    assert.ok(Math.abs(next.yaw - pose.yaw) < .23)
    closest = Math.max(closest, next.yaw)
    pose = next
  }
  assert.ok(closest > -.8 && closest < -.25)
  assert.ok(pose.yaw < -1.25)
})

test('idle movement includes blinks and keeps tail joints connected and above the sill', () => {
  const step = createMotion(() => .5)
  let blinks = 0, low = Infinity, high = -Infinity
  for (let i = 0; i < 600; i++) {
    const { tail, lids } = step(dt, false)
    if (lids < .05) blinks++
    low = Math.min(low, tail.at(-1).y)
    high = Math.max(high, tail.at(-1).y)
    for (let j = 1; j < tail.length; j++) {
      const a = tail[j - 1], b = tail[j]
      assert.ok(Math.abs(Math.hypot(b.x - a.x, b.y - a.y) - 3.68) < .001)
      assert.ok(b.y + b.r < 200)
    }
  }
  assert.ok(blinks > 0 && high - low > 12)
})

test('sound moves the ears while listening and reduced motion holds each pose', () => {
  const quiet = createMotion(() => .5), loud = createMotion(() => .5)
  let a, b
  for (let i = 0; i < 40; i++) {
    a = quiet(dt, true)
    b = loud(dt, true, 1)
  }
  assert.ok(Math.abs(a.yaw) < .06)
  assert.ok(b.ear(1) < a.ear(1) && b.y < a.y)
  const still = loud(dt, true, 1, true)
  assert.equal(still.yaw, loud(dt, true, 0, true).yaw)
  assert.ok(loud(dt, false, 0, true).yaw < -1)
})

test('listening sparkles once, with no effects on mute or reduced motion', () => {
  const step = createMotion(() => .5)
  const frames = Array.from({ length: 60 }, () => step(dt, true))
  assert.ok(frames.some(p => p.sparkle > .95))
  assert.equal(frames.at(-1).sparkle, 0)
  for (let i = 0; i < 45; i++) {
    assert.equal(step(dt, false).sparkle, 0)
  }
  assert.equal(step(dt, true, 0, true).sparkle, 0)
})
