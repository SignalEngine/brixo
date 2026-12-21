import { useEffect, useState } from 'preact/hooks'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// A token's current value (canvas and confetti cannot read var()). Pass an element to read inside its own body scope.
export const cssVar = (name: string, el: Element = document.documentElement) => getComputedStyle(el).getPropertyValue(name).trim()
// 'var(--x)' -> its value; anything else is returned as is.
export const cssColor = (c: string, el?: Element) => { const m = /^var\((--[\w-]+)\)$/.exec(c); return m ? cssVar(m[1], el) : c }
// '#rrggbb' -> [r, g, b] for canvas gradients that need alpha
export const rgbOf = (hex: string): [number, number, number] => { const n = parseInt(hex.replace('#', ''), 16); return [n >> 16 & 255, n >> 8 & 255, n & 255] }

// Current time in ms. rAF while `active` (smooth wedge); once a second under reduced motion.
export function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    if (!active) return
    setNow(Date.now())
    if (reducedMotion()) {
      const id = setInterval(() => setNow(Date.now()), 1000)
      return () => clearInterval(id)
    }
    let raf = requestAnimationFrame(function frame() { setNow(Date.now()); raf = requestAnimationFrame(frame) })
    return () => cancelAnimationFrame(raf)
  }, [active])
  return now
}
