const { sin, cos, exp, min, max } = Math
const clamp = x => max(0, min(1, x))
const smooth = x => clamp(x) ** 2 * (3 - 2 * clamp(x))
const mix = (a, b, t) => a + (b - a) * t

// Exact critically damped spring. Each joint keeps its momentum when a
// second call event arrives halfway through a turn.
function spring(speed) {
  let x = 0, v = 0
  return (target, dt, snap) => {
    if (snap) {
      v = 0
      return x = target
    }
    const error = x - target
    const impulse = (v + speed * error) * dt
    const decay = exp(-speed * dt)
    v = (v - speed * impulse) * decay
    return x = target + (error + impulse) * decay
  }
}

const pulse = (t, duration) => t > 0 && t < duration ? sin(Math.PI * t / duration) ** 2 : 0

// Angles in radians, distances in a 150 × 200 coordinate system.
// The tail rests on the sill. Only the last few joints lift on a flick.
export function tailPose(time, attention, flick) {
  const points = []
  let x = 130, y = 181
  for (let i = 0; i <= 32; i++) {
    const u = i / 32
    const wave = .17 * sin(1.4*time - 3*u)
    const curl = .2 + wave + .36 * attention + .84 * pulse(flick - .45*u, 1.85)
    const angle = -.27 * (1 - smooth(u*2.6)) + u**4 * curl + u**9 * .26
    points.push({ x, y, r: 8 })
    x -= 3.68 * cos(angle)
    y -= 3.68 * sin(angle)
  }
  return points
}

export function createMotion(random = Math.random) {
  const gaze = spring(10), shoulders = spring(6), ears = spring(18), tilt = spring(6)
  const energy = spring(14)
  let time = 0, wasListening = false, lastTurn = -10, lastSound = -10
  let nextBlink = 2.5, nextFlick = 3.4, nextTwitch = 1.6
  let blink = -10, flick = -10, twitch = -10, side = 1
  return (dt, listening, volume = 0, reduced = false) => {
    time += reduced ? 0 : dt
    if (listening !== wasListening) {
      wasListening = listening
      lastTurn = time
      nextBlink = time + 2 + random() * 2
      nextFlick = time + 5 + random() * 7
    }
    if (time >= nextBlink) {
      blink = time
      nextBlink = time + 3 + random() * 5
    }
    if (time >= nextFlick) {
      flick = time
      nextFlick = time + 6 + random() * 7
    }
    if (time >= nextTwitch || (listening && volume > .14 && time - lastSound > 1.4)) {
      if (listening) lastSound = time
      twitch = time
      nextTwitch = time + 2.8 + random() * 6
      side *= -1
    }

    const t = reduced ? 0 : time
    const target = Number(listening)
    const look = gaze(target, dt, reduced)
    const lean = shoulders(target, dt, reduced)
    const perk = ears(target, dt, reduced)
    const sound = energy(listening && !reduced ? volume : 0, dt, reduced)
    const breath = sin(t * 2.04 + .25 * sin(.93 * t))
    const glance = sin(.7 * t) * .09 + .28 * pulse(t % 17 - 7, 3.6)
    const age = reduced ? 10 : time - lastTurn
    const nod = pulse(age, .7)
    const tip = tilt(target * (-.09 + .018 * sin(1.3 * t) + .05 * sound), dt, reduced)
    const elapsed = reduced ? 10 : time - blink
    const blinkAmount = smooth(elapsed / .12) * (1 - smooth((elapsed - .17) / .24))
    const swivel = reduced ? 0 : pulse(time - twitch, .29) - .32 * pulse(time - twitch - .26, .21)

    return {
      x: 62 + lean * 5 + .6 * sin(t * .85),
      y: 54 - lean * 2 - .6 * breath + .5 * sin(t) - nod - sound,
      yaw: mix(-1.36 + glance, .045 * sin(t * 1.25), look),
      pitch: -.06 + .065 * sin(t * .78) + .09 * nod + .06 * sound,
      roll: tip + .025 * sin(t * 1.42),
      ear: s => .31 - .11 * perk - .06 * nod + .018 * sin(t * 2 + s)
        + (side === s ? .23 : .025) * swivel - sound * .14,
      lids: 1 - max(blinkAmount, .22 * pulse(age, .36)),
      focus: (target - look) * .8 + .1 * sin(2.8 * t),
      breath,
      tail: tailPose(t, lean, reduced ? 10 : time - flick),
    }
  }
}
