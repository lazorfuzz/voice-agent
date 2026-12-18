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
  if (width <= .02 || p.lids < .03) return
  c.save()
  c.translate(x,y)
  c.rotate(-side * .18 * width)
  c.scale(width * .94, .94)
  const open = p.lids
  c.beginPath()
  c.moveTo(-6.3, .1)
  c.bezierCurveTo(-4.7, -7.6 * open, 4.8, -7.4 * open, 6.3, -.1)
  c.bezierCurveTo(4.6, 7.2 * open, -4.5, 7.3 * open, -6.3, .1)
  line(c, '#010101', 2.2)
  c.clip()
  oval(c,0,0,7,7,gradient(c.createRadialGradient(-.4,.7,2,0,0,6.5),
    '#086047','#78f1a5','#46c88c','#094733'))
  for (let i = 0; i < 65; i++) {
    const a = i * PI * 2 / 65
    c.beginPath()
    c.moveTo(3.2*cos(a),3.2*sin(a))
    c.lineTo(6*cos(a),6*sin(a))
    line(c, hairs[i] > .5 ? '#06452c77' : '#ccffb657',.23)
  }
  oval(c,p.focus - side * .36,-.42,3.31,4.38,'#060509')
  oval(c,0,-3,6,3,gradient(c.createLinearGradient(0,-5,0,0),'#050307a0','#66759a38','#44333100'))
  oval(c,-1.55,-2.1,1,.87,'#fffff9')
  oval(c,-.18,-2.63,.4,.38,'#dbecff')
  oval(c,3.6,2,.52,.36,'#baffd6')
  c.restore()
}

function ear(c, side, yaw, swivel) {
  const x = side * (17.5 * cos(yaw) + 5 * sin(yaw) ** 2) - 2 * sin(yaw)
  const facing = cos(yaw + side * (.35 + swivel))
  const w = 7 + 5 * abs(facing)
  c.save()
  c.translate(x, -14 + 1.8 * side * sin(yaw))
  c.rotate(side * swivel - .09 * sin(yaw))
  c.beginPath()
  c.moveTo(-w,4)
  c.bezierCurveTo(-w,-4, -3,-23, 0,-23)
  c.bezierCurveTo(3,-23, w,-8, w,6)
  c.closePath()
  c.fillStyle = gradient(c.createLinearGradient(0,-23,0,2),
    '#623215','#21150d','#100c0a','#09080a')
  c.fill()
  line(c,'#da7820',.84)
  fur(c,[-w,4,-w,-4,-3,-23,0,-23],-1.7,-2,'#efa14594',56)
  if (facing > 0) {
    c.save()
    c.scale(facing,1)
    c.beginPath()
    c.moveTo(-9,0)
    c.quadraticCurveTo(-5,-15,0,-20)
    c.quadraticCurveTo(6,-12,8,1)
    c.fillStyle = gradient(c.createLinearGradient(0,-20,0,0),'#a45525','#452016','#180e0c','#0c0a0a')
    c.fill()
    fur(c,[-8,-1,-7,-8,-4,-12,0,-18],4,3,'#f6b96b46',45)
    c.restore()
  }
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

  const radius = 26 + 2 * cy ** 2
  const face = gradient(c.createRadialGradient(4,6,5,1,2,31),
    '#080709','#0c0a0b','#151110','#38200e')
  oval(c,0,0,radius,24,face)
  oval(c,3,7,24,18,gradient(c.createRadialGradient(2,8,8,2,7,23),'#0b0909','#0b0909cc','#0b090900'))
  for (const s of sides) {
    fur(c,[0,-24,s*20,-24,s*radius,-11,s*radius,0],s*2.3,-2.4,'#ffae488c',190)
    fur(c,[s*radius,-2,s*radius,11,s*21,20,s*11,22],s*3.5,3.5,'#e585206b',170)
  }
  // The projecting muzzle extends the silhouette in profile. Features on
  // the far cheek disappear as they pass behind the tangent to the skull.
  const [mx,my] = project(0,10,24)
  const visibility = clamp((cy + .67) * 3.5)
  c.save()
  c.globalAlpha = visibility
  const [nx,ny] = project(0,7,31)
  c.beginPath()
  c.moveTo(0,23)
  c.bezierCurveTo(mx,23,nx,ny+9,nx,ny)
  c.quadraticCurveTo(25*sy,ny-7,21*sy,-12)
  c.lineTo(0,-10)
  c.fillStyle = gradient(c.createLinearGradient(0,0,nx || .01,0),'#100e0d00','#100e0d')
  c.fill()
  oval(c,mx*.78,my + 3,10,8,'#100e0d')
  for (const s of sides) {
    const [x,y] = project(s*11,0,21)
    const facing = cos(yaw + s * .49)
    eye(c,x,y,s,clamp(facing * 1.1),p)
    const [u,v] = project(s*5.5,10,22)
    oval(c,u,v,7,6,gradient(c.createRadialGradient(u-2,v-3,0,u,v,8),
      '#1a1512','#14100f','#100e0d'))
  }
  c.save()
  c.translate(nx,ny)
  c.scale(.35 + .65 * abs(cy),1)
  c.beginPath()
  c.moveTo(-4,-1)
  c.quadraticCurveTo(0,-3,4,-1)
  c.quadraticCurveTo(0,6,-4,-1)
  c.fillStyle = gradient(c.createLinearGradient(0,-2,0,3),'#765046','#271b19','#060505')
  c.fill()
  c.restore()
  for (const s of sides) {
    const visible = clamp((cos(yaw + s * .75) + .3) * 2)
    c.globalAlpha = visible * .46
    for (let i=0; i<7; i++) {
      const [x,y] = project(s*(5+i*.5),9+i*.65,25)
      const [tx,ty] = project(s*(41+6*hairs[i]),1+i*4,46 + 4*hairs[i+3])
      c.beginPath()
      c.moveTo(x,y)
      c.quadraticCurveTo((tx+x)/2, y-6+i*.54,tx,ty)
      line(c,i%2 ? '#efaf65' : '#ffdfac',.32)
    }
  }
  c.restore()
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
