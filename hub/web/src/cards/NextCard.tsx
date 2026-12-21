import { useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { ENERGY_KEYS } from '../energy'
import { nextCardId, type NextCard as Card } from '../homeView'
import { ICON } from '../tileIcons'
import { sparkTick } from '../ui/sparks'
import { reactToTask } from '../ui/BrixoFace'
import type { TileId } from '../homeView'
import type { Side } from '../types'

export type Undo = { text: string; run: () => Promise<unknown> }

// Survives Home remounting on Back, so the entrance plays only when the card changes.
let lastShown = ''
// The Today a write was sent from: no second tap until a fresh one arrives, so a failed refresh can't double-log. Outside the component to survive Back.
let lockedOn: unknown = null

// The Home card: what needs Robin now, and the one key that does it without opening a page.
export function NextCard(p: { card: Card; stamp: unknown; side: Side; onOpen: (id: TileId, el: HTMLElement) => void; reload: () => Promise<void>; onStart: () => unknown; onDone: (u: Undo) => void }) {
  const { card: c } = p
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState(false)
  const latest = useRef(p.stamp)
  latest.current = p.stamp
  const locked = busy || lockedOn === p.stamp
  const a = c.action
  const shown = nextCardId(c)
  const enter = useRef(shown !== lastShown).current
  lastShown = shown

  // call may return the way back (null = nothing to undo)
  const run = async (el: HTMLElement, call: () => Promise<(() => Promise<unknown>) | null>) => {
    setBusy(true); setErr(false)
    let back: (() => Promise<unknown>) | null
    try { back = await call() } catch { setErr(true); setBusy(false); void p.reload(); return }
    lockedOn = latest.current
    if (back) p.onDone({ text: c.undoText, run: back })
    sparkTick(el)
    try { await p.reload() } finally { setBusy(false) }
  }
  const press = (el: HTMLElement) => {
    if (!a) return
    if (a.kind === 'start') { setBusy(true); return void Promise.resolve(p.onStart()).finally(() => setBusy(false)) }
    if (a.kind === 'water') return void run(el, async () => { const after = await api.waterAdd(a.ml); return after.lastId === null ? null : () => api.removeLog(after.lastId as number) })
    if (a.kind === 'daily') return void run(el, async () => { await api.tickDaily(a.id, true); reactToTask(); return () => api.tickDaily(a.id) })
    if (a.kind === 'reminder') return void run(el, async () => { await api.dropReminder(a.id); return () => api.undropReminder(a.id) })
  }
  const hasKey = !!a && a.kind !== 'energy' && c.label !== ''
  const cls = ['next', c.quiet ? 'quiet' : '', c.lane ? `lane-${c.lane}` : '', a?.kind === 'energy' ? 'has-keys' : '', enter ? 'enter' : ''].filter(Boolean).join(' ')

  const open = (
    <button class="next-open" type="button" onClick={(e) => p.onOpen(c.tile, e.currentTarget as HTMLElement)}>
      {c.quiet && <span class={`led ${p.side === 'work' ? 'work' : ''}`} aria-hidden="true" />}
      {c.head !== null && !c.quiet && (
        <span class="next-head">
          <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="tile-icon"><path d={ICON[c.tile]} /></svg>
          <span class="next-label">{c.head}</span>
        </span>
      )}
      <span class={`next-line${c.timer ? ' timer' : ''}`}>{c.line}</span>
      {c.progress !== null && <span class="next-track" aria-hidden="true"><span class="next-fill" style={{ '--p': c.progress }} /></span>}
    </button>
  )
  const key = hasKey && <button class={`next-key${c.lane ? ` lane-${c.lane}` : ''}`} type="button" disabled={locked} onClick={(e) => press(e.currentTarget as HTMLElement)}>{c.label}</button>
  const keys = a?.kind === 'energy' && (
    <div class="next-keys">
      <span class="next-ask">Energy?</span>
      {ENERGY_KEYS.map((k) => <button key={k.level} class="key" type="button" disabled={locked} onClick={(e) => void run(e.currentTarget as HTMLElement, async () => { const log = await api.setEnergy(k.level); return () => api.undoEnergy(log.id) })}>{k.text}</button>)}
    </div>
  )

  // Quiet nudge: one flat row as before. Otherwise the bezel holds the card, and the Start key sits right under it as the chest badge.
  return (
    <>
      {c.quiet ? (
        <div class={cls}>{open}{key}{keys}</div>
      ) : (
        <>
          <div class={cls}><div class="next-screen">{open}{keys}</div></div>
          {key}
        </>
      )}
      {err && <p class="notice err" role="status">Could not save that — try again</p>}
    </>
  )
}
