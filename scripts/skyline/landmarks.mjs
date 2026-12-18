import { Path2D } from '@napi-rs/canvas'

// Anchors (lat, lon), footprint replacement radius in metres, and elevation
// where the terrain raster includes the structure itself.
export const landmarks = {
  sf: [
    [37.78974, -122.39697, 32, 5, 'salesforce'],
    [37.79519, -122.40282, 30, 6, 'pyramid'],
  ],
  tokyo: [[35.65858, 139.74543, 47, 20, 'tokyo']],
  paris: [[48.85826, 2.2945, 88, 34, 'eiffel']],
  osaka: [[34.68738, 135.52586, 32, 28, 'castle']],
  hongkong: [
    [22.27915, 114.16153, 37, 11, 'boc'],
    [22.28529, 114.15928, 36, 6, 'ifc'],
  ],
  amsterdam: [[52.37453, 4.88353, 9, 2, 'westertoren']],
  sydney: [[-33.85678, 151.2153, 100, 0, 'opera']],
  taipei: [[25.03367, 121.56481, 46, 12, 'taipei']],
  nyc: [[40.713, -74.01319, 39, 5, 'wtc']],
}

// Elevations are drawn in local metres, +y up. A single drawing per
// landmark keeps the outline fixed while the palette and lights change.
export function landmark(name, { ctx, day, gold, rand, poly, line, box, dot, glow }) {
  const edge = day ? '#123560' : '#101329',
    light = day ? '#ffe6b7' : '#ffb33f',
    cream = day ? '#fff1da' : '#ffe491'
  const dark = day ? '#175390' : gold ? '#4f2e50' : '#1c264d',
    mid = day ? '#428dc2' : gold ? '#6d395a' : '#2e3967'
  const glint = day ? '#a2dcff' : gold ? '#ffa462' : '#8297ba',
    glass = day ? '#2476b4' : gold ? '#392241' : '#171c3d'
  const red = day ? '#ce412b' : '#ff5221'
  function point(x, y, r = 1.6) {
    glow(x, y, r * 5, '#ff351955')
    dot(x, y, r, '#ff3924')
    dot(x, y, r * 0.42, cream)
  }
  function tier(y, h, w, t, face = glass, side = dark) {
    poly([-w, y, -t, y + h, t, y + h, w, y], face, edge, 0.8)
    poly([w * 0.31, y, t * 0.31, y + h, t, y + h, w, y], side)
    line([-w, y, -t, y + h, t, y + h], glint, 0.65)
    for (let j = 2; j < h - 1; j += 4.2) {
      const width = w + ((t - w) * j) / h
      const lit = rand()
      if (day) line([-width, y + j, width, y + j], edge + '99', 0.76)
      for (let x = -width + 1; x < width - 2; x += 4) {
        const v = rand()
        if (day ? v > 0.9 : v < lit * 0.65) box(x, y + j, 3.1, 1.8, v < 0.14 ? cream : light)
      }
    }
  }
  if (name === 'wtc') {
    tier(0, 60, 38, 38)
    tier(60, 357, 38, 27)
    poly([-38, 60, -27, 417, 27, 417], mid + 'aa', glint, 1)
    poly([-38, 60, 27, 417, 38, 60], '#0b215777', glint, 1)
    line([-38, 60, -27, 417, 27, 417, 38, 60], glint, 1.7)
    box(-27, 416, 54, 3, cream)
    box(-21, 419, 42, 11, glass)
    for (let x = -20; x <= 20; x += 4) box(x, 419, 1, 10, glint)
    line([0, 430, 0, 541], edge, 3.5)
    line([0, 430, 0, 541], cream, 1.6)
    for (let y = 433; y <= 540; y += 15) box(-2, y, 4, 3, light)
    point(0, 541, 2)
  }
  if (name === 'boc') {
    tier(0, 205, 31, 31)
    tier(205, 36, 31, 30)
    poly([-30, 241, 0, 286, 30, 241], dark, edge, 1.4)
    poly([0, 241, 0, 288, 30, 306, 30, 241], glass, edge, 1.4)
    for (let j = 0; j <= 2; j++)
      line([-30 + j * 30, 0, -30 + j * 30, j === 2 ? 306 : j === 1 ? 288 : 241], glint, 1.3)
    for (let y = 0; y < 240; y += 80) {
      line([-30, y, 30, y + 80], cream, 1.15)
      line([30, y, -30, y + 80], cream, 1.15)
    }
    line([-30, 241, 0, 286, 30, 306, 30, 241, 0, 286], cream, 1.4)
    for (let x of [17, 28]) {
      line([x, 296, x, 368], edge, 2.2)
      line([x, 296, x, 368], cream, 0.9)
      point(x, 368)
    }
  }
  if (name === 'ifc' || name === 'salesforce') {
    const h = name === 'ifc' ? 416 : 326,
      w = name === 'ifc' ? 36 : 29
    tier(0, h * 0.74, w, w * 0.94)
    tier(h * 0.74, h * 0.19, w * 0.94, w * 0.8)
    tier(h * 0.93, h * 0.064, w * 0.8, w * 0.68, mid, glass)
    for (let i = -6; i <= 6; i++) {
      const x = (w * i) / 7
      line([x, 0, x * 0.94, h * 0.74, x * 0.8, h * 0.93, x * 0.68, h * 0.994], i === -5 ? glint : mid, 1.3)
      if (i % 2 === 0) line([x * 0.8, h * 0.93, x * 0.68, h * (1 - (0.01 * Math.abs(i)) / 6)], cream, 1.8)
    }
    for (let x of [-1, 1]) point(x * w * 0.64, h)
  }
  if (name === 'pyramid') {
    poly([-29, 0, 0, 260, 29, 0], cream, edge, 1.3)
    poly([0, 0, 0, 260, 29, 0], mid)
    for (let y = 20; y < 206; y += 4) {
      const x = 28 * (1 - y / 260)
      line([-x, y, x, y], dark, 1.8)
    }
    for (let s of [-1, 1]) poly([s * 5, 128, s * 11, 128, s * 11, 192, s * 6, 201], mid, edge, 1)
    point(0, 260)
  }
  if (name === 'taipei') {
    tier(0, 105, 39, 31)
    for (let i = 0; i < 8; i++) {
      const y = 105 + i * 39
      tier(y, 38, 27, 34, day ? '#1b7790' : glass, day ? '#104468' : mid)
      for (let x = -3; x <= 3; x++) line([x * 8, y, x * 10, y + 38], mid, 1.2)
      box(-34, y + 35, 68, 3, edge)
      box(-34, y + 38, 68, 1.6, i === 7 ? cream : glint)
      for (let s of [-1, 1]) dot(33 * s, y + 37, 2, light)
    }
    tier(417, 23, 16, 20)
    tier(440, 10, 10, 11)
    box(-5, 450, 10, 19, mid)
    line([0, 450, 0, 508], edge, 3)
    line([-1, 451, -1, 508], cream, 1.4)
    for (let y = 455; y < 508; y += 7) box(-3, y, 6, 2, light)
    point(0, 508, 2)
  }
  if (name === 'eiffel' || name === 'tokyo') {
    const paris = name === 'eiffel',
      paint = paris ? (day ? '#78403b' : '#ff9320') : red
    const levels = paris
      ? [
          [0, 63, 18],
          [57, 37, 13],
          [116, 20, 8],
          [180, 10, 5],
          [276, 5, 5],
        ]
      : [
          [0, 48, 13],
          [64, 25, 10],
          [145, 10, 6],
          [215, 6, 5],
          [250, 4, 4],
        ]
    const color = (y) => (!paris && ((y > 110 && y < 153) || (y > 192 && y < 222)) ? cream : paint)
    for (let i = 1; i < levels.length; i++) {
      const [a, w, t] = levels[i - 1],
        [b, v, k] = levels[i]
      for (let s of [-1, 1]) {
        const X = (h, l) => s * (w + (v - w) * h - l * (t + (k - t) * h))
        poly([X(0, 0), a, X(1, 0), b, X(1, 1), b, X(0, 1), a], day ? '#36192870' : '#7a201e9e', edge, 1.8)
        for (let j = 0; j < 7; j++) {
          const h = j / 7,
            l = (j + 1) / 7,
            y = a + (b - a) * h,
            z = a + (b - a) * l
          line([X(h, 0), y, X(l, 1), z, X(l, 0), z, X(h, 1), y, X(h, 0), y, X(l, 0), z], color(y), 1.9)
          line([X(h, 1), y, X(l, 1), z], color(y), 2.1)
          dot(X(h, 0), y, 1.1, cream)
        }
      }
      if (!paris || i > 1) {
        line([-w + t, a, v - k, b, -v + k, b, w - t, a], paint, 1.6)
        box(-w, a, 2 * w, 2.4, paint)
      }
    }
    if (paris) {
      for (let s of [1, -1]) {
        const arch = []
        for (let x = 0; x <= 44; x += 2) arch.push(s * x, 47 - 40 * (x / 44) ** 2.8)
        line(arch, edge, 6)
        line(arch, paint, 3)
      }
    }
    for (let [y, w, h] of paris
      ? [
          [54, 40, 7],
          [113, 24, 6],
          [272, 10, 11],
        ]
      : [
          [140, 21, 12],
          [246, 8, 10],
        ]) {
      box(-w, y, w * 2, h, edge)
      box(-w, y + h - 2, w * 2, 2, cream)
      for (let x = -w + 1; x < w - 1; x += 3.5) box(x, y + 1, 2, h - 4, light)
      if (!day) glow(0, y, w * 1.8, '#ff9e2333')
    }
    const start = paris ? 283 : 256,
      tip = paris ? 330 : 333
    for (let y = start; y < tip; y += 3) {
      let w = 1 + (tip - y) * 0.06
      box(-w, y, w * 2, 3, Math.floor(y / 10) % 2 === 0 ? cream : paint)
    }
    point(0, tip, 1.9)
  }
  if (name === 'opera') {
    const shadow = day ? '#97b8d1' : gold ? '#c16661' : '#615c88'
    box(-92, 2, 184, 10, dark)
    for (let i = 0; i < 6; i++) box(-90, 2 + i * 1.6, 179, 0.5, light)
    function sail(x, y, w, h) {
      ctx.save()
      ctx.translate(x, y)
      ctx.scale(w, h)
      const shape = (d, col) => {
        const p = new Path2D(d)
        ctx.fillStyle = col
        ctx.fill(p)
      }
      shape('M0 0 Q-.08 .5 -.48 1 Q.36 1.025 .57 0 Z', edge)
      shape('M0 0 Q-.07 .48 -.45 .98 Q.34 .995 .55 0 Z', day ? '#fff4df' : gold ? '#ffc889' : '#ffdda9')
      shape('M0 0 Q.11 .77 -.45 .98 Q.34 .995 .55 0 Z', shadow)
      shape('M.06 0 Q.13 .64 .5 0 Z', dark)
      ctx.restore()
    }
    sail(-32, 12, 80, 55)
    sail(29, 12, -73, 48)
    sail(-2, 12, 70, 40)
    sail(-55, 11, 60, 33)
    sail(46, 11, -47, 31)
    sail(65, 11, -35, 22)
    sail(-70, 11, 34, 20)
    box(-88, 11, 176, 1, cream)
  }
  if (name === 'westertoren') {
    const brick = day ? '#a55642' : dark
    tier(0, 39, 6.2, 6.2, brick, glass)
    for (let [y, w, h] of [
      [39, 5.6, 13],
      [52, 4.6, 12],
      [64, 3.5, 7],
    ]) {
      box(-w, y, 2 * w, h, glass)
      for (let i of [-1, -0.5, 0, 0.5, 1]) box(i * w - 0.38, y, 0.76, h, cream)
      for (let k of [y, y + h - 1]) box(-w - 1, k, w * 2 + 2, 1.1, light)
    }
    dot(0, 58, 3.6, edge)
    dot(0, 58, 2.9, light)
    dot(0, 58, 2.45, glass)
    line([0, 60, 0, 58, 1.7, 57], cream, 0.35)
    dot(0, 74, 3.9, '#247dc9')
    for (let x of [0, 2.3, 4]) for (let s of [-1, 1]) line([0, 78, s * x, 76, s * x * 0.6, 70], light, 0.62)
    line([0, 78, 0, 82], cream, 0.6)
    line([-1.2, 81, 1.2, 81], cream, 0.44)
    box(-3.4, 70, 6.8, 1.5, light)
  }
  if (name === 'castle') {
    poly([-25, 0, -19, 12, 19, 12, 25, 0], dark, edge, 0.5)
    for (let i = 0; i < 5; i++) {
      const y = 12 + i * 7.5,
        w = 18 - i * 2.45
      box(-w, y, 2 * w, 7.5, day ? '#f9efdc' : '#f4c497')
      box(-w, y, w * 0.55, 7.5, day ? '#9baec5' : '#856979')
      for (let x = -w + 1; x < w - 1; x += 2.2) box(x, y + 1, 1.1, 3, glass)
      poly(
        [-w - 3, y + 6, -w, y + 5, -w * 0.6, y + 9, w * 0.6, y + 9, w, y + 5, w + 3, y + 6, w, y + 4, -w, y + 4],
        day ? '#14716b' : '#14505b',
        edge,
        0.58,
      )
      if (i !== 1) poly([-w * 0.7, y + 4, 0, y + 10, w * 0.7, y + 4, 0, y + 7], cream, edge, 0.36)
      for (let s of [-1, 1]) dot(s * (w + 3), y + 6, 0.64, light)
    }
    poly([-10, 47, 0, 53, 10, 47], dark, edge, 0.55)
    for (let s of [-1, 1]) line([s * 5, 50, s * 6, 53, s * 5, 52], light, 1)
  }
}

// Project the span along its actual axis, including the deck approaches.
export function harbourBridge({ project, f, y, alt }, { box, line, dot, day, gold }) {
  const edge = day ? '#103663' : '#11152d',
    lit = day ? '#9bdcff' : '#ffca68'
  const P = (t, h) => {
    const [u, z] = project(-33.85245 + 0.0041 * (t - 0.5), 151.21075 + 0.00257 * (t - 0.5))
    return [768 + (u * f) / z, y + ((alt - h) * f) / z]
  }
  const arch = (t, upper) => P(t, (upper ? 134 : 116) - (upper ? 84 : 106) * (2 * t - 1) ** 2)
  for (let i = 0; i < 28; i++) {
    const a = i / 28,
      b = (i + 1) / 28
    line([...arch(a, true), ...arch(b, true), ...arch(b, false), ...arch(a, false), ...arch(b, true)], edge, 3)
    line([...P(a, 51), ...arch(a, false)], edge, 1.6)
    line([...arch(a, true), ...arch(b, true)], lit, 0.85)
    dot(...arch(a, true), 1.2, lit)
  }
  for (let t of [-0.49, -0.36, -0.23, -0.12, 1.12]) line([...P(t, 0), ...P(t, 50)], edge, 10)
  line([...P(-0.57, 50), ...P(1.19, 50)], edge, 12)
  line([...P(-0.57, 55), ...P(1.19, 55)], lit, 2)
  for (let t of [-0.027, 1.027]) {
    const [x, v] = P(t, 89)
    box(x - 16, v, 32, P(t, 0)[1] - v, edge)
    box(x - 13, v + 3, 17, P(t, 0)[1] - v - 3, day ? '#b58772' : gold ? '#e18560' : '#8c6681')
    for (let i = 0; i < 3; i++) box(x - 11 + 5 * i, v + 6, 2, 14, edge)
    box(x - 14, v + 1, 27, 2, lit)
  }
}
