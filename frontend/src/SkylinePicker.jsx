import { useState } from 'react'
import { ChevronDown, Shuffle } from 'lucide-react'
import { skyAt } from '../public/landscape/sky.js'
import './skyline.css'

export default function SkylinePicker() {
  const view = globalThis.kronikSkyline
  const [city, setCity] = useState(view?.current)
  const [pinned, setPinned] = useState(view?.pinned)
  if (!view) return null
  const { day, gold } = skyAt(new Date())
  const select = id => {
    view.select(id)
    setCity(view.current)
    setPinned(view.pinned)
  }
  return (
    <div className="cityPicker" style={{'--day': day, '--gold': gold}}>
      <div className="cityScene" aria-hidden="true" />
      <div className="citySelect">
        <span>{pinned ? 'Skyline · Pinned' : 'Skyline · Shuffle'}</span>
        <strong aria-live="polite">{view.cities[city]} <ChevronDown /></strong>
        <select value={pinned ? city : ''} aria-label="Skyline" onChange={e => select(e.target.value)}>
          <option value="">Shuffle on each visit</option>
          {Object.entries(view.cities).map(([id, city]) => <option key={id} value={id}>{city}</option>)}
        </select>
      </div>
      <button type="button" aria-label="Shuffle skyline" title="Shuffle skyline" onClick={() => select('')}>
        <Shuffle />
      </button>
    </div>
  )
}
