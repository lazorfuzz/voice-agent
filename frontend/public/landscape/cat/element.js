import { createMotion } from './motion.js'
import { paint } from './paint.js'

// Shared by the React console and the standalone login screen. The canvas
// includes space beyond the original silhouette for whiskers and tail curls.
class KronikCat extends HTMLElement {
  static observedAttributes = ['listening']
  motion = createMotion()
  reduced = matchMedia('(prefers-reduced-motion: reduce)')
  samples = new Uint8Array(1024)
  frame = 0
  next = 0

  connectedCallback() {
    const canvas = document.createElement('canvas')
    this.replaceChildren(canvas)
    this.ctx = canvas.getContext('2d')
    this.resize = new ResizeObserver(() => {
      const scale = Math.min(4, Math.max(2, this.clientHeight * devicePixelRatio / 200))
      canvas.width = Math.round(215 * scale)
      canvas.height = Math.round(230 * scale)
      this.ctx.setTransform(scale,0,0,scale,40*scale,20*scale)
      this.restart()
    })
    this.resize.observe(this)
    this.reduced.addEventListener('change', this.restart)
    document.addEventListener('visibilitychange', this.restart)
  }

  disconnectedCallback() {
    cancelAnimationFrame(this.frame)
    this.resize.disconnect()
    this.reduced.removeEventListener('change', this.restart)
    document.removeEventListener('visibilitychange', this.restart)
  }

  attributeChangedCallback() {
    if (this.isConnected && this.ctx && this.reduced.matches) this.restart()
  }

  restart = () => {
    cancelAnimationFrame(this.frame)
    this.next = 0
    if (!document.hidden) this.frame = requestAnimationFrame(this.draw)
  }

  draw = now => {
    const reduced = this.reduced.matches
    if (!reduced) this.frame = requestAnimationFrame(this.draw)
    if (now < this.next) return
    const dt = this.next ? Math.min(.08, (now - this.last) / 1000) : 0
    // Carry the fractional delay across frames on variable refresh displays.
    this.next = Math.max(now, this.next + 1000 / 30)
    this.last = now
    const listening = this.hasAttribute('listening')
    const node = listening && !reduced && this.analysers?.current.you
    let level = 0
    if (node) {
      node.getByteTimeDomainData(this.samples)
      let sum = 0
      for (const n of this.samples) sum += (n - 128) ** 2
      level = Math.min(1, Math.sqrt(sum / this.samples.length) / 13)
    }
    paint(this.ctx, this.motion(dt, listening, level, reduced))
  }
}

customElements.define('kronik-cat', KronikCat)
