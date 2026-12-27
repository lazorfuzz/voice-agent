import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import test from 'node:test'

const script = readFileSync(new URL('../public/landscape/city.js', import.meta.url), 'utf8')

function tab(blocked = false) {
  let saved
  const sessionStorage = {
    getItem() {
      if (blocked) throw new Error('Blocked')
      return saved
    },
    setItem(_, value) {
      if (blocked) throw new Error('Blocked')
      saved = value
    },
  }
  return function load() {
    const urls = {}
    let submit
    const root = { dataset: {}, style: { setProperty(name, url) { urls[name] = url } } }
    const document = {
      documentElement: root,
      addEventListener(type, fn) { if (type === 'submit') submit = fn },
    }
    runInNewContext(script, { document, sessionStorage })
    const id = root.dataset.city.toLowerCase().replaceAll(' ', '')
    const slug = ({ sanfrancisco: 'sf', newyorkcity: 'nyc' })[id] || id
    for (const time of ['night', 'gold', 'day']) {
      const path = '/landscape/cities/' + slug + '-' + time + '.webp'
      assert.equal(urls['--city-' + time], 'url(' + path + ')')
      assert.ok(existsSync(new URL('../public' + path, import.meta.url)))
    }
    return { slug, login: () => submit({ target: { matches: () => true } }) }
  }
}

test('each round visits every city and avoids back-to-back repeats', () => {
  const load = tab()
  const all = [
    'sf', 'tokyo', 'osaka', 'hongkong', 'paris', 'amsterdam', 'sydney', 'taipei', 'nyc', 'london', 'melbourne',
  ].sort()
  let last
  for (let round = 0; round < 3; round++) {
    const cities = Array.from({ length: all.length }, () => load().slug)
    assert.notEqual(last, cities[0])
    last = cities.at(-1)
    assert.deepEqual(cities.sort(), all)
  }
})

test('sign-in carries the view once and does not consume another draw', () => {
  const load = tab()
  const page = load()
  page.login()
  assert.equal(load().slug, page.slug)
  assert.notEqual(load().slug, page.slug)
})

test('private browsing still gets a city when storage fails', () => {
  assert.ok(tab(true)().slug)
})

test('pinning persists across visits and shuffle resumes in another city', () => {
  const memory = new Map()
  const storage = {
    getItem: key => memory.get(key), setItem: (key, value) => memory.set(key, value),
    removeItem: key => memory.delete(key),
  }
  function load() {
    const root = { dataset: {}, style: { setProperty() {} } }
    const sandbox = { sessionStorage: storage, localStorage: storage,
      document: { documentElement: root, addEventListener() {} } }
    runInNewContext(script, sandbox)
    return sandbox.kronikSkyline
  }
  const view = load()
  view.select('tokyo')
  const next = load()
  assert.equal(next.pinned, true)
  assert.equal(next.current, 'tokyo')
  next.select('unknown')
  assert.equal(next.current, 'tokyo')
  next.select('')
  assert.equal(next.pinned, false)
  assert.notEqual(next.current, 'tokyo')
  assert.equal(load().pinned, false)
})
