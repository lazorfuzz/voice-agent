import fs from 'node:fs'
import { createCanvas, Path2D } from '@napi-rs/canvas'
import { views, camera } from './views.mjs'
import { mapData } from './map.mjs'
import { landmarks, landmark, harbourBridge, westminsterBridge, princesBridge } from './landmarks.mjs'

const W = 1536,
  H = 1024
const output = 'out'
fs.mkdirSync(output, { recursive: true })
const cities = process.argv.slice(2)
for (const city of cities.length ? cities : Object.keys(views)) {
  const cam = camera(city),
    { ground, features } = mapData(cam)
  const special = landmarks[city].map(([a, b, r, g, name]) => {
    const [u, d] = cam.project(a, b)
    return { u, d, r, g, name }
  })
  if (city === 'sydney') special.push({ d: 1210, u: 0, r: 0, name: 'bridge' })
  if (city === 'london') special.push({ d: 233, u: 0, r: 0, name: 'westminster' })
  if (city === 'amsterdam') {
    const [u, d] = cam.project(52.37397, 4.88306)
    special.push({ d, u, r: 0, name: 'westermarkt' })
  }
  if (city === 'melbourne') special.push({ d: 610, u: 0, r: 0, name: 'princes' })
  const buildings = Array.from(features('building')).filter(
    ({ u, d, p }) =>
      p.render_height > 1 &&
      !(city === 'paris' && d > 6100 && p.render_height < 45) &&
      !special.some((q) => Math.hypot(q.u - u, q.d - d) < q.r),
  )
  const water = Array.from(features('water')).filter((v) => v.p.class !== 'swimming_pool')
  const parks = Array.from(features('landcover')).filter((v) => ['wood', 'grass'].includes(v.p.class))
  if (city === 'amsterdam') {
    // Stylized rows along both quays, with a gap around the bridge.
    for (const side of [-1, 1]) {
      for (let i = 0; i < 11; i++) {
        const t = (i + 0.5) / 11
        if (Math.abs(t - 0.84) < 0.07) continue
        const [u, d] = cam.project(52.3724 + 0.00177 * t, 4.88291 + 0.0002 * t + 0.00018 * side)
        parks.push({ u, d, points: [[u, d]], p: { class: 'quay' } })
      }
    }
  }
  const scene = [...buildings, ...special, ...parks].sort((a, b) => b.d - a.d)
  const promenades =
    city === 'melbourne'
      ? Array.from(features('transportation')).filter(
          ({ p, d, points }) =>
            p.subclass === 'footway' &&
            d > 290 &&
            d < 500 &&
            Math.hypot(points[0][0] - points.at(-1)[0], points[0][1] - points.at(-1)[1]) > 80,
        )
      : []
  for (const time of ['night', 'gold', 'day']) {
    const canvas = createCanvas(W, H)
    const ctx = canvas.getContext('2d')
    paint(city, time, ctx, cam, ground, scene, water, promenades)
    fs.writeFileSync(output + '/' + city + '-' + time + '.webp', canvas.toBuffer('image/webp', 91))
  }
  console.log(city, buildings.length)
}
function paint(
  city,
  time,
  ctx,
  { y: hy, f, alt, far, terrainFar, coords, project },
  ground,
  scene,
  water,
  promenades,
) {
  const day = time === 'day',
    gold = time === 'gold'
  const edge = day ? '#0d3561' : gold ? '#281835' : '#0d1332'
  const light = day ? '#ffe7be' : gold ? '#ffb133' : '#ffb242'
  const haze = day ? '#77cafa' : gold ? '#dc6775' : '#79609a'
  const hill = day ? '#2c8ad2' : gold ? '#813e61' : '#303262'
  const glass = day ? '#1c639e' : gold ? '#37203e' : '#141b3b'
  const waterColor = day ? '#1984bc' : gold ? '#5e3058' : '#18204a'
  let seed = city.charCodeAt(1)
  function rand() {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  function dot(x, y, r, c) {
    ctx.beginPath()
    ctx.arc(x, y, r, 0, 2 * Math.PI)
    ctx.fillStyle = c
    ctx.fill()
  }
  function glow(x, y, r, c) {
    const g = ctx.createRadialGradient(x, y, 0, x, y, r)
    g.addColorStop(0, c)
    g.addColorStop(1, c.slice(0, 7) + '00')
    dot(x, y, r, g)
  }
  function gradient(y, h, colors) {
    const g = ctx.createLinearGradient(0, y, 0, y + h)
    colors.forEach((c, i) => g.addColorStop(i / (colors.length - 1), c))
    return g
  }
  function box(x, y, w, h, c) {
    ctx.fillStyle = c
    ctx.fillRect(x, y, w, h)
  }
  function poly(pts, c, stroke, t = 1) {
    ctx.beginPath()
    ctx.moveTo(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
    if (c) {
      ctx.closePath()
      ctx.fillStyle = c
      ctx.fill()
    }
    if (stroke) {
      ctx.strokeStyle = stroke
      ctx.lineWidth = t
      ctx.stroke()
    }
  }
  const line = (pts, c, t) => poly(pts, null, c, t)
  ctx.lineJoin = 'round'
  // Aperture follows the lamp, left wall and sill in the shared room artwork.
  ctx.clip(
    new Path2D(
      'M93 0H1536V825H260V724Q260 685 230 658L229 654Q356 651 354 641C353 569 282 498 197 498Q138 498 93 537Z M93 652L171 655Q170 659 162 666Q138 688 139 724V825H93Z',
    ),
  )
  const sky = day
    ? ['#03266c', '#0145ae', '#0472de', '#1a9cf6', '#65ccff', '#fff3c9']
    : gold
      ? ['#291b43', '#40204c', '#65295b', '#a54066', '#ec5c58', '#ffbf4e']
      : ['#060e2d', '#0a1540', '#152152', '#35376b', '#624772', '#ff865b']
  const horizon = Math.min(620, Math.max(534, hy + 5))
  box(0, 0, W, H, gradient(0, horizon, sky))
  if (!day && !gold) for (let i = 0; i < 115; i++) dot(rand() * W, rand() * 410, rand() * 0.94, '#ffeedd99')
  seed = city.charCodeAt(0) * 300
  glow(930, horizon, 400, day ? '#fffab83b' : gold ? '#ffd03b66' : '#ff693a40')
  for (let i = 0; i < 29; i++) {
    const x = rand() * W,
      y = horizon - 22 - rand() * 112,
      w = 45 + rand() * 250
    const pts = []
    for (let j = 0; j <= 30; j++)
      pts.push(x + (w * j) / 30, y - j * 0.45 - Math.sin((j / 30) * Math.PI) * (2 + rand() * 6))
    for (let j = 30; j >= 0; j--) pts.push(x + (w * j) / 30, y - j * 0.45 + rand() * 2)
    poly(pts, day ? '#fffae6cb' : gold ? '#ffae688c' : '#c3596888')
  }
  // Draw the visible topography from the far plane inward.
  const slices = Math.ceil((terrainFar - far) / 220)
  for (let j = -slices; j < 16; j++) {
    const z = j < 0 ? far - (j * (terrainFar - far)) / slices : far * (1 - j * 0.047),
      pts = [0, H]
    for (let x = 0; x <= W; x += 6) {
      const u = ((x - 768) * z) / f
      // Smooth the raster steps on exposed ridgelines, without moving buildings.
      let h = ground(...coords(u, z))
      if (city === 'hongkong' || city === 'sydney' || j < 0) {
        h =
          (2 * h +
            ground(...coords(u - 45, z)) +
            ground(...coords(u + 45, z)) +
            ground(...coords(u - 22, z)) +
            ground(...coords(u + 22, z))) /
          6
      }
      pts.push(x, hy + ((alt - h) * f) / z)
    }
    poly([...pts, W, H], hill)
    ctx.globalAlpha = j < 0 ? 0.52 - (j * 0.28) / slices : 0.44 - j * 0.025
    poly([...pts, W, H], haze)
    ctx.globalAlpha = 1
  }
  if (city === 'osaka') {
    box(
      0,
      580,
      W,
      280,
      gradient(
        580,
        245,
        day
          ? ['#80bf92', '#418569', '#1f5c6a']
          : gold
            ? ['#99506b', '#682e4c', '#27182f']
            : ['#363664', '#242949', '#131632'],
      ),
    )
  }
  if (city === 'amsterdam') box(0, 640, W, 200, gradient(640, 165, [hill, glass, edge]))
  if (city === 'melbourne') {
    box(0, 680, W, 165, gradient(680, 160, [hill, day ? '#428877' : gold ? '#552d4b' : '#24284a', edge]))
  }
  if (city === 'london') {
    box(0, hy + 20, W, 240, day ? '#587e72' : gold ? '#5c3452' : '#282443')
  }
  if (city === 'sydney') {
    // Separate the sandstone shore from the water around Bennelong Point.
    box(0, hy + 21, W, 240, day ? '#687f80' : gold ? '#663851' : '#242343')
  }
  const surface = gradient(hy, 208, [haze, waterColor, edge])
  ctx.save()
  ctx.beginPath()
  for (let { points, g } of water) {
    const depth = Math.max(1, ((alt - Math.min(g, 5)) * f) / (H + 200 - hy))
    const pts = []
    for (let i = 1; i < points.length; i++) {
      const [x, z] = points[i - 1],
        [u, d] = points[i]
      if (z >= depth) pts.push(768 + (x * f) / z, hy + (alt * f) / z)
      if ((z - depth) * (d - depth) < 0)
        pts.push(768 + ((x + ((u - x) * (depth - z)) / (d - z)) * f) / depth, hy + (alt * f) / depth)
    }
    if (pts.length < 6) continue
    ctx.moveTo(pts[0], pts[1])
    for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i], pts[i + 1])
    ctx.closePath()
  }
  ctx.fillStyle = surface
  ctx.fill()
  ctx.clip()
  if (city === 'melbourne') {
    for (let i = 0; i < 500; i++) {
      const x = 740 + rand() * 520,
        y = 710 + rand() * 130
      box(x, y, rand() * 18, 1.4, light + '9a')
    }
  }
  for (let i = 0; i < 3500; i++) {
    const x = rand() * W,
      y = hy + rand() * 300
    box(x, y, rand() * 32, 0.35 + rand() * 1.25, rand() > 0.4 ? '#a9ccff38' : '#0b164055')
  }
  const shore = ['sf', 'nyc', 'hongkong', 'sydney', 'london'].includes(city)
  if (city === 'amsterdam') {
    for (let i = 0; i < 390; i++) {
      const x = 301 + rand() * 300,
        y = 690 + rand() * 150
      box(x, y, 1 + rand() * 11, rand() * 2, light + '8a')
    }
  }
  if (shore) {
    for (let q of scene) {
      if (q.d < 100 || (!q.name && !(q.p.render_height > 118))) continue
      let x = 768 + (f * q.u) / q.d,
        y = hy + (f * alt) / q.d
      for (let i = 0; i < 47; i++) {
        const v = rand()
        box(
          x + (rand() - 0.5) * 34,
          y + v * 160,
          3 + rand() * 14,
          rand() * 2,
          rand() < 0.52 ? edge + '70' : light + '8a',
        )
      }
    }
  }
  ctx.restore()
  for (const { points } of promenades) {
    const path = points.filter(([, d]) => d > 230).map(([u, d]) => [768 + (f * u) / d, hy + ((alt - 5) * f) / d])
    if (path.length < 2) continue
    line(path.flat(), edge, 6)
    line(path.flat(), day ? '#d6bd98' : gold ? '#b0676b' : '#585072', 4)
    let last = -Infinity
    for (const [x, y] of path) {
      if (Math.abs(x - last) < 42) continue
      last = x
      line([x, y, x, y - 11], edge, 1.6)
      if (!day) glow(x, y - 11, 11, '#ffad4799')
      dot(x, y - 11, 1.8, light)
    }
  }
  if (city === 'amsterdam') {
    // Quays along the Prinsengracht. Place the lamps in street space.
    for (let side of [-1, 1]) {
      function bank(t, h) {
        const [x, z] = project(52.3724 + 0.00177 * t, 4.88291 + 0.0002 * t + 0.000155 * side)
        return [768 + (x * f) / z, hy + ((alt - h) * f) / z]
      }
      poly([...bank(0, 0), ...bank(1, 0), ...bank(1, 2), ...bank(0, 2)], edge)
      line([...bank(0, 2), ...bank(1, 2)], light, 1.6)
      for (let i = 11; i >= 0; i--) {
        const [x, y] = bank(i / 11, 2),
          [, v] = bank(i / 11, 6)
        const r = (y - v) * 0.085
        line([x, y, x, v], edge, r * 0.67)
        dot(x, v, r * 1.5, edge)
        dot(x, v, r, light)
        if (!day) glow(x, v, 6 * r, '#ff932288')
      }
    }
  }
  const fallback = { amsterdam: 11, tokyo: 14, paris: 17 }
  for (const q of scene) {
    const { d, u, name, points, p } = q
    const scale = f / d,
      cx = 768 + u * scale
    if (d < 10 || cx < -150 || cx > W + 150) continue
    if (name === 'westermarkt') {
      // Low bridge crossing the Prinsengracht in front of the Westerkerk.
      function deck(t, h) {
        const [x, z] = project(52.37385 + 0.00007 * t, 4.88291 + 0.00029 * t)
        return [768 + (f * x) / z, hy + (f * (alt - h)) / z]
      }
      line([...deck(-0.06, 2.6), ...deck(1.06, 2.6)], edge, 8)
      line([...deck(-0.06, 3.3), ...deck(1.06, 3.3)], day ? '#b18e76' : '#795b56', 3)
      for (const t of [0, 0.33, 0.67, 1]) line([...deck(t, 0), ...deck(t, 2.6)], edge, 6)
      for (let i = 0; i <= 28; i++) line([...deck(i / 28, 3.6), ...deck(i / 28, 4.7)], edge, 1)
      line([...deck(0, 4.7), ...deck(1, 4.7)], edge, 1.5)
      continue
    }
    if (name === 'princes') {
      princesBridge({ project, f, y: hy, alt }, { line, dot, day, glow })
      continue
    }
    if (name === 'westminster') {
      westminsterBridge({ project, f, y: hy, alt }, { line, dot, poly, day, gold, glow, rand })
      continue
    }
    if (name === 'bridge') {
      harbourBridge({ project, f, y: hy, alt }, { box, line, dot, day, gold })
      continue
    }
    if (name) {
      ctx.save()
      ctx.translate(cx, hy + (alt - q.g) * scale)
      ctx.scale(scale, -scale)
      seed = 827
      landmark(name, { ctx, day, gold, rand, poly, line, box, dot, glow })
      ctx.restore()
      continue
    }
    if (city === 'hongkong' && q.g > 125 && p.render_height < 30) continue
    const g =
      city === 'amsterdam'
        ? 2
        : city === 'nyc' || (city === 'hongkong' && d < 2240)
          ? 5
          : city === 'osaka'
            ? Math.min(30, q.g)
            : q.g
    if (p.class) {
      seed = Math.abs(Math.floor(u * 5300 + d * 12345))
      if (d > far * 0.7 || scale < 0.5) continue
      for (let [x, z] of points) {
        if (z < 10) continue
        const k = f / z,
          r = k * (p.class === 'quay' ? 3.5 + rand() * 1.5 : 1 + rand() * 3),
          a = 768 + k * x,
          b = hy + (alt - g) * k
        if (b > 850 || b < hy - 200 || r > 45) continue
        const shade = day ? '#0d4265' : gold ? '#21152e' : '#101634'
        const leaf = day ? '#237779' : gold ? '#512443' : '#20284f'
        if (city === 'osaka') {
          ctx.beginPath()
          ctx.ellipse(a + r * 0.5, b, r * 1.55, r * 0.18, 0, 0, 2 * Math.PI)
          ctx.fillStyle = edge + '88'
          ctx.fill()
        }
        box(a - 0.16 * r, b - r, r * 0.28, r, edge)
        for (let i = 0; i < 14; i++) {
          const px = a + (rand() - 0.5) * 2 * r,
            py = b - r - rand() * r,
            pr = r * (0.22 + rand() * 0.5)
          dot(px, py, pr, shade)
          dot(px - 0.14 * pr, py - 0.3 * pr, pr * 0.83, leaf)
          if (city === 'osaka' && i % 3 === 0) {
            dot(px - 0.4 * pr, py - 0.75 * pr, pr * 0.34, day ? '#6fab68' : gold ? '#b35756' : '#434070')
          }
        }
      }
      continue
    }
    // OpenMapTiles falls back to 5 m for most untagged buildings in these
    // neighborhoods. Use a local low-rise estimate only for that fallback.
    const h = p.render_height === 5 ? (fallback[city] ?? 5) : p.render_height,
      min = p.render_min_height || 0
    const top = hy + scale * (alt - g - h),
      base = hy + scale * (alt - g - min)
    if ((top < hy - 130 && h < 8) || top > 890 || top < 100 || h <= min) continue
    const roof = [],
      walls = []
    let left = Infinity,
      right = -Infinity
    for (let [x, z] of points) {
      const a = 768 + (x * f) / z,
        b = hy + ((alt - g - h) * f) / z
      left = Math.min(a, left)
      right = Math.max(a, right)
      roof.push(a, b)
      walls.push([a, b, hy + ((alt - g - min) * f) / z])
    }
    if (right < 0 || left > W || right - left < 0.65 || right - left > 750) continue
    seed = Math.abs(Math.floor(u * 56217 + d * 7721))
    const tone = rand(),
      tall = h >= 64,
      lit = rand()
    const sun = day
      ? tall
        ? tone > 0.6
          ? '#ffd896'
          : '#6eb3e3'
        : tone > 0.28
          ? '#ffdfad'
          : '#96d4ec'
      : gold
        ? tone < 0.35
          ? '#532843'
          : '#703452'
        : tone < 0.5
          ? '#253164'
          : '#2f3861'
    const shade = day
      ? tall
        ? '#15437c'
        : '#25649b'
      : gold
        ? tone < 0.5
          ? '#371e3d'
          : '#251a34'
        : tone < 0.4
          ? '#121632'
          : '#192046'
    const distanceFog = city === 'paris' ? d / 8300 : city === 'osaka' ? d / 2050 : d / far
    const fog = Math.min(0.72, Math.max(0, (distanceFog - 0.36) * 1.13))
    const mist =
      haze +
      Math.round(fog * 255)
        .toString(16)
        .padStart(2, '0')
    // Map rings wind clockwise in plan. Paint only the faces towards the eye.
    walls.reverse()
    for (let j = 1; j < walls.length; j++) {
      const [x, y, b] = walls[j - 1],
        [X, Y, B] = walls[j]
      const w = X - x
      if (w < 0.02) continue
      const face = [x, y, X, Y, X, B, x, b]
      const sunny = Y > y
      const brick = city === 'amsterdam' && d < 440
      const limestone = city === 'paris' && day && h < 45
      const facade = limestone
        ? sunny
          ? '#ffe4bc'
          : '#99b2c9'
        : brick && tone < 0.7
          ? day
            ? tone < 0.4
              ? '#954c38'
              : '#643647'
            : gold
              ? '#5b2d3e'
              : '#2e2748'
          : sunny
            ? sun
            : shade
      poly(face, facade, edge + 'aa', 0.75)
      if (w > 1.6 && base - top > 2) {
        const floors = Math.max(1, Math.round((h - min) / (tall ? 4.5 : 3.5)))
        const cols = Math.min(42, Math.max(1, Math.round(w / Math.max(5, scale * (brick ? 2.35 : 4.3)))))
        const ww = w / cols
        for (let row = 0; row < floors; row += Math.max(1, Math.ceil((floors * 4.1) / (base - top)))) {
          const v = (row + 0.22) / floors
          const hot = rand() * (lit + 0.35)
          for (let col = 0; col < cols; col++) {
            const t = (col + 0.18) / cols,
              ny = y + (Y - y) * t
            const rh = b + (B - b) * t - ny
            const on = rand() < hot * (tall ? 0.72 : 0.45)
            const warm = on && rand() < 0.27
            const c = day
              ? sunny
                ? on
                  ? '#3875ab'
                  : '#165993'
                : on
                  ? '#72b8e0'
                  : '#123969'
              : on
                ? warm
                  ? '#ffe099'
                  : light
                : edge + '88'
            const wh = Math.min((rh / floors) * 0.52, brick ? 22 : 9)
            if (brick && ww > 7)
              box(x + w * t - 0.8, ny + rh * v - 0.8, ww * 0.56 + 1.6, wh + 1.6, day ? '#ffdcbb' : '#7a627d')
            box(x + w * t, ny + rh * v, ww * (tall ? 0.75 : 0.56), wh, c)
            if (brick && ww > 7) box(x + w * t, ny + rh * v + wh * 0.4, ww * 0.56, 1, edge)
          }
        }
      }
      if (fog > 0.01) poly(face, mist)
    }
    poly(roof, day ? '#bdd5df' : gold ? '#814063' : '#374169', edge, 0.85)
    if (fog > 0.01) poly(roof, mist)
    if (city === 'amsterdam' && d < 460 && h > 7 && right - left > 9 && right - left < 130) {
      const center = (left + right) * 0.5,
        peak = top - Math.min((right - left) * 0.52, scale * 4)
      poly([left, top, center, peak, right, top], shade, edge, 1)
      line([left, top, center, peak, right, top], day ? '#fce7cf' : '#ac8593', 1.4)
      const radius = Math.min((right - left) * 0.055, 3)
      dot(center, (top + peak) * 0.5, radius, tone > 0.65 ? light : edge)
    }
    if (tall && right - left > 12 && h > 92 && min < 20) {
      if (!day) glow(left + 2, top, 8, '#ff371c70')
      dot(left + 2, top, 1.45, '#ff3927')
    }
  }
}
