import { views, camera, coverage } from './views.mjs'
import fs from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
const curl = async (url) =>
  (
    await promisify(execFile)('curl', ['-fsSL', '--compressed', '--retry', '3', url], {
      encoding: 'buffer',
      maxBuffer: 16e6,
    })
  ).stdout
fs.mkdirSync('cache', { recursive: true })
if (!fs.existsSync('cache/planet.json'))
  fs.writeFileSync('cache/planet.json', await curl('https://tiles.openfreemap.org/planet'))
const template = JSON.parse(fs.readFileSync('cache/planet.json')).tiles[0]
const work = new Map()
for (const city of Object.keys(views)) {
  for (const z of [14, 11])
    for (const [x, y] of coverage(camera(city), z)) {
      const key = 'cache/' + [z, x, y].join('-')
      if (!fs.existsSync(key))
        work.set(
          key,
          z === 14
            ? template.replace('{z}/{x}/{y}', [z, x, y].join('/'))
            : 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/' + [z, x, y].join('/') + '.png',
        )
    }
}
console.log(work.size, 'tiles')
const files = work.entries()
async function worker() {
  for (const [key, url] of files) fs.writeFileSync(key, await curl(url))
}
await Promise.all(Array.from({ length: 4 }, worker))
