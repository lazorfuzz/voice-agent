import { Path2D } from '@napi-rs/canvas'

// Anchors (lat, lon), footprint replacement radius in metres, and elevation
// where the terrain raster includes the structure itself.
export const landmarks = {
  sf: [
    [37.78974, -122.39697, 32, 5, 'salesforce'],
    [37.789798, -122.395275, 17, 4, 'fremont'],
    [37.795444, -122.393612, 8, 2, 'ferry'],
    [37.79519, -122.40282, 30, 6, 'pyramid'],
  ],
  tokyo: [
    [35.65858, 139.74543, 47, 20, 'tokyo'],
    [35.660848, 139.740693, 44, 30, 'mori'],
  ],
  paris: [[48.85826, 2.2945, 88, 34, 'eiffel']],
  osaka: [[34.68738, 135.52586, 32, 28, 'castle']],
  hongkong: [
    [22.27915, 114.16153, 37, 11, 'boc'],
    [22.28529, 114.15928, 36, 6, 'ifc'],
    [22.284611, 114.154729, 32, 7, 'center'],
  ],
  amsterdam: [[52.37453, 4.88353, 9, 2, 'westertoren']],
  sydney: [[-33.85678, 151.2153, 100, 0, 'opera']],
  taipei: [
    [25.03367, 121.56481, 46, 12, 'taipei'],
    [25.036256, 121.566063, 24, 13, 'nanshan'],
  ],
  nyc: [
    [40.713, -74.01319, 39, 5, 'wtc'],
    [40.713513, -74.014865, 24, 4, 'vesey'],
    [40.712511, -74.015424, 23, 4, 'liberty'],
  ],
  london: [[51.500705, -0.124573, 12, 6, 'elizabeth']],
  melbourne: [
    [-37.821591, 144.964538, 31, 6, 'eureka'],
    [-37.823153, 144.963961, 30, 6, 'australia108'],
    [-37.821491, 144.968435, 24, 11, 'artsCentre'],
    [-37.816616, 144.967549, 10, 15, 'paulSpire'],
    [-37.817111, 144.967654, 7, 15, 'paulTower'],
    [-37.817055, 144.967853, 7, 15, 'paulTower'],
  ],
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
  if (name === 'eureka') {
    tier(0, 266, 31, 27)
    tier(266, 31, 27, 27, '#da9042', '#a55c32')
    for (let y = 9; y < 297; y += 3.2) {
      const width = y < 266 ? 31 - (y * 4) / 266 : 27
      line([-width, y, -7, y], y > 266 ? cream : glint, 0.95)
      line([10, y, width, y], y > 266 ? cream : glint, 0.95)
    }
    box(-7, 0, 16, 297, day ? '#185287' : edge)
    box(-7, 266, 16, 31, '#ffb342')
    box(7, 226, 3, 71, '#e24331')
    box(-27, 296, 54, 2, light)
    for (const x of [-26, 25]) point(x, 298)
  }
  if (name === 'australia108') {
    // The narrower upper shaft continues through the setback at the shoulders.
    tier(0, 263, 25, 25, dark, glass)
    tier(263, 54, 16, 16, dark, glass)
    box(-13, 0, 7, 317, glint + '44')
    box(-5, 0, 6, 317, edge + '66')
    for (let y = 14; y < 317; y += 12) {
      const w = y < 263 ? 25 : 16
      line([-w, y, -6, y + 1, 2, y - 0.5, w, y], glint, 0.9)
    }
    for (const x of [-16, -6, 2, 16]) line([x, 0, x, 317], glint, 0.8)
    line([-16, 316, -6, 317, 2, 315.5, 16, 316], glint, 1.4)

    // The Starburst is star-shaped in plan. From the east its projecting
    // faces form a shallow band around levels 70–71. The mapped part spans
    // 208–221 m, with the outer corners projecting to ±33 m in this view.
    const brass = day ? '#d49b50' : gold ? '#efab55' : '#be7b3c'
    const bronze = day ? '#8b603b' : '#794328'
    poly([-33, 208, -24, 205, 24, 205, 32, 208, 20, 212, -20, 212], edge)
    const corners = [
      [-33, 210],
      [-20, 212],
      [-8, 211],
      [2, 213],
      [19, 211],
      [32, 208],
    ]
    const faces = [brass, bronze, brass, light, bronze]
    for (let i = 0; i < faces.length; i++) {
      const [x, y] = corners[i],
        [u, v] = corners[i + 1]
      poly([x, y, u, v, u, v + 10, x, y + 10], faces[i], edge, 0.55)
      line([x, y + 10, u, v + 10], cream, 0.85)
    }
    // Recessed glazing and a shadow under the projecting floors.
    poly([-31, 212, -21, 213.5, -21, 220, -31, 218.5], glass)
    poly([20, 213, 31, 210.5, 31, 216.5, 20, 219], glass)
    line([-19, 216, -8, 215, 2, 217, 18, 215], bronze, 1.6)
    for (const x of [-15, 15]) point(x, 317, 1.1)
  }
  if (name === 'artsCentre') {
    const steel = day ? '#f4f6f7' : gold ? '#ffca8b' : '#a4dfff'
    box(-38, 0, 76, 16, dark)
    box(-38, 13, 76, 2, light)
    // Curved canopy and tapering lattice, measured in metres above street level.
    const radius = (y) => 0.6 + 10 * ((152 - y) / 136) ** 1.45 + 30 * Math.exp((16 - y) / 10)
    for (let y = 16; y < 152; y += 8) {
      const a = radius(y),
        b = radius(y + 8)
      for (const s of [-1, 1]) {
        const brace = [s * a, y, s * b, y + 8, -s * b, y + 8, s * a, y]
        line(brace, edge, 1.55)
        line(brace, y < 32 ? light : steel, 0.82)
      }
    }
    line([0, 152, 0, 162], edge, 2.1)
    line([0, 152, 0, 162], steel, 1.1)
    point(0, 162, 1.2)
  }
  if (name === 'paulSpire' || name === 'paulTower') {
    const h = name === 'paulSpire' ? 96 : 60
    const stone = day ? '#d0965f' : '#8c5671'
    box(-7, 0, 14, h * 0.55, stone)
    for (const x of [-5, -1, 3]) box(x, h * 0.35, 2, h * 0.16, edge)
    poly([-7, h * 0.55, 0, h, 7, h * 0.55], stone, edge, 0.9)
    line([-7, h * 0.55, 0, h, 0, h * 0.55], light, 1.2)
  }
  if (name === 'elizabeth') {
    const stone = day ? '#e2b773' : gold ? '#ffab61' : '#df9054'
    const slate = day ? '#3e5159' : '#262041'
    box(-8, 0, 16, 64, stone)
    box(-8, 0, 5, 64, dark)
    for (let x of [-8, -5.5, -3, -0.25, 2.5, 5.25, 8]) {
      line([x, 0, x, 64], edge, 0.64)
      for (let y = 2; y < 46; y += 6) box(x + 0.34, y, 0.55, 4.8, cream)
    }
    for (let y of [12, 24, 36, 46, 49, 61, 64]) {
      box(-8.6, y, 17.2, 1.35, edge)
      box(-8.6, y + 0.65, 17.2, 0.7, light)
    }
    // The two clock faces share the same hands, foreshortened on the south face.
    for (const [x, width] of [
      [-5.5, 0.5],
      [2.5, 1],
    ]) {
      ctx.save()
      ctx.translate(x, 55)
      ctx.scale(width, 1)
      box(-4.8, -4.5, 9.6, 9, edge)
      if (!day) glow(0, 0, 12, '#ffc76088')
      dot(0, 0, 4.15, light)
      dot(0, 0, 3.65, '#fff4d9')
      for (let i = 0; i < 12; i++) {
        ctx.rotate(Math.PI / 6)
        box(-0.16, 2.75, 0.32, 0.8, edge)
      }
      line([-1.7, 1.1, 0, 0, 2.35, 1.6], edge, 0.48)
      ctx.restore()
    }
    for (let x = -7.5; x < 8; x += 1.45) {
      box(x, 61.4, 0.68, 2.6, stone)
      dot(x + 0.34, 64, 0.35, cream)
    }
    poly([-8, 65, -4, 74, 4, 74, 8, 65], slate, edge, 0.6)
    for (let x = -6; x <= 6; x += 2) line([x, 65, x * 0.47, 74], stone, 0.22)
    box(-4, 74, 8, 6, stone)
    for (let x = -3.5; x < 4; x += 1.5) box(x, 74, 0.8, 5.6, edge)
    poly([-5, 80, 0, 93, 5, 80], slate, edge, 0.65)
    for (let x = -4; x <= 4; x += 2) line([x, 80, 0, 93], stone, 0.24)
    for (let y of [73.8, 78, 80]) box(-5, y, 10, 0.55, light)
    for (let s of [-1, 1]) {
      line([8 * s, 70, 8 * s, 65, 4 * s, 74, 4 * s, 80, 0, 93], light, 0.57)
      dot(8 * s, 70, 0.5, light)
    }
    line([0, 91, 0, 96], stone, 0.75)
    dot(0, 92, 1.1, light)
    dot(0, 96, 0.64, cream)
  }
  if (name === 'wtc') {
    // The square parapet is turned 45 degrees from the base. The Hudson
    // view has a central triangular plane flanked by two inverted triangles.
    tier(0, 57, 34, 34)
    tier(57, 360, 34, 32)
    poly([-34, 57, -32, 417, 0, 417], mid + 'cf', glint, 1)
    poly([-34, 57, 0, 417, 34, 57], day ? '#2c80b59c' : '#10193966', glint, 1)
    poly([0, 417, 32, 417, 34, 57], day ? '#b2dcf8cd' : mid + 'ad', glint, 1)
    box(-32, 416, 64, 2, glint)
    for (let y = 420; y <= 432; y += 5) box(-22, y, 44, 2, edge)
    for (let x = -18; x <= 18; x += 9) box(x, 418, 1.4, 14, glint)
    for (const side of [-1, 1]) line([22 * side, 431, 0, 466], mid, 0.8)
    line([0, 418, 0, 541], edge, 4)
    line([-0.6, 432, -0.6, 541], day ? glint : cream, 1.65)
    for (let y = 436; y < 520; y += 14) box(-3, y, 6, 3, day ? edge : light)
    point(0, 541, 2)
  }
  if (name === 'vesey' || name === 'liberty') {
    // The two copper roofs at Brookfield Place sit in front of the WTC.
    const dome = name === 'liberty',
      h = dome ? 197 : 226
    const copper = day ? '#568a82' : gold ? '#654057' : '#2e5361'
    tier(0, h - 43, 32, 32, day ? '#ad9173' : dark, glass)
    tier(h - 43, 24, 26, 26, day ? '#c8a589' : mid, dark)
    if (dome) {
      ctx.beginPath()
      ctx.ellipse(0, h - 19, 24, 19, 0, 0, Math.PI)
      ctx.fillStyle = copper
      ctx.fill()
      ctx.strokeStyle = edge
      ctx.lineWidth = 1
      ctx.stroke()
    } else poly([-27, h - 19, 0, h, 27, h - 19], copper, edge, 1)
    box(-27, h - 21, 54, 2, glint)
  }
  if (name === 'mori') {
    // The curving parapet of Azabudai Hills sits just left of Tokyo Tower.
    tier(0, 300, 49, 46, glass, dark)
    poly([-46, 300, -46, 319, -34, 325, -14, 322, 5, 319, 28, 326, 44, 322, 46, 300], dark, edge, 1)
    for (let i = -9; i <= 9; i++) {
      const x = i * 4.8
      const y = 320 - 3 * Math.cos(i * 0.55)
      line([x * 1.09, 0, x, 300, x * 0.98, y], Math.abs(i) === 6 ? glint : mid, Math.abs(i) === 6 ? 2 : 0.75)
    }
    for (const y of [72, 154, 231, 298]) box(-46, y, 92, 1.6, day ? glint : light)
    for (const x of [-33, 28]) point(x, 325)
  }
  if (name === 'ferry') {
    box(-7, 10, 14, 36, day ? '#dec8ac' : mid)
    box(-8, 41, 16, 12, cream)
    dot(0, 47, 5, edge)
    dot(0, 47, 3.7, cream)
    line([-2, 48, 0, 47, 0, 50], edge, 1)
    box(-6, 53, 12, 9, dark)
    for (let x = -5; x <= 5; x += 3) box(x, 53, 1.5, 9, light)
    poly([-7, 62, 0, 72, 7, 62], mid, edge, 1)
    line([0, 72, 0, 75], edge, 1)
  }
  if (name === 'fremont') {
    tier(0, 217, 21, 18, glass, dark)
    poly([-18, 217, -18, 231, 18, 222, 18, 217], mid)
    line([-18, 0, -18, 231, 18, 222, 21, 0], glint, 1.6)
    line([-21, 0, 20, 115, -18, 231], cream, 2)
    line([-21, 115, 20, 115, -20, 90, 20, 90], glint, 1.6)
    line([-18, 230, -18, 245], glint, 1.6)
  }
  if (name === 'center') {
    tier(0, 270, 32, 32)
    tier(270, 30, 24, 24)
    for (let x = -30; x <= 30; x += 10) line([x, 0, x, 270, x * 0.55, 300], glint, 1)
    line([-20, 300, 0, 315, 20, 300], glint, 2)
    line([0, 300, 0, 346], edge, 2)
    point(0, 346)
  }
  if (name === 'nanshan') {
    tier(0, 241, 33, 26, glass, mid)
    poly([-26, 241, -26, 270, 3, 272, 26, 263, 26, 241], day ? '#83bacc' : mid, edge, 1)
    for (let i = -4; i <= 4; i++) line([i * 7, 0, i * 5.8, 240, i * 5.8, 270 - Math.max(i, 0) * 2], glint, 1.25)
    line([-33, 0, -26, 270, 1, 272, 1, 242, 26, 241], glint, 2)
    box(-26, 214, 52, 3, edge)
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
  if (name === 'salesforce') {
    // Continuous horizontal fins and the softly rounded light screen.
    const width = (y) => 30 - 12 * (y / 326) ** 3
    for (let y = 0; y < 280; y += 40) tier(y, 40, width(y), width(y + 40))
    for (let y = 0; y < 326; y += 3.6) {
      const w = width(y)
      if (y >= 280) box(-w, y, 2 * w, 3.7, day ? '#93bed5' : mid)
      line([-w, y, w, y], y >= 280 ? (day ? glint : cream) : glint, y >= 280 ? 1.7 : 0.85)
    }
    for (const x of [-0.84, -0.5, 0.6, 0.86]) {
      const pts = []
      for (let y = 0; y <= 325; y += 5) pts.push(x * width(y), y)
      line(pts, glass + '98', 1.6)
    }
    box(-18, 325, 36, 1, glint)
    point(15, 326, 1.2)
  }
  if (name === 'ifc') {
    // Recessed corners, mechanical bands and the swept fins of Two IFC.
    tier(0, 316, 30, 30)
    tier(316, 65, 30, 24)
    for (const y of [102, 209, 308, 372]) box(-29, y, 58, 3, glint)
    for (let x = -27; x <= 27; x += 3) {
      line([x, 0, x, 315, x * 0.82, 381], Math.abs(x) === 21 ? edge : glint, Math.abs(x) === 21 ? 2.4 : 0.7)
    }
    // The ribs sweep in from the sides, leaving a broad, nearly flat crest.
    poly([-24, 380, -21, 395, -15, 407, -10, 414, 10, 414, 15, 407, 21, 395, 24, 380], dark, edge, 1)
    for (let x = -24; x <= 24; x += 4) {
      const a = Math.abs(x / 24)
      const rib = [x, 380, x * 0.92, 394, x * 0.74, 406, x * 0.48, 416 - 3 * a]
      line(rib, edge, 2.6)
      line(rib, day ? '#d9ebf0' : '#e6edff', 1.45)
    }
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
    // Eight eight-storey sections end just below the 91st-floor terrace.
    tier(0, 110, 42, 31)
    for (let i = 0; i < 8; i++) {
      const y = 110 + i * 35
      tier(y, 35, 31, 36, day ? '#137c87' : glass, day ? '#144b62' : mid)
      for (let x = -3; x <= 3; x++) line([x * 9, y, x * 10.5, y + 34], glint, 0.82)
      box(-36, y + 32, 72, 2, edge)
      box(-36, y + 34, 72, 1.4, i === 7 ? cream : glint)
      for (let s of [-1, 1]) dot(35 * s, y + 33, 1.6, light)
    }
    tier(390, 49, 16, 15, day ? '#23667c' : glass)
    for (const x of [-12, -6, 6, 12]) line([x, 390, x, 439], glint, 1.3)
    tier(439, 9, 8, 7)
    line([0, 448, 0, 508], edge, 3)
    line([-1, 449, -1, 508], day ? glint : cream, 1.4)
    for (let y = 450; y < 491; y += 7) box(-2, y, 4, 2, day ? mid : light)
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
    // Tokyo Tower's seven equal paint bands begin at the main observatory.
    const color = (y) => {
      if (paris) return paint
      if (!day) return y > 250 ? cream : '#ff902b'
      return y >= 150 && Math.floor(((y - 150) * 7) / 183) % 2 ? '#fff9ef' : '#e54822'
    }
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
        line([-w + t, a, v - k, b, -v + k, b, w - t, a], color(a), 1.6)
        box(-w, a, 2 * w, 2.4, color(a))
      }
    }
    if (paris) {
      for (let s of [1, -1]) {
        const arch = []
        for (let x = 0; x <= 44; x += 2) arch.push(s * x, 47 - 40 * (x / 44) ** 2.8)
        line(arch, edge, 6)
        line(arch, paint, 3)
      }
      poly([-8, 282, -4, 300, 4, 300, 8, 282], paint, edge, 1.2)
      box(-5, 298, 10, 2, cream)
    } else {
      const arch = []
      for (let x = -35; x <= 35; x += 2) arch.push(x, 39 - 34 * (x / 35) ** 2)
      line(arch, edge, 5)
      line(arch, color(0), 3)
      box(-22, 0, 44, 16, day ? '#eee8de' : dark)
      box(-22, 13, 44, 3, paint)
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
    const start = paris ? 300 : 256,
      tip = paris ? 330 : 333
    for (let y = start; y < tip; y += 3) {
      const w = 0.95 + (tip - y) * 0.052
      box(-w, y, w * 2, Math.min(3, tip - y), paris ? (day ? edge : cream) : color(y))
    }
    point(0, tip, 1.9)
  }
  if (name === 'opera') {
    // East elevation of Bennelong Point. The three tall shells lean south,
    // with a lower return shell and a separate pair over the restaurant.
    const tile = day ? '#fff8e6' : gold ? '#ffdb9a' : '#fff0cf'
    const shade = day ? '#a6b9d0' : gold ? '#b76b67' : '#596592'
    const ribs = day ? '#e1dbc9' : gold ? '#e4a16f' : '#a4a4c0'
    const podium = day ? '#c9a487' : gold ? '#9d5652' : '#423457'
    function surface(d, fill, stroke = edge, width = 0.65) {
      const path = new Path2D(d)
      ctx.fillStyle = fill
      ctx.fill(path)
      if (stroke) {
        ctx.strokeStyle = stroke
        ctx.lineWidth = width
        ctx.stroke(path)
      }
    }
    // Forecourt continues south onto land. Trace the seawall around the point.
    poly(
      [-170, -5, -137, -4, -114, -3, -89, -3, -15, -4, 42, -6, 76, -6, 95, -4, 98, 0, 75, 4, -170, 4],
      podium,
      edge,
      0.75,
    )
    line([-170, -2, -120, 0, -90, 0, 42, -2, 76, -2, 95, 0], light, 0.8)
    box(-92, 0, 184, 4, podium)
    box(-79, 4, 158, 9, podium)
    poly([-74, 11, -70, 21, -48, 22, -17, 14, 74, 12], podium, edge, 0.55)
    box(-88, 2, 171, 1, edge)
    box(-31, 5, 108, 4, glass)
    for (let i = -29; i < 76; i += 5) box(i, 5, 1.2, 3, light)
    for (let i = 0; i < 4; i++) box(-84 + i * 3, 4 + i * 1.3, 40, 0.55, light)
    surface('M-71 20 Q-33 33 39 13 L-11 13 L-42 18Z', glass)
    surface('M-5 13 Q12 42 42 38 Q41 26 35 13 Q24 27 -5 13Z', tile)
    surface('M-5 13 L8 33 Q23 27 35 13 Q19 21 -5 13Z', ribs, null)
    surface('M-26 67 Q-13 41 -10 13 Q4 17 11 31 Q1 58 -26 67Z', tile)
    surface('M-26 67 Q-12 42 -10 13 Q-9 41 -26 67Z', shade, null)
    surface('M-26 67 Q-3 52 11 31 Q5 21 -10 13 Q4 30 -26 67Z', ribs, null)
    surface('M-44 54 Q-35 35 -32 16 Q-19 21 -10 13 Q-17 49 -44 54Z', tile)
    surface('M-44 54 Q-36 34 -32 16 L-25 34 Q-33 46 -44 54Z', shade, null)
    surface('M-69 44 Q-58 35 -52 20 Q-42 24 -32 16 Q-39 44 -69 44Z', tile)
    surface('M-69 44 Q-58 35 -52 20 L-47 33Z', ribs, null)
    surface('M41 12 L57 21 L79 12Z', glass)
    surface('M51 13 Q64 30 87 29 L75 12 Q64 17 51 13Z', tile)
    surface('M41 29 Q51 19 53 12 Q60 17 70 13 Q63 28 41 29Z', tile)
    surface('M41 29 L53 12 L57 21Z', shade, null)
    line([-35, 11, 78, 11], light, 0.85)
  }
  if (name === 'westertoren') {
    const brick = day ? '#a65e44' : gold ? '#853d3d' : dark
    const trim = day ? '#f6dfbf' : gold ? '#ffc281' : '#bac3e5'
    box(-6.2, 0, 12.4, 40, brick)
    for (let x of [-5.9, -4.7, 4.3, 5.5]) box(x, 0, 0.48, 40, trim)
    for (let x of [-3.9, -1.1, 1.7]) {
      box(x, 23, 2.2, 11, glass)
      dot(x + 1.1, 34, 1.1, glass)
      box(x + 0.9, 23, 0.32, 11, brick)
    }
    for (let y of [18, 21, 37, 39]) box(-6.4, y, 12.8, 0.55, trim)
    for (let [y, w, h] of [
      [40, 5.4, 12],
      [52, 4.5, 12],
      [64, 3.4, 8],
    ]) {
      box(-w, y, 2 * w, h, glass)
      for (let i of [-1, -0.55, 0, 0.55, 1]) box(i * w - 0.35, y, 0.7, h, trim)
      for (let k of [y, y + h - 1]) box(-w - 0.8, k, w * 2 + 1.6, 0.85, trim)
    }
    dot(0, 57.8, 3.65, edge)
    dot(0, 57.8, 3, light)
    dot(0, 57.8, 2.48, glass)
    line([0, 60, 0, 57.8, 1.7, 57], cream, 0.35)
    // Blue imperial crown, gold arches, orb and cross.
    box(-3.4, 71, 6.8, 1.4, light)
    dot(0, 75.2, 3.9, '#286cbe')
    for (let s of [-1, 1]) {
      line([0, 79.6, 2.6 * s, 79, 4.1 * s, 77.3, 4.2 * s, 75.4, 3 * s, 72], light, 0.65)
      line([0, 79.6, 1.65 * s, 77.6, 1.5 * s, 72], light, 0.46)
    }
    dot(0, 80.6, 1.15, light)
    line([0, 81.5, 0, 85], cream, 0.52)
    line([-1.1, 83.6, 1.1, 83.6], cream, 0.45)
  }
  if (name === 'castle') {
    const wall = day ? '#fff9eb' : gold ? '#ebbc8e' : '#d6d4d5'
    const teal = day ? '#41958b' : gold ? '#246569' : '#214f65'
    const gilt = day ? '#f4b645' : '#ffc864'
    poly([-25, 0, -19, 12, 19, 12, 25, 0], dark, edge, 0.5)
    for (let y = 1; y < 12; y += 1.6) {
      const w = 24 - y * 0.48
      line([-w, y, w, y], edge, 0.25)
      for (let x = -w + 2; x < w - 1; x += 3.5) line([x, y, x + 0.2, y - 1.4], edge, 0.22)
    }
    // Broad plaster walls below a dark, open observation floor. The west
    // elevation has paired lower gables and a single large central gable.
    function gable(x, y, w, h) {
      const ridge = [x - w, y, x - w * 0.44, y + h * 0.45, x, y + h, x + w * 0.44, y + h * 0.45, x + w, y]
      poly(ridge, wall, edge, 1.05)
      line(ridge, gilt, 0.34)
      for (let i = -1; i <= 1; i++) box(x + i * 1.1 - 0.36, y, 0.72, h * 0.29, glass)
      dot(x, y + h + 0.4, 0.54, gilt)
    }
    function roof(y, w, inset) {
      poly(
        [
          -w,
          y + 1,
          -w * 0.7,
          y + 1,
          -inset,
          y + 4,
          inset,
          y + 4,
          w * 0.7,
          y + 1,
          w,
          y + 1,
          w - 1,
          y - 1,
          0,
          y - 1.5,
          1 - w,
          y - 1,
        ],
        teal,
        edge,
        0.42,
      )
      line([-w, y + 0.9, 1 - w, y, 0, y - 0.45, w - 1, y, w, y + 1], gilt, 0.29)
      for (let s of [-1, 1]) dot(s * w, y + 1, 0.4, gilt)
    }
    for (const [y, w, h] of [
      [12, 18, 8],
      [20, 16, 7],
      [27, 14, 7],
      [34, 11, 6],
      [40, 9, 7],
    ]) {
      box(-w, y, w * 2, h, y >= 40 ? edge : wall)
      for (let x = 1 - w; x < w - 1; x += 2.7) box(x, y + 1, 1.15, 2.6, y >= 40 ? mid : glass)
      roof(y + h, w + 2.5, w * 0.66)
    }
    for (let s of [-1, 1]) gable(10 * s, 19.8, 7.2, 5.5)
    gable(0, 26.8, 11, 7.6)
    for (let s of [-1, 1]) gable(8 * s, 33.8, 4.6, 3.8)
    for (let y of [40.3, 43.5, 44.7]) box(-9.4, y, 18.8, 0.32, gilt)
    for (let x = -9; x <= 9; x += 1.5) box(x, 43.4, 0.23, 1.5, gilt)
    for (let x of [-6, 6]) dot(x, 41.9, 0.82, gilt)
    poly([-11, 47, -7, 52.5, 7, 52.5, 11, 47], teal, edge, 0.45)
    gable(0, 47, 5.6, 3.2)
    for (let s of [-1, 1]) line([s * 6, 52.6, s * 7, 54.8, s * 6, 54], gilt, 0.86)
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
  for (let t of [-0.57, -0.46, -0.35, -0.23, -0.12, 1.12, 1.19]) line([...P(t, 0), ...P(t, 50)], edge, 10)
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

// Seven arches along the mapped road between Westminster and the South Bank.
export function westminsterBridge({ project, f, y, alt }, { line, dot, poly, day, gold, glow, rand }) {
  const iron = day ? '#266354' : '#101833'
  const trim = day ? '#85baa0' : gold ? '#f19550' : '#69baa2'
  function span(t, height) {
    const [u, d] = project(51.500912 - 0.000114 * t, -0.123575 + 0.003578 * t)
    return [768 + (f * u) / d, y + (f * (alt - height)) / d]
  }
  // Victoria Embankment, following the mapped north bank beyond the bridge.
  const bank = [
    [51.50078, -0.123588],
    [51.501645, -0.123647],
    [51.502679, -0.12338],
    [51.503956, -0.123107],
    [51.504492, -0.122986],
    [51.505377, -0.1223],
  ]
  for (let j = 1; j < bank.length; j++) {
    const [u, d] = project(...bank[j - 1]),
      [v, z] = project(...bank[j])
    const at = (t, h) => {
      const k = f / (d + (z - d) * t)
      return [768 + k * (u + (v - u) * t), y + (alt - h) * k]
    }
    poly([...at(0, 0), ...at(1, 0), ...at(1, 6), ...at(0, 6)], day ? '#657280' : '#1a1c39', iron, 0.8)
    line([...at(0, 6), ...at(1, 6)], trim, 2)
    for (let i = 0; i < 6; i++) {
      const t = (i + 0.5) / 6
      const r = f / (d + (z - d) * t)
      line([...at(t, 6), ...at(t, 13)], iron, 1.2 * r)
      for (const [offset, height] of [
        [-3, 13],
        [3, 14],
        [0, 17],
      ]) {
        const [x, b] = at(t, height)
        dot(x + r * offset, b, 4.8 * r, day ? '#194e54' : gold ? '#422240' : '#191b38')
        dot(x + r * (offset - 0.7), b - r, 3.8 * r, day ? '#3c8470' : gold ? '#793651' : '#262a50')
      }
      const [x, b] = at(t + 0.05, 10)
      line([...at(t + 0.05, 6), x, b], iron, 1.4)
      if (!day) glow(x, b, r * 3, '#ffae5599')
      dot(x, b, 0.56 * r, day ? '#ffeed7' : '#ffb760')
    }
  }
  // East front of the Palace of Westminster. Project the narrow Gothic bays
  // and the two taller end pavilions over their mapped building footprints.
  const stone = day ? '#d49c64' : gold ? '#914657' : '#504265'
  const highlight = day ? '#ffe2a1' : gold ? '#ffb951' : '#efac60'
  function front(t, h) {
    const [u, d] = project(51.49956 + 0.00096 * t, -0.12398 + 0.0003 * t)
    return [768 + (f * u) / d, y + ((alt - h) * f) / d]
  }
  function panel(a, b, lo, hi, paint) {
    poly([...front(a, lo), ...front(b, lo), ...front(b, hi), ...front(a, hi)], paint)
  }
  for (let i = -8; i < 20; i++) {
    const a = i / 20,
      b = (i + 1) / 20
    const high = i < 3 || i >= 14
    const h = high ? 39 : 30
    panel(a, b, 4, h, stone)
    for (let j = 0; j < 3; j++) {
      const left = a + 0.006 + j * 0.014
      for (let bottom = 8; bottom < h - 4; bottom += 7) {
        const bright = rand() < 0.56
        const pane = day ? '#285578' : bright ? '#ffba57' : iron
        panel(left, left + 0.009, bottom, bottom + 4.8, pane)
        panel(left, left + 0.009, bottom + 3, bottom + 3.45, iron)
      }
    }
    for (const level of [6, 14, h - 2, h]) panel(a, b, level, level + 0.46, highlight)
    const tip = h + (high ? (i % 3 === 0 ? 8 : 5) : 3)
    panel(a, a + 0.004, 5, tip - 2, highlight)
    poly([...front(a - 0.004, tip - 2), ...front(a + 0.002, tip), ...front(a + 0.009, tip - 2)], highlight)
    for (let k = 0; k < 4; k++) {
      const left = a + k * 0.0125
      panel(left, left + 0.005, h, h + 1.15, stone)
    }
    if (high && i % 3 === 0) {
      panel(a - 0.01, a + 0.015, h - 7, h + 4, stone)
      for (const x of [a - 0.011, a + 0.013]) line([...front(x, h - 7), ...front(x, h + 6)], highlight, 1.6)
      poly([...front(a - 0.011, h + 4), ...front(a, h + 9), ...front(a + 0.015, h + 4)], iron)
    }
  }
  line([...front(-0.4, 4), ...front(1, 4), ...span(0, 6)], iron, 13)
  line([...front(-0.4, 6), ...front(1, 6), ...span(0, 8)], highlight, 2)
  for (let j = 0; j < 75; j++) {
    const [x, v] = front(rand(), 0)
    const height = rand() * 94
    line([x, v + height, x + 3 + 13 * rand(), v + height], highlight + '88', 1.5)
  }
  poly([...span(-0.15, 4), ...span(-0.15, 10), ...span(0, 11), ...span(0, 1)], stone)
  line([...span(-0.15, 9), ...span(0, 10)], iron, 8)
  for (let i = 0; i < 7; i++) {
    const t = i / 7
    const scale = span(t, 0)[1] - span(t, 1)[1]
    const arc = []
    for (let j = 0; j <= 30; j++) {
      const h = 1.8 + 6.2 * Math.sqrt(1 - (j / 15 - 1) ** 2)
      const a = t + j / 210
      arc.push(...span(a, h))
      line([...span(a, h), ...span(a, 10)], iron, scale * 0.58)
    }
    line(arc, iron, scale * 1.5)
    line(arc, trim, scale * 0.48)
    line([...span(t, 0), ...span(t, 9)], iron, 4 * scale)
    line([...span(t, 0), ...span(t, 8)], day ? '#ae977b' : '#614463', 2.5 * scale)
    line([...span(t, 10), ...span(t + 1 / 7, 10)], iron, 3 * scale)
    line([...span(t, 11), ...span(t + 1 / 7, 11)], trim, 0.5 * scale)
    for (let k = 1; k < 12; k++) {
      const u = t + k / 84
      line([...span(u, 11), ...span(u, 12.4)], iron, 0.25 * scale)
    }
    line([...span(t, 12.4), ...span(t + 1 / 7, 12.4)], trim, 0.32 * scale)
    line([...span(t, 10), ...span(t, 15)], iron, 0.55 * scale)
    const [x, v] = span(t, 15)
    if (!day) glow(x, v, 6 * scale, '#ffae3877')
    dot(x, v, 0.75 * scale, '#ffe393')
  }
}

// Princes Bridge viewed from upstream, with its three iron arches.
export function princesBridge({ project, f, y, alt }, { line, dot, day, glow }) {
  const iron = day ? '#10445f' : '#141933'
  const stone = day ? '#e4b588' : '#ac7891'
  function span(t, h) {
    const [u, d] = project(-37.81978 + 0.000972 * t, 144.96851 - 0.000455 * t)
    return [768 + (f * u) / d, y + (f * (alt - h)) / d]
  }
  for (let i = 0; i < 3; i++) {
    const arc = []
    for (let j = 0; j <= 24; j++) {
      const t = (i + j / 24) / 3
      const h = 2 + 6 * (1 - (j / 12 - 1) ** 2)
      arc.push(...span(t, h))
      line([...span(t, h), ...span(t, 10)], iron, 1.4)
    }
    line(arc, iron, 3)
    line(arc, stone, 1)
  }
  line([...span(0, 11), ...span(1, 11)], iron, 5)
  line([...span(0, 12), ...span(1, 12)], stone, 1.4)
  for (let i = 0; i <= 6; i++) {
    const t = i / 6
    if (i % 2 === 0) line([...span(t, 0), ...span(t, 10)], stone, 7)
    line([...span(t, 12), ...span(t, 17)], iron, 1.5)
    const [x, v] = span(t, 17)
    if (!day) glow(x, v, 10, '#ffac4555')
    dot(x, v, 1.7, '#ffde93')
  }
}
