// Orthographic portrait. Pose the neck and tail in the plane of the sill,
// then rotate facial landmarks, pinnae and whisker roots around the skull.
const { sin, cos, PI, abs, max, min } = Math
const clamp = v => min(1, max(0, v))
const sides = [-1, 1]

function gradient(g, ...stops) {
  stops.forEach((color, i) => g.addColorStop(i / (stops.length - 1), color))
  return g
}

function oval(c, x, y, w, h, fill) {
  c.fillStyle = fill
  c.beginPath()
  c.ellipse(x, y, w, h, 0, 0, 2 * PI)
  c.fill()
}

function line(c, color, width) {
  c.strokeStyle = color
  c.lineWidth = width
  c.stroke()
}

// Stable guard hairs along a moving Bezier contour. Keep each hair attached
// to its own follicle instead of generating noisy new edges every frame.
const hairs = Array.from({ length: 257 }, (_, i) => abs(sin(i * 323.7) * 12345.67) % 1)
function fur(c, curve, dx, dy, color, count = 165) {
  const [a,b,d,e,f,g,h,j] = curve
  c.beginPath()
  for (let i = 0; i < count; i++) {
    const t = i / count, u = 1 - t
    const x = a*u*u*u + 3*d*u*u*t + 3*f*u*t*t + h*t*t*t
    const y = b*u*u*u + 3*e*u*u*t + 3*g*u*t*t + j*t*t*t
    const length = .1 + .88 * hairs[i % 257] ** 3
    const spread = .42 * (hairs[(i * 7) % 257] - .5)
    c.moveTo(x, y)
    c.lineTo(x + dx * length - dy * spread, y + dy * length + dx * spread)
  }
  line(c, color, .32)
}

function torso(c, p) {
  const lift = p.breath * .95
  const neck = p.x + 8, chest = 45 - lift + p.lean * 2
  const mantle = [neck + 14, 43, 92, 57, 96, 67 - lift, 105, 70 - lift]
  const back = [105, 70 - lift, 143, 74 - lift, 148, 132, 144, 166]
  const breast = [chest + 9, 47, chest + 3, 69, chest - 12, 86, 54, 123]
  c.beginPath()
  c.moveTo(...mantle.slice(0, 2))
  c.bezierCurveTo(...mantle.slice(2))
  c.bezierCurveTo(...back.slice(2))
  c.bezierCurveTo(142, 190, 138, 196, 122, 197)
  c.lineTo(52, 196)
  c.bezierCurveTo(43, 195, 44, 187, 53, 184)
  c.bezierCurveTo(57, 179, 57, 143, 54, 123)
  c.bezierCurveTo(breast[4],breast[5],breast[2],breast[3],breast[0],breast[1])
  c.closePath()
  c.fillStyle = gradient(c.createLinearGradient(40, 106, 143, 98),
    '#46200b','#120f0e','#0b0909','#060609','#09080a','#120e0d')
  c.fill()
  c.save()
  c.clip()
  // Haunch, shoulder and the near foreleg recede into the lamp shadow.
  oval(c, 106, 154, 42, 47, gradient(c.createRadialGradient(106,154,8,106,154,42),
    '#050406','#09080a','#0f0d0c','#0a080800'))
  oval(c, 66, 118, 17, 74, gradient(c.createLinearGradient(53,132,79,132),
    '#120c09','#180f0b','#0e0b0b','#060506'))
  oval(c, 70, 83, 33, 43, gradient(c.createRadialGradient(64,71,0,64,71,39),
    '#050407','#090707e0','#110b0800'))
  oval(c, 66, 83, 31, 33, gradient(c.createRadialGradient(65,86,2,66,83,30),
    '#38303b8a','#251e267a','#110b0800'))
  c.restore()
  for (const curve of [mantle, back, breast]) {
    c.beginPath()
    c.moveTo(curve[0], curve[1])
    c.bezierCurveTo(...curve.slice(2))
    line(c, curve === breast ? '#ce6b20' : '#aa591c', .85)
  }
  fur(c, breast, -4, 7.2, '#d36313c2',380)
  fur(c, breast, -2.7, 6.4, '#ffb345b8',200)
  fur(c, breast, 1.9, 8, '#180e09b0')
  fur(c, mantle, 4.6, -2.1, '#d67e2d75', 65)
  fur(c, back, 5.2, 2.8, '#e07b1ba0',360)
  fur(c, back, 3.2, 1.4, '#ffad4b90',210)
  fur(c, back, .7, 6, '#582e1166')
  fur(c, [66,149,66,118,90,97,114,105], -2,6, '#bd732013')
  fur(c, [56,133,58,143,57,178,55,184], 0,6, '#ea983531')
  fur(c, [54,123,57,143,57,179,53,184], -1, 4, '#ed802889', 85)
}

function tail(c, points) {
  // Offset each segment along its normal for a constant-width, rounded tip.
  function edge(point, side) {
    const {x,y,r,angle} = point
    return [x + side * r * sin(angle), y - side * r * cos(angle)]
  }
  const end = points.at(-1)
  c.beginPath()
  for (const pt of points) c.lineTo(...edge(pt, 1))
  c.arc(end.x, end.y, end.r, end.angle - PI/2, end.angle - 3*PI/2, true)
  for (let i = points.length - 1; i >= 0; i--) c.lineTo(...edge(points[i], -1))
  c.arc(points[0].x,points[0].y,points[0].r,points[0].angle + PI/2,points[0].angle - PI/2,true)
  c.fillStyle = '#070607'
  c.fill()
  c.save()
  c.clip()
  for (let i = 0; i < points.length; i++) {
    const {x,y,angle,r} = points[i]
    c.save()
    c.translate(x,y)
    c.globalAlpha = clamp((i-1)/15)
    c.rotate(angle)
    c.fillStyle = gradient(c.createLinearGradient(0,-r,0,r),
      '#693414','#190f0a','#100d0c','#070608','#050405')
    c.fillRect(-r - .1,-r,r + 5,r * 2)
    c.restore()
  }
  const [tipX,tipY] = edge(end,1)
  oval(c,end.x,end.y,end.r + .5,end.r + .5,
    gradient(c.createRadialGradient(tipX,tipY,0,tipX,tipY,15),
      '#9b541a','#2a190c','#120d09','#070608'))
  c.restore()
  c.beginPath()
  for (const pt of points) c.lineTo(...edge(pt, 1))
  c.arc(end.x,end.y,end.r,end.angle - PI/2,end.angle - PI,true)
  line(c,gradient(c.createLinearGradient(14,0,109,0),'#ffb34d','#cb6a22','#39200c00'),.9)
  c.save()
  for (let i = 1; i < points.length; i++) {
    c.globalAlpha = clamp((i-5)/14)
    const [x,y] = edge(points[i],1)
    const [a,b] = edge(points[i-1],1)
    const angle = points[i].angle
    const dx = -4 * cos(angle), dy = -4 * sin(angle)
    fur(c,[x,y,x,y,a,b,a,b],dx-dy*.64,dy+dx*.64,'#f39332ba',15)
    fur(c,[x,y,x,y,a,b,a,b],dx+dy*.6,dy-dx*.6,'#f395343d',11)
  }
  c.translate(end.x,end.y)
  c.rotate(end.angle)
  fur(c,[0,-end.r,-4,-end.r,-end.r,-4,-end.r,0],-3,-1.8,'#e68932a0',56)
  c.restore()
}

function eye(c, x, y, side, width, p) {
  if (width <= 0) return
  c.save()
  c.translate(x, y)
  c.rotate(-side * .075 * width)
  c.scale(width, 1)
  const open = p.lids
  // The lower lid rides up slightly during a slow blink.
  const lid = 1.2 * (1 - open)
  c.beginPath()
  c.moveTo(-8.6, 0)
  c.bezierCurveTo(-8.5, lid - 11 * open, 8, lid - 11.5 * open, 8.6, 0)
  c.bezierCurveTo(8, lid + 10.3 * open, -8, lid + 10.3 * open, -8.6, 0)
  line(c, '#030308', 2.1)
  c.clip()
  const iris = gradient(c.createLinearGradient(0,-8,0,8),
    '#05151c','#0b594b','#20af7e','#7af7a0','#d0ff9d')
  oval(c,0,0,9,9,iris)
  for (let i = 0; i < 46; i++) {
    const a = i * PI / 23
    c.beginPath()
    c.moveTo(5.3*cos(a),5.3*sin(a))
    c.lineTo(8*cos(a),8*sin(a))
    line(c, hairs[i] > .5 ? '#063f3580' : '#d8ffb255', .28)
  }
  // A broad pupil, a cool window reflection and a tiny bounce of warm light.
  oval(c,p.focus - side * .54,-.55,5.95,6.65,'#020209')
  oval(c,0,-4.6,8,5.5,gradient(c.createLinearGradient(0,-8,0,.8),
    '#081323','#6086a457','#41445300'))
  oval(c,-2.6,-3.35,1.87,1.75,'#fffef4')
  oval(c,.1,-4.2,.65,.61,'#edfaff')
  oval(c,3.75,3.1,.88,.82,'#cafbff')
  c.restore()
}

function ear(c, side, yaw, swivel) {
  // Keep the two ear bases set apart even in profile. The closer ear
  // swivels toward the sound while the far one shows its dark outer coat.
  const facing = cos(yaw + side * (.32 + swivel))
  const x = side * (22 * cos(yaw) + 8.5 * sin(yaw) ** 2) - 3 * sin(yaw)
  c.save()
  c.translate(x, -15 + 2 * side * sin(yaw))
  c.rotate(side * (swivel + .06) - .06 * sin(yaw))
  c.scale(side * (.72 + .28 * abs(facing)), 1)
  c.beginPath()
  c.moveTo(-17,-4)
  c.bezierCurveTo(-12,-14, 1,-28, 7,-27)
  c.bezierCurveTo(12,-26, 14,-4, 10,8)
  c.closePath()
  c.fillStyle = gradient(c.createLinearGradient(0,-27,0,2),
    '#843f20','#2b1c19','#16131a','#100c0c')
  c.fill()
  line(c,'#e99548',.85)
  fur(c,[7,-27,12,-26,14,-4,10,8],2,-2,'#f5b6688a',68)
  if (facing > 0) {
    c.scale(facing, 1)
    c.beginPath()
    c.moveTo(-11,-6)
    c.bezierCurveTo(-6,-15,3,-22,6,-22)
    c.quadraticCurveTo(10,-15,7,3)
    c.fillStyle = gradient(c.createLinearGradient(0,-23,0,0),
      '#efa06b','#ad5749','#572b2e','#1a1016')
    c.fill()
    fur(c,[7,2,8,-9,8,-14,6,-20],-5,3,'#ffcf9c70',63)
    fur(c,[7,0,8,-5,8,-10,7,-12],-8,-3,'#e4b68a4a',42)
  }
  c.restore()
}

function cheeks(c, front) {
  // A soft forehead flows into wider cheek tufts and a small chin.
  const w = 31 + 6 * front
  const curves = [
    [0,-29, w*.71,-29, w-2,-18, w-1,-2],
    [w-1,-2, w,3, w+1,7, w+1,9],
    [w+1,9, w,22, w*.56,28, 0,29],
  ]
  c.save()
  c.beginPath()
  for (const side of sides) {
    c.moveTo(0,-29)
    for (const [,,a,b,d,e,x,y] of curves) c.bezierCurveTo(side*a,b,side*d,e,side*x,y)
  }
  // Fill each half together to avoid a visible edge through the midline.
  c.fillStyle = gradient(c.createRadialGradient(1,8,5,0,3,w+3),
    '#09080d','#0e0d13','#17151a','#281e1c','#92451b')
  c.fill()
  c.clip()
  oval(c,0,-13,29,28,gradient(c.createRadialGradient(-6,-21,1,0,-13,27),
    '#51465255','#39323c33','#29263200'))
  for (const s of sides) {
    oval(c,s*23,11,17,13,gradient(c.createRadialGradient(s*24,11,0,s*24,11,14),
      '#75403069','#43292742','#36222900'))
  }
  c.restore()
  // A few wisps follow the crown as the head tilts.
  c.beginPath()
  c.moveTo(-9,-27)
  c.quadraticCurveTo(-8,-32,-3,-33)
  c.quadraticCurveTo(-5,-31,-4,-29)
  c.quadraticCurveTo(0,-34,6,-32)
  c.quadraticCurveTo(3,-31,3,-27)
  c.fillStyle = gradient(c.createLinearGradient(0,-33,0,-27),'#e4954d','#463027','#271d1a00')
  c.fill()
  for (const s of sides) {
    const [brow, cheek, jaw] = curves.map(arc => arc.map((n,i) => i%2 ? n : s*n))
    fur(c,brow,s*2.7,-2,'#fcad5166',160)
    fur(c,cheek,s*4.8,1,'#e7984899',61)
    fur(c,jaw,s*4.4,2.3,'#d67b395a',165)
    fur(c,[s*(w-7),7,s*(w-4),14,s*(w-9),21,s*12,24],s*6,1,'#ffc88413',95)
  }
}

function muzzle(c, sy, cy, pitch) {
  const x = 32 * sy
  const y = 10 - 32 * cy * sin(pitch)
  c.save()
  // Round the bridge into the chin in profile. Keep the pads inside
  // this contour, including when the nose crosses the edge of the cheek.
  if (cy < .65) {
    c.save()
    c.globalAlpha = clamp((.65 - cy) * 4)
    c.beginPath()
    c.moveTo(0,27)
    c.bezierCurveTo(21*sy,27, 36*sy,23, x,y)
    c.quadraticCurveTo(29*sy,y-8, 24*sy,-9)
    c.lineTo(0,0)
    c.fillStyle = gradient(c.createRadialGradient(x,y+2,2,x,y+2,10),
      '#1c171c','#18151ac0','#14121a00')
    c.fill()
    c.restore()
  }
  c.translate(x, y)
  c.scale(.55 + .45 * cy, 1)
  // Muzzle pads wrap back around the face as the nose rotates away.
  for (const s of sides) {
    const u = s*5.2*cy - 8*sy
    const v = 3.2 + s*sy*1.4
    oval(c,u,v,7.8,6.2,gradient(c.createRadialGradient(u,v-.5,0,u,v,7.8),
      '#513937','#34252a','#1b1419','#18151b00'))
  }
  c.beginPath()
  c.moveTo(0,1)
  c.lineTo(-2*sy,3.5)
  for (const s of sides) {
    const span = s*6.1*cy - 5*sy
    if (s*span <= 0) continue
    c.moveTo(-2*sy,3.5)
    c.quadraticCurveTo(span*.56 - sy,7,span,3.2)
  }
  line(c,'#09070a',1.18)
  c.beginPath()
  c.moveTo(-3.55,-.9)
  c.bezierCurveTo(-3.6,-2.9,3.6,-2.9,3.55,-.9)
  c.bezierCurveTo(3.4,.25,1,2.45,0,2.45)
  c.bezierCurveTo(-1,2.45,-3.4,.25,-3.55,-.9)
  c.fillStyle = gradient(c.createLinearGradient(0,-2,0,2.45),'#ffd0ab','#ed9180','#ab5659')
  c.fill()
  oval(c,-1.1,-1,.95,.45,'#ffdfce')
  c.restore()
}

function head(c, p) {
  const {yaw,pitch} = p
  const sy = sin(yaw), cy = cos(yaw)
  function project(x,y,z) {
    const depth = z * cy - x * sy
    return [x * cy + z * sy, y * cos(pitch) - depth * sin(pitch)]
  }
  c.save()
  c.translate(p.x,p.y)
  c.rotate(p.roll)
  const near = sy < 0 ? 1 : -1
  ear(c,-near,yaw,p.ear(-near))
  ear(c,near,yaw,p.ear(near))
  cheeks(c,cy)
  for (const s of sides) {
    const far = clamp(s*sy*2)
    const [x,y] = project(s*15,1.6,21+7*far)
    const facing = cos(yaw + s*.54)
    // The far eye passes behind the bridge before reaching the outline.
    const width = clamp(facing * 1.22)
    if (width > 0) {
      c.save()
      c.globalAlpha = clamp((facing - .03 - .045*far) / .24)
      oval(c,x,y-1,width*12.5,11,gradient(c.createRadialGradient(x,y,5,x,y,11),
        '#050509','#07060aa0','#0a090900'))
      eye(c,x,y,s,width,p)
      c.restore()
    }
  }
  muzzle(c,sy,cy,pitch)
  for (const s of sides) {
    c.globalAlpha = clamp((cos(yaw + s*.75) + .12) * 2) * .46
    for (let i=0; i<4; i++) {
      const [x,y] = project(s*(10+i*.65),13+i*1.21,26)
      const [tx,ty] = project(s*(48+7*hairs[i]),10+i*5.7,19+3*hairs[i+3])
      c.beginPath()
      c.moveTo(x,y)
      c.quadraticCurveTo((tx+x)/2, y-3+i*.63,tx,ty)
      line(c,i%2 ? '#efaf65' : '#ffdfac',.48)
    }
  }
  c.restore()
}

export function paint(c, p) {
  c.clearRect(-40,-20,215,230)
  c.lineCap = 'round'
  oval(c,79,196,75,7,gradient(c.createRadialGradient(79,196,8,79,196,75),'#000','#000b','#0000'))
  torso(c,p)
  head(c,p)
  tail(c,p.tail)
}
