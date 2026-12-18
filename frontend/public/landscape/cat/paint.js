// The window light picks out the silhouette. Keep the face quiet so the
// change of gaze is the cue that the microphone is open.
const ink = '#090a10'
const coat = '#171821'
const shade = '#101118'
const rim = '#c48452'
const sides = [-1, 1]
const { sin, cos, PI } = Math

function draw(c, path, fill, stroke = null, width = 1.5) {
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

function oval(c, x, y, rx, ry, fill) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, rx, ry, 0, 0, PI * 2)
  c.fill()
}

function tail(c, points) {
  const path = new Path2D()
  for (const pt of points) path.lineTo(pt.x, pt.y)
  const width = 2 * points[0].r
  draw(c, path, null, ink, width + 2)
  draw(c, path, null, shade, width)
  c.save()
  c.translate(0, -2)
  draw(c, path, null, coat, width - 5)
  c.restore()
}

function body(c, p) {
  // The seated haunch and front paws stay grounded through each breath.
  c.save()
  c.translate(0, 194)
  c.scale(1 + .006*p.breath, 1 + .009*p.breath)
  c.translate(0, -194)
  draw(c, 'M50 54 C53 79 30 91 43 126 Q51 145 48 178 Q32 184 40 192 Q46 196 118 195 C150 195 146 139 132 112 C118 85 90 79 83 52Z', coat, ink)
  draw(c, 'M44 93 Q51 79 51 65 L85 58 Q89 71 103 82 C83 79 71 92 65 116 Q60 95 44 93', shade)
  draw(c, 'M56 137 Q60 164 57 184 L46 190 L127 191 C143 185 146 138 115 133 C90 128 79 157 80 177 L69 179 L68 139 Q60 160 56 137', shade)
  draw(c, 'M80 179 Q75 144 108 135 M71 175 L70 143', null, ink)
  draw(c, 'M49 78 C45 93 31 104 47 134 Q37 114 49 78', '#80563f')
  draw(c, 'M102 85 Q130 99 137 134 Q128 106 102 85', '#584238')
  c.restore()
}

function ear(c, side, turn, swivel) {
  c.save()
  c.translate(side * (22 - 6*turn*turn) - 4*turn, -14)
  c.rotate(side * (swivel - .22) + .1*turn)
  c.scale(side, 1)
  draw(c, 'M-17 -4 Q-11 -14 10 -31 Q13 -33 14 -29 Q18 -9 9 14Z', coat, ink)
  draw(c, 'M-9 -6 Q-1 -16 10 -23 Q13 -9 9 2Z', '#48323a')
  draw(c, 'M-12 -10 Q-5 -19 10 -31', null, rim, 1)
  c.restore()
}

function eye(c, side, width, p) {
  c.save()
  c.scale(width, 1)
  c.rotate(-side * .11)
  const open = p.lids
  const top = 1 - 9*open
  const bottom = 1 + 7*open
  const lid = new Path2D()
  lid.moveTo(-8,0)
  lid.bezierCurveTo(-6,top,6,top,8,0)
  const shape = new Path2D(lid)
  shape.bezierCurveTo(6,bottom,-6,bottom,-8,0)
  c.save()
  c.clip(shape)
  draw(c,shape,'#5bb68c')
  oval(c,0,5,8,5,'#a7de96')
  const gaze = p.focus + 2.2*sin(p.yaw) - .35*side
  oval(c,gaze,-.7,3.5,6.1,ink)
  oval(c,gaze-1.5,-2.1,1,1,'#efffe7')
  c.restore()
  draw(c,lid,null,ink,1.6)
  c.restore()
}

function head(c,p) {
  const turn = sin(p.yaw)
  c.save()
  c.translate(p.x,p.y)
  c.rotate(p.roll)
  for (const side of sides) ear(c,side,turn,p.ear(side))
  draw(c,'M-36 4 C-36 -17 -21 -25 0 -25 C21 -25 36 -17 36 4 Q37 26 0 29 Q-37 26 -36 4',coat)
  draw(c,'M-36 -1 Q-33 -16 -21 -20 Q-33 -13 -34 5Z',rim)
  draw(c,'M-35 11 Q-26 24 1 23 Q25 23 35 10 Q31 27 0 29 Q-28 27 -35 11',shade)

  // Turn the features around the face, foreshortening the far eye.
  const squeeze = cos(turn*.7)
  const center = turn*15
  const y = 2 - 17*p.pitch
  for (const side of sides) {
    c.save()
    c.translate(center + side*15*squeeze, y)
    eye(c,side,squeeze - side*turn*.18,p)
    c.restore()
    c.save()
    c.translate(side*22 + turn*9, y+9)
    c.scale(side,1)
    draw(c,'M0 0 Q12 -2 25 -1 M1 3 Q15 4 24 8',null,'#0b0a10',1.05)
    c.restore()
  }
  c.translate(center + 4*turn, y+8)
  c.scale(squeeze,1)
  draw(c,'M-3 -1 Q0 -2 3 -1 Q0 4 -3 -1','#896661')
  c.restore()
}

export function paint(c,p) {
  c.clearRect(-40,-20,215,230)
  c.lineCap = c.lineJoin = 'round'
  oval(c,78,194,69,6,'#070615a0')
  body(c,p)
  head(c,p)
  tail(c,p.tail)
}
