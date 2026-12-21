import { useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { plusFor } from '../plusKey'
import type { TileId } from '../homeView'
import type { Today } from '../types'
import { DEFAULT_WATER } from '../waterView'
import { AddKey } from '../ui/AddKey'
import { AddSheet, type Form } from './AddSheet'

const NOTE_MS = 4000

export function AddControl(p: { today: Today; lane: 'client' | 'own'; reload: () => Promise<void>; page?: TileId | null }) {
  const [open, setOpen] = useState<{ start?: Form } | null>(null)
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState<string | null>(null) // 'Try again' after a failed add, or the server's fast-drink warning (WaterCard shows the same)
  const timer = useRef<ReturnType<typeof setTimeout> | 0>(0)
  const key = plusFor(p.page ?? null)
  const tap = async () => {
    if (!key || !key.water) return setOpen({ start: key?.form })
    if (busy) return
    setBusy(true); setNote(null)
    const show = (t: string) => { setNote(t); if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setNote(null), NOTE_MS) }
    try { const after = await api.waterAdd(p.today.water?.glass ?? DEFAULT_WATER.glass); if (after.warn) show(after.warn); await p.reload() }
    catch { show('Try again') }
    setBusy(false)
  }
  return (
    <>
      <AddKey label={key?.label} disabled={busy} onClick={() => void tap()} onHold={key ? () => setOpen({}) : undefined} />
      {note && <span class="addkey-retry" role="status">{note}</span>}
      {open && <AddSheet side={p.today.side} lane={p.lane} recentHabits={p.today.recentHabits} start={open.start} onClose={() => setOpen(null)} onChanged={() => void p.reload()} />}
    </>
  )
}
