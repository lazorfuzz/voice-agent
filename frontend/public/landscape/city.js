// Both sign-in and the app load this before painting the window. Keep the
// choice independent of React renders, the microphone and clock updates.
;(() => {
  const cities = {
    sf: 'San Francisco', tokyo: 'Tokyo', osaka: 'Osaka', hongkong: 'Hong Kong',
    paris: 'Paris', amsterdam: 'Amsterdam', sydney: 'Sydney', taipei: 'Taipei',
    nyc: 'New York City', london: 'London', melbourne: 'Melbourne',
  }
  const ids = Object.keys(cities)
  const key = 'kronik.skyline'
  let history = []
  let carry, last
  try {
    const saved = JSON.parse(sessionStorage.getItem(key))
    if (Array.isArray(saved?.seen)) history = ids.filter(id => saved.seen.includes(id))
    if (ids.includes(saved?.carry)) carry = saved.carry
    last = saved?.last
  } catch { /* Storage can be blocked in private browsing. */ }

  // Draw without replacement. The first draw of a new round also avoids
  // the last city of the previous one.
  const remaining = ids.filter(id => !history.includes(id))
  const choices = remaining.length ? remaining : ids.filter(id => id !== last)
  const city = carry || choices[Math.floor(Math.random() * choices.length)]
  if (!carry) history = remaining.length ? [...history, city] : [city]

  function save(next) {
    try { sessionStorage.setItem(key, JSON.stringify({ seen: history, last: city, carry: next })) } catch {}
  }
  save()
  document.addEventListener('submit', event => {
    if (event.target.matches('form[action="/auth/login"]')) save(city)
  })

  const root = document.documentElement
  root.dataset.city = cities[city]
  for (const time of ['night', 'gold', 'day']) {
    root.style.setProperty('--city-' + time, 'url(/landscape/cities/' + city + '-' + time + '.webp)')
  }
})()
