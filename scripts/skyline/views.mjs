// [eye lat, lon, m above sea level, target lat, lon, lens px, horizon y, far clip m]
export const views = {
  sf: [37.818, -122.371, 128, 37.7897, -122.39695, 3470, 584, 6900],
  tokyo: [35.6605, 139.7293, 254, 35.65858, 139.74543, 1170, 535, 4200],
  osaka: [34.6877, 135.51985, 56, 34.68733, 135.5259, 2190, 506, 2300],
  hongkong: [22.299, 114.1688, 137, 22.2843, 114.15933, 1550, 653, 5000],
  paris: [48.84214, 2.32183, 212, 48.85826, 2.2945, 2600, 555, 10700],
  amsterdam: [52.37205, 4.88286, 23, 52.37453, 4.88353, 990, 619, 1450],
  sydney: [-33.8565, 151.2236, 62, -33.85678, 151.2153, 1370, 592, 3200],
  taipei: [25.0271, 121.576, 226, 25.03367, 121.56481, 1000, 631, 4200],
  nyc: [40.7203, -74.0336, 160, 40.713, -74.01319, 1360, 674, 4200],
  london: [51.4991, -0.11975, 43, 51.50073, -0.12463, 1120, 578, 1950],
  melbourne: [-37.82035, 144.9754, 80, -37.82197, 144.96453, 934, 625, 3000],
}
export function camera(city) {
  const [lat, lon, alt, a, b, f, y, far] = views[city]
  const rad = Math.PI / 180,
    m = 111319.49,
    n = m * Math.cos(lat * rad)
  const bearing = Math.atan2((b - lon) * n, (a - lat) * m) + Math.atan(235 / f)
  const s = Math.sin(bearing),
    c = Math.cos(bearing)
  function project(lat1, lon1) {
    const e = (lon1 - lon) * n,
      u = (lat1 - lat) * m
    return [e * c - u * s, e * s + u * c]
  }
  function coords(x, z) {
    return [lat + (z * c - x * s) / m, lon + (z * s + x * c) / n]
  }
  // Extend the mountain horizon separately from the detailed city tiles.
  const terrainFar = city === 'taipei' ? 19500 : city === 'sf' ? 12500 : far
  return { f, y, alt, far, terrainFar, project, coords }
}
export const tiles = (lat, lon, z) => [
  (2 ** z * (lon + 180)) / 360,
  (2 ** z * (1 - Math.asinh(Math.tan((lat * Math.PI) / 180)) / Math.PI)) / 2,
]
export const geo = (x, y, z) => [
  (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / 2 ** z))) * 180) / Math.PI,
  (360 * x) / 2 ** z - 180,
]
export function coverage(cam, z) {
  const keys = new Set()
  const range = z === 11 ? cam.terrainFar : cam.far
  for (let d = 0; d < range + 150; d += 75) {
    const w = (820 * d) / cam.f + 120
    for (let x = -w; x < w; x += 75)
      keys.add(
        tiles(...cam.coords(x, d), z)
          .map(Math.floor)
          .join('/'),
      )
  }
  return Array.from(keys, (k) => k.split('/').map(Number))
}
