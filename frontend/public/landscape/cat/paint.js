// Hand-drawn cels in the rig's 150 × 200 coordinates. The camera stays
// fixed while the ears, face, chest and bell move on their own pivots.
const ink = '#0d0b19'
const coat = '#252438'
const shade = '#171627'
const light = '#41405b'
const rim = '#ffbf76'
const sides = [-1, 1]
const { sin, cos, PI } = Math

function draw(c, path, fill, stroke = null, width = 2) {
  const p = typeof path === 'string' ? new Path2D(path) : path
  if (fill) {
    c.fillStyle = fill
    c.fill(p)
  }
  if (stroke) {
    c.lineWidth = width
    c.strokeStyle = stroke
    c.stroke(p)
  }
}

function oval(c, x, y, rx, ry, fill, stroke, width) {
  const path = new Path2D()
  path.ellipse(x, y, rx, ry, 0, 0, PI * 2)
  draw(c, path, fill, stroke, width)
}

function sparkle(c, x, y, size, color) {
  if (size <= 0) return
  c.save()
  c.translate(x, y)
  c.scale(size, size)
  draw(c, 'M0 -1.28 Q.08 -.1 1 0 Q.08 .1 0 1.28 Q-.08 .1 -1 0 Q-.08 -.1 0 -1.28Z', color)
  c.restore()
}

function tail(c, points) {
  const path = new Path2D()
  for (const pt of points) path.lineTo(pt.x, pt.y)
  const radius = points[0].r
  draw(c, path, null, ink, radius * 2 + 4)
  draw(c, path, null, shade, radius * 2)
  c.save()
  c.translate(-1, -2)
  draw(c, path, null, coat, radius * 2 - 5)
  const end = points.at(-1)
  oval(c, end.x - 1, end.y - 3, 4.4, 2.5, light)
  c.restore()
}

function body(c, p) {
  // Anchor both paws to the wood while the shoulders rise and fall.
  c.save()
  c.translate(0, 194)
  c.scale(1 + .012*p.breath, 1 + .018*p.breath)
  c.translate(0, -194)
  draw(c, 'M40 92 Q28 113 34 138 Q26 145 26 171 Q25 194 46 194 L104 194 Q131 194 130 168 Q129 138 110 122 L97 90Z', shade, ink, 2.6)
  draw(c, 'M85 188 C78 163 90 131 111 128 C126 140 139 186 111 188Z', coat)
  draw(c, 'M111 131 Q130 145 127 171 Q123 146 111 141 L114 140Z', light)
  draw(c, 'M45 89 Q31 107 29 121 L34 119 L30 132 L36 130 Q34 140 44 165 L77 184 L94 166 Q88 152 108 131 L105 104Z', coat, ink)
  draw(c, 'M43 108 Q33 124 36 142 Q40 132 45 129 L49 134 L59 126 L65 135 L72 129 L83 134 L93 126 Q98 135 105 137 L108 114Z', shade)
  draw(c, 'M33 115 Q29 126 39 145 L40 138 L46 142 L44 120Z', light)
  // Forelegs and little curved toe lines.
  for (const x of [45, 76]) {
    c.save()
    c.translate(x, 0)
    draw(c, 'M-11 150 Q-12 162 -10 176 C-20 181 -18 195 -10 196 Q0 198 10 196 Q17 195 14 185 Q11 169 12 153', coat, ink, 2.1)
    draw(c, 'M10 155 L10 177 Q13 184 12 191 Q8 186 3 184Z', shade)
    draw(c, 'M-14 187 Q-12 179 -5 180 Q-1 181 -4 183Z', light)
    draw(c, 'M-8 196 Q-9 191 -6 188 M0 196 Q-1 191 1 189', null, ink, 1.5)
    c.restore()
  }
  draw(c, 'M92 164 Q100 158 110 162 M91 184 Q108 185 112 176', null, ink, 1.7)
  c.restore()
}

function collar(c, p) {
  c.save()
  c.translate(62 + p.lean*8, 109 - p.breath*1.3)
  c.rotate(p.roll*.26)
  draw(c, 'M-32 -9 Q-36 0 -30 5 Q3 17 37 3 Q41 -2 37 -12Z', '#ae2338', ink)
  draw(c, 'M-30 -5 Q5 2 36 -7 L36 -1 Q-1 11 -31 2Z', '#ff5052')
  c.translate(-8 + p.lean*7, 14)
  c.rotate(-p.roll*1.35 + .28*p.sparkle)
  oval(c,0,-6,3,4,'#f9ac42',ink,1.3)
  oval(c,0,2,8.7,8.7,'#d9812a',ink,1.9)
  oval(c,-1,0,7.2,6.5,'#ffcf51')
  oval(c,-3.4,-2,2.7,1.65,'#fffbc6')
  draw(c,'M-8 2 Q0 4 8 2 M0 5 L0 10',null,'#693322',1.35)
  oval(c,0,5,1.8,1.8,'#4a2521')
  c.restore()
}

function ear(c, side, turn, swivel) {
  c.save()
  c.translate(side * (32 - 5*turn*turn) - 4*turn, -21)
  c.rotate(side * (swivel - .21) + .09*turn)
  c.scale(side, 1)
  draw(c, 'M-22 -5 Q-12 -22 7 -34 Q14 -38 16 -31 Q22 -10 14 18Z', coat, ink, 2.6)
  draw(c, 'M-18 -7 Q-6 -23 10 -33 Q11 -33 12 -32 Q-6 -16 -7 -5Z', light)
  draw(c, 'M-10 -7 Q-1 -20 10 -26 Q15 -14 10 7Z', '#a65169', ink, 1.6)
  draw(c, 'M-5 -5 Q0 -17 9 -21 Q12 -10 7 3Z', '#ff9894')
  draw(c, 'M-10 0 L-7 -14 L0 -8 L4 -14 Q7 -4 4 3Z', '#ffd2ab')
  draw(c, 'M-10 -19 Q-1 -29 9 -34', null, rim, 1.35)
  c.restore()
}

function eye(c, x, y, side, width, p) {
  c.save()
  c.translate(x,y)
  c.scale(width,1)
  const open = p.lids
  // When closed the eyelid becomes an upward-curved smiling crescent.
  const top = -5 - 10*open, bottom = -5 + 20*open
  const edge = 2*(1-open)
  const lid = new Path2D()
  lid.moveTo(-9.5,edge)
  lid.bezierCurveTo(-9.5,top,9.5,top,9.5,edge)
  const shape = new Path2D(lid)
  shape.bezierCurveTo(9.5,bottom,-9.5,bottom,-9.5,edge)
  c.save()
  c.clip(shape)
  draw(c,shape,'#107465')
  oval(c,0,6,10,9,'#40d8a0')
  oval(c,0,10,8,5,'#affd9a')
  const gaze = p.focus + 1.5*sin(p.yaw) - .38*side
  oval(c,gaze,-1.8,6.5,9.3,'#08091b')
  oval(c,gaze-3.7,-5,3.05,3.25,'#fffdf0')
  sparkle(c,gaze+3.8,2.8,2.35,'#faffff')
  oval(c,-4.3,6.2,1.25,1,'#c4fff1')
  c.restore()
  draw(c,shape,null,ink,1.4)
  draw(c,lid,null,'#070612',3)
  c.restore()
}

function face(c,p,turn) {
  // A three-quarter resting view keeps both eyes legible at phone size.
  const squeeze = cos(turn*.52)
  const center = turn*14
  c.save()
  c.translate(center,2 - 18*p.pitch)
  for (const side of sides) {
    const width = squeeze - side*turn*.1
    const x = side*21*squeeze
    eye(c,x,0,side,width,p)
    c.save()
    c.translate(x,0)
    c.scale(side*width,1)
    draw(c,'M-6 -17 Q-2 -20 3 -18',null,'#77718a',1.8)
    oval(c,6,14,7,2.8,'#d56479')
    draw(c,'M3 15 L4 13 M7 15 L8 13',null,'#ffac9f',1.25)
    c.restore()
  }
  c.translate(turn*3.5, 7)
  c.scale(squeeze,1)
  // Small triangular nose and a contented little cat mouth.
  draw(c,'M-3 -1 Q0 -2.4 3 -1 Q1 2 0 2 Q-1 2 -3 -1Z','#ffa19c')
  const smile = 3.8 + p.sound*1.5
  draw(c,`M-6 4 Q-3 8 0 ${smile} Q3 8 6 4`,null,'#080815',2)
  c.restore()
}

function head(c,p) {
  const turn = sin(p.yaw)
  c.save()
  c.translate(p.x,p.y)
  c.rotate(p.roll)
  for (const side of sides) ear(c,side,turn,p.ear(side))
  const faceShape = new Path2D('M-47 -4 Q-44 -32 -12 -35 L-17 -42 Q-6 -42 0 -36 Q6 -43 15 -41 L11 -35 Q44 -34 48 -4 L53 2 L49 3 L55 11 L49 11 L52 17 L45 16 Q35 37 0 37 Q-34 37 -45 16 L-52 17 L-49 11 L-55 11 L-49 3 L-53 2Z')
  draw(c,faceShape,coat,ink,2.6)
  c.save()
  c.clip(faceShape)
  draw(c,'M-54 0 Q-38 -37 -5 -29 L-10 -26 Q14 -33 36 -20 L52 -7 L48 -50 L-48 -50Z',light)
  draw(c,'M-55 8 Q-41 26 -17 28 L-20 25 Q6 33 34 22 L30 26 Q47 18 55 4 L56 40 L-58 42Z',shade)
  draw(c,'M-50 -1 Q-42 -30 -17 -34 Q-38 -24 -44 -6 L-43 -1 L-49 5Z',rim)
  draw(c,'M-24 -22 Q-19 -27 -12 -27 Q-18 -22 -24 -22 M-11 -25 Q-8 -28 -5 -26 Q-8 -25 -11 -25','#676078')
  c.restore()
  face(c,p,turn)
  for (const s of sides) {
    c.save()
    c.translate(s*39+turn*4, 10)
    c.scale(s,1)
    draw(c,'M0 -1 L21 -4 M2 4 L22 7',null,ink,1.9)
    c.restore()
  }
  c.restore()
}

export function paint(c,p) {
  c.clearRect(-40,-20,215,230)
  c.lineCap = c.lineJoin = 'round'
  oval(c,77,194,60,6,'#07061599')
  tail(c,p.tail)
  body(c,p)
  collar(c,p)
  head(c,p)
  sparkle(c,130,38,7*p.sparkle,'#ffe28e')
  sparkle(c,140,23,4*p.sparkle,'#fff8de')
}
