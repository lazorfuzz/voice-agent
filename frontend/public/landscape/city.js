// Set the scene before first paint on both sign-in and home. Shuffle is the
// default. A pinned city is local to this browser, never a household setting.
;(() => {
  const cities = {
    sf: 'San Francisco', tokyo: 'Tokyo', osaka: 'Osaka', hongkong: 'Hong Kong',
    paris: 'Paris', amsterdam: 'Amsterdam', sydney: 'Sydney', taipei: 'Taipei',
    nyc: 'New York City', london: 'London', melbourne: 'Melbourne',
  }
  const ids = Object.keys(cities)
  const key = 'kronik.skyline'
  const pin = key + '.pin'
  let seen = [], carry, city, pinned
  try {
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (Array.isArray(saved?.seen)) seen = ids.filter(id => saved.seen.includes(id))
    if (ids.includes(saved?.carry)) carry = saved.carry
    city = saved?.last
  } catch {}
  try { pinned = localStorage.getItem(pin) } catch {}

  function save(next) {
    try { sessionStorage.setItem(key, JSON.stringify({ seen, last: city, carry: next })) } catch {}
  }

  function show(id) {
    city = id
    const root = document.documentElement
    root.dataset.city = cities[id]
    for (const time of ['night', 'gold', 'day']) {
      root.style.setProperty('--city-' + time, 'url(/landscape/cities/' + id + '-' + time + '.webp)')
    }
    save()
  }

  function shuffle() {
    if (seen.length === ids.length) seen = []
    let choices = ids.filter(id => !seen.includes(id) && id !== city)
    if (!choices.length) choices = ids.filter(id => id !== city)
    const next = choices[Math.floor(Math.random() * choices.length)]
    seen.push(next)
    show(next)
  }

  if (ids.includes(pinned)) show(pinned)
  else if (carry) show(carry)
  else shuffle()
  document.addEventListener('submit', event => {
    if (event.target.matches('form[action="/auth/login"]')) save(city)
  })

  globalThis.kronikSkyline = {
    cities,
    get current() { return city },
    get pinned() { return pinned === city },
    select(id) {
      if (id && !ids.includes(id)) return
      pinned = id
      try {
        if (id) localStorage.setItem(pin, id)
        else localStorage.removeItem(pin)
      } catch {}
      if (id) { seen = [id]; show(id) }
      else shuffle()
    },
  }
})()
