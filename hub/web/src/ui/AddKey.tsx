import { useRef } from 'preact/hooks'

export const HOLD_MS = 500
const MOVE_PX = 10

// The always-there "+" key; it sits in the bottom bar. The bar hides while any sheet is open.
// With a label it reads "+ Meal": tap adds that. Hold (500 ms, finger moves under 10 px) or right-click opens the full sheet.
export function AddKey(p: { onClick: () => void; onHold?: () => void; label?: string; disabled?: boolean }) {
  const st = useRef<{ timer: ReturnType<typeof setTimeout> | 0; x: number; y: number; held: boolean }>({ timer: 0, x: 0, y: 0, held: false })
  const stop = () => { if (st.current.timer) clearTimeout(st.current.timer); st.current.timer = 0 }
  const hold = p.onHold
  return (
    <button class={p.label ? 'addkey wide' : 'addkey'} type="button" disabled={p.disabled}
      aria-label={p.label ? `Add ${p.label}, hold for more` : 'Add'}
      onPointerDown={(e: PointerEvent) => {
        st.current.held = false
        if (!hold) return
        st.current.x = e.clientX; st.current.y = e.clientY
        stop()
        st.current.timer = setTimeout(() => { st.current.timer = 0; st.current.held = true; hold() }, HOLD_MS)
      }}
      onPointerMove={(e: PointerEvent) => { if (st.current.timer && Math.hypot(e.clientX - st.current.x, e.clientY - st.current.y) > MOVE_PX) stop() }}
      onPointerUp={stop} onPointerCancel={stop} onPointerLeave={stop}
      onContextMenu={(e: Event) => { e.preventDefault(); if (hold) { stop(); st.current.held = true; hold() } }}
      onClick={() => { if (st.current.held) { st.current.held = false; return } p.onClick() }}>
      {p.label ? `+ ${p.label}` : '+'}
    </button>
  )
}
