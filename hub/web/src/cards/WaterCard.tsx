import type { RefObject } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import type { Water } from '../types'
import { DEFAULT_WATER, crossedGoal, extrasText, litres, paceText, pct, waterKeys } from '../waterView'
import { glowFlash, sparkRim } from '../ui/sparks'

// The bottle path and its 160x360 box come from the approved Pace canvas; the SVG scales with the card.
const BOTTLE = 'M58 0H102Q108 0 108 6V26Q108 32 104 36C96 46 150 62 150 110V330Q150 360 120 360H40Q10 360 10 330V110C10 62 64 46 56 36Q52 32 52 26V6Q52 0 58 0Z'
const H = 360

// The bottle and its numbers. Also the desk's water card (risen from the start, no keys).
export function WaterView(p: { w: Water; risen: boolean; bottleRef?: RefObject<SVGSVGElement | null> }) {
  const { w } = p
  const level = pct(w.ml, w.goal), mark = pct(w.byNow, w.goal)
  const y = p.risen ? H * (1 - level / 100) + (level === 0 ? 12 : 0) : H + 12 // 12 hides the wave crest while empty
  const pace = paceText(w)
  return (
    <div class="water-main">
      <svg class="water-bottle" ref={p.bottleRef} viewBox={`0 0 160 ${H}`} role="img" aria-label={`${litres(w.ml)} litres of ${litres(w.goal)}, ${pace}`}>
        <defs><clipPath id="water-clip"><path d={BOTTLE} /></clipPath></defs>
        <path d={BOTTLE} class="water-empty" />
        <g clip-path="url(#water-clip)">
          <g class="water-level" style={{ transform: `translateY(${y}px)` }}>
            <rect x="-20" y="0" width="200" height={H + 20} class="water-fill" />
            <g transform="translate(0 -9)" aria-hidden="true"><path class="water-fill water-wave" d="M0 10V5Q20 -3 40 5T80 5T120 5T160 5T200 5T240 5T280 5T320 5V10Z" /></g>
          </g>
        </g>
        <path d={BOTTLE} class="water-edge" />
        <line x1="-8" x2="168" y1={H * (1 - mark / 100)} y2={H * (1 - mark / 100)} class="water-by" />
      </svg>
      <div class="water-text">
        <div><div class="water-big">{litres(w.ml)} L</div><div class="water-sub">of {litres(w.goal)} L today</div>{extrasText(w) && <div class="water-extras water-sub">{extrasText(w)}</div>}</div>
        <div><div class="water-by-label">Aim by now</div><div class="water-sub">{litres(w.byNow)} L</div></div>
        <div class="water-pace">{pace}</div>
      </div>
    </div>
  )
}

export function WaterCard(p: { water: Water | undefined; reload: () => Promise<void> }) {
  const [w, setW] = useState<Water>(p.water ?? DEFAULT_WATER)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [warn, setWarn] = useState<string | null>(null) // only the POST carries it; a reload must not wipe it
  const bottle = useRef<SVGSVGElement>(null)
  const card = useRef<HTMLElement>(null)
  const [risen, setRisen] = useState(false) // false on the first paint, so the level rises from 0 to today's value
  useEffect(() => { if (p.water) setW(p.water) }, [p.water]) // includes an undo's reload, which arrives while busy
  useEffect(() => { const id = requestAnimationFrame(() => setRisen(true)); return () => cancelAnimationFrame(id) }, [])

  const add = async (ml: number) => {
    if (busy) return
    const before = w
    setBusy(true); setErr(null)
    setW({ ...w, ml: w.ml + ml })
    try {
      const after = await api.waterAdd(ml)
      setW(after)
      setWarn(after.warn ?? null)
      if (crossedGoal(before.ml, after.ml, after.goal)) { if (bottle.current) sparkRim(bottle.current); if (card.current) glowFlash(card.current) }
      await p.reload()
    } catch { setW(before); setErr('Could not save that — try again') }
    setBusy(false)
  }
  const undo = async () => {
    if (busy || w.lastId === null) return
    setBusy(true); setErr(null)
    try { await api.removeLog(w.lastId); await p.reload() } catch { void p.reload(); setErr('Could not undo that — try again') }
    setBusy(false)
  }
  return (
    <section class="card water" aria-label="Water" ref={card}>
      <WaterView w={w} risen={risen} bottleRef={bottle} />
      <div class="water-keys">
        {waterKeys(w.glass).map((k) => <button key={k.label} class={k.label === '+Glass' ? 'key key-lead' : 'key'} type="button" disabled={busy} aria-label={`Add ${k.ml} millilitres`} onClick={() => void add(k.ml)}>{k.label}</button>)}
      </div>
      {w.lastId !== null && <button class="water-undo" type="button" disabled={busy} onClick={() => void undo()}>Undo last</button>}
      {warn && <p class="notice" role="status">{warn}</p>}
      {err && <p class="notice err" role="status">{err}</p>}
    </section>
  )
}
