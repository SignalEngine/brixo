import { useEffect, useRef, useState } from 'preact/hooks'

// The design, turned by hand. three.js is loaded only from here, so the first page load does not carry it. It draws on change only, except where `spin` turns it (the desk card).
export interface Controls { turn(dx: number, dy: number): void; zoom(k: number): void; reset(): void; dispose(): void }
export const TURN = Math.PI / 12
export const FAILED_3D = 'The 3D view did not load. This is a picture of it.'
// GLB units are metres with Y up: width x depth x height, in millimetres.
export const sizeText = (s: { x: number; y: number; z: number }) => `${Math.round(s.x * 1000)} × ${Math.round(s.z * 1000)} × ${Math.round(s.y * 1000)} mm`

const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-TURN, 0], ArrowRight: [TURN, 0], ArrowUp: [0, -TURN], ArrowDown: [0, TURN] }

export function Viewer3D(p: { url: string; picture: string; label: string; spin?: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const controls = useRef<Controls | null>(null)
  const [size, setSize] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [told, setTold] = useState(false)
  useEffect(() => {
    let off = false
    setSize(null); setFailed(false); setTold(false)
    if (!canvas.current) return
    const el = canvas.current
    import('./viewerScene').then((m) => m.mount(el, p.url, () => off, p.spin)).then((v) => {
      if (!v) return
      if (off) return v.controls.dispose()
      controls.current = v.controls
      setSize(sizeText(v.size))
    }).catch(() => { if (!off) setFailed(true) })
    return () => { off = true; controls.current?.dispose(); controls.current = null }
  }, [p.url])
  if (failed) return (
    <figure class="eng-art">
      <img src={p.picture} alt={p.label} />
      <figcaption class="muted">{FAILED_3D}</figcaption>
    </figure>
  )
  const key = (e: KeyboardEvent) => {
    const a = ARROWS[e.key]
    if (!a) return
    e.preventDefault()
    controls.current?.turn(a[0], a[1])
  }
  return (
    <div class="eng-view">
      <p class="muted">Drag to turn, pinch to zoom</p>
      <div class="eng-stage">
        <canvas key={p.url} ref={canvas} tabIndex={0} role="img" aria-label={p.label} onKeyDown={key} />
        {size && <button type="button" class="eng-chip" onClick={() => setTold(!told)}>{size}</button>}
      </div>
      {told && <p class="muted" role="status">Measured from the 3D model. To change it, say the size you want.</p>}
      <div class="eng-zoom">
        <button type="button" class="key-sm" onClick={() => controls.current?.reset()}>Reset view</button>
        <button type="button" class="key-sm" aria-label="Zoom in" onClick={() => controls.current?.zoom(0.8)}>+</button>
        <button type="button" class="key-sm" aria-label="Zoom out" onClick={() => controls.current?.zoom(1.25)}>−</button>
      </div>
    </div>
  )
}
