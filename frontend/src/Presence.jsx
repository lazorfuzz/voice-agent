import { useEffect, useRef } from 'react'

// The same sun becomes a compact meter during a call. Read the audio nodes
// directly to keep the transcript out of the animation loop.
const heights = [7, 19, 32, 20, 44, 26, 14, 23, 7]
export default function Presence({ analysersRef, connected, muted }) {
  const wave = useRef(null)
  useEffect(() => {
    if (!connected || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const bars = [...wave.current.children]
    const buf = new Uint8Array(1024)
    function volume(node) {
      if (!node) return 0
      node.getByteTimeDomainData(buf)
      let sum = 0
      for (const x of buf) sum += ((x - 128) / 128) ** 2
      return Math.sqrt(sum / buf.length)
    }
    let frame, level = 0
    function draw(t) {
      const { you, agent } = analysersRef.current
      const peak = Math.max(volume(agent), muted ? 0 : volume(you))
      level += (Math.min(1, 6 * peak) - level) * .22
      bars.forEach((bar, i) => {
        const h = 6 + (heights[i] - 6) * .34 + level * (18 + 12 * Math.sin(i * 2 + t / 110))
        bar.setAttribute('y1', -h / 2)
        bar.setAttribute('y2', h / 2)
      })
      frame = requestAnimationFrame(draw)
    }
    frame = requestAnimationFrame(draw)
    return () => cancelAnimationFrame(frame)
  }, [analysersRef, connected, muted])

  return <span className="sun" aria-hidden="true">
    <svg ref={wave} key={String(connected)} viewBox="0 -28 64 56" stroke="currentColor" strokeWidth="4.4" strokeLinecap="round">
      {heights.map((h, i) => <line key={i} x1={4+i*7} x2={4+i*7} y1={-h/2} y2={h/2} />)}
    </svg>
  </span>
}
