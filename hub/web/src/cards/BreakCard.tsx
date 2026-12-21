import { mmss } from '../time'
import { useNow } from '../useNow'
import type { Task } from '../types'
import { Key } from '../ui/Key'
import { Face } from './ClockCard'

// Five (break_min) minutes that refill the wedge in amber, counted from when the block ended.
export function BreakCard(p: { endAt: number; breakMin: number; item: Task | null; onBack: () => void }) {
  const now = useNow(true)
  const total = p.breakMin * 60
  const elapsed = Math.min(total, Math.max(0, (now - p.endAt) / 1000))
  return (
    <div class="card clock">
      <Face frac={elapsed / total} color="var(--own)" />
      <span class="digits">{mmss(Math.ceil(total - elapsed))}</span>
      <span class="ctitle">Break</span>
      <span class="cstep">{p.item ? p.item.title : 'Stretch, water, look away'}</span>
      <div class="clock-actions"><Key onClick={p.onBack} led="own">Back to work</Key></div>
    </div>
  )
}
