const { sin, exp, min, max } = Math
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
// Positive tail angles lift the chain from the sill, starting at the hip.
export function tailPose(time, attention, flick) {
  const points = []
  let x = 131, y = 184
  for (let i = 0; i <= 32; i++) {
    const u = i / 32
    const wave = sin(2.16 * time - u * 4) + .35 * sin(3.9 * time - u * 5)
    const curl = .23 + .31 * wave + .38 * attention + .81 * pulse(flick - .35 * u, 1.2)
    const angle = -.24 * (1 - smooth(u * 3)) + u ** 3 * curl + u ** 8 * (.33 + .87 * attention)
    const r = 10.4 - 2.9 * u
    points.push({ x, y, angle, r })
    x -= 3.68 * Math.cos(angle)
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
      lastTurn = flick = time
      nextBlink = time + 2 + random() * 2
      nextFlick = time + 4 + random() * 5
    }
    if (time >= nextBlink) {
      blink = time
      nextBlink = time + 3 + random() * 5
    }
    if (time >= nextFlick) {
      flick = time
      nextFlick = time + 4 + random() * 6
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
    const glance = sin(.91 * t) * .14 + sin(1.62 * t) * .09 + .55 * pulse(t % 17 - 7, 3.6)
    const age = reduced ? 10 : time - lastTurn
    const nod = pulse(age, .55)
    const tip = tilt(target * (-.23 + .09 * sin(1.7 * t) + .16 * sound), dt, reduced)
    const elapsed = reduced ? 10 : time - blink
    const blinkAmount = smooth(elapsed / .095) * (1 - smooth((elapsed - .11) / .18))
    const swivel = reduced ? 0 : pulse(time - twitch, .29) - .32 * pulse(time - twitch - .26, .21)

    return {
      x: 61 + lean * 4 + 1.4 * sin(t * .85),
      y: 43 - lean * 3 - .65 * breath + 1.7 * sin(t * 1.27) - 2 * nod - sound * 2,
      yaw: mix(-1.46 + glance, .045 * sin(t * 1.25), look),
      pitch: -.06 + .065 * sin(t * .78) + .09 * nod + .06 * sound,
      roll: tip + .025 * sin(t * 1.42),
      ear: s => .32 - .13 * perk - .12 * nod + .04 * sin(t * 2 + s)
        + (side === s ? .47 : .06) * swivel - sound * .14,
      lids: 1 - max(blinkAmount, .55 * pulse(age, .29)),
      focus: (target - look) * .8 + .1 * sin(2.8 * t),
      breath, lean,
      tail: tailPose(t, lean, reduced ? 10 : time - flick),
    }
  }
}
