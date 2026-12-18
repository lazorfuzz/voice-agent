import fs from 'node:fs'
import { VectorTile } from '@mapbox/vector-tile'
import { PbfReader } from 'pbf'
import { PNG } from 'pngjs'
import { coverage, tiles, geo } from './views.mjs'

export function mapData(cam) {
  const terrain = new Map()
  for (const [x, y] of coverage(cam, 11))
    terrain.set(x + ',' + y, PNG.sync.read(fs.readFileSync('cache/11-' + x + '-' + y)).data)
  function ground(lat, lon) {
    const [a, b] = tiles(lat, lon, 11)
    const data = terrain.get(Math.floor(a) + ',' + Math.floor(b))
    if (!data) return 0
    const i = ((Math.floor(b * 256) % 256) * 256 + (Math.floor(a * 256) % 256)) * 4
    return Math.max(0, data[i] * 256 + data[i + 1] - 32768)
  }
  function* features(layer) {
    for (const [x, y] of coverage(cam, 14)) {
      const l = new VectorTile(new PbfReader(fs.readFileSync('cache/14-' + x + '-' + y))).layers[layer]
      if (!l) continue
      for (let i = 0; i < l.length; i++) {
        const feature = l.feature(i),
          { properties: p, extent: k } = feature
        for (const ring of feature.loadGeometry()) {
          if (layer === 'building' && p.hide_3d) continue
          const a = ring.reduce((sum, v) => v.x + sum, 0) / ring.length
          const b = ring.reduce((sum, v) => v.y + sum, 0) / ring.length
          if (layer !== 'water' && (a < 0 || b < 0 || a >= k || b >= k)) continue
          const ll = geo(x + a / k, y + b / k, 14)
          const [u, d] = cam.project(...ll)
          if (layer !== 'water' && (d < 1 || d > cam.far || Math.abs(u) > (d * 800) / cam.f + 120)) continue
          const points = ring.map((v) => cam.project(...geo(x + v.x / k, y + v.y / k, 14)))
          yield { ll, u, d, p, points, g: ground(...ll) }
        }
      }
    }
  }
  return { features, ground }
}
