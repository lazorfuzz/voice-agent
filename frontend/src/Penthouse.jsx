import { useEffect, useRef, useState } from 'react'
import { skyAt } from '../public/landscape/sky.js'

export function useSky() {
  const [sky, setSky] = useState(() => skyAt(new Date()))
  useEffect(() => {
    const refresh = () => setSky(skyAt(new Date()))
    const timer = setInterval(refresh, 60_000)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [])
  return sky
}

export function Penthouse({ sky, listening, analysers }) {
  const cat = useRef(null)
  useEffect(() => { cat.current.analysers = analysers }, [analysers])
  return (
    <div className="scenery" aria-hidden="true">
      <div className="view" style={{ '--gold': sky.gold, '--day': sky.day }}>
        <kronik-cat class="cat" ref={cat} listening={listening ? "" : undefined} />
      </div>
    </div>
  )
}
