import assert from 'node:assert/strict'
import test from 'node:test'
import { skyAt } from '../public/landscape/sky.js'

const at = (hour, minute = 0) => skyAt(new Date(2026, 11, 17, hour, minute))

test('greeting and exposures follow the local clock across midnight', () => {
  assert.deepEqual(at(0), {greeting: 'evening', gold: 0, day: 0})
  assert.deepEqual(at(6, 30), {greeting: 'morning', gold: 1, day: 0})
  assert.deepEqual(at(12), {greeting: 'afternoon', gold: 1, day: 1})
  assert.deepEqual(at(18, 30), {greeting: 'evening', gold: 1, day: 0})
  assert.deepEqual(at(23, 59), at(0))
})

test('the skyline fades continuously through dawn and sunset', () => {
  assert.equal(at(5, 45).gold, .5)
  assert.equal(at(7, 30).day, .5)
  assert.equal(at(17, 30).day, .5)
  assert.equal(at(19, 15).gold, .5)
  let prior = at(0)
  for (let minute = 1; minute <= 1440; minute++) {
    const next = at(0, minute)
    assert.ok(next.day >= 0 && next.day <= next.gold && next.gold <= 1)
    assert.ok(Math.abs(next.day - prior.day) + Math.abs(next.gold - prior.gold) < .012)
    prior = next
  }
})
