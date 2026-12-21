import type { BlockToday } from '../types'
import { hhmm } from '../time'

// Today's blocks as rows, newest at the bottom, last 6.
export function Spine(p: { blocks: BlockToday[]; runningId: number | null; breakId: number | null }) {
  // a block stopped inside its first minute was a mis-tap, not work
  const rows = p.blocks.filter((b) => b.completed || !b.endedAt || Date.parse(b.endedAt) - Date.parse(b.startedAt) >= 60_000).slice(-6)
  if (!rows.length) return null
  const state = (b: BlockToday) => (b.id === p.runningId ? 'now' : b.id === p.breakId ? 'break' : b.completed ? 'done' : 'stopped')
  return (
    <div class="list" role="list" aria-label="Today's blocks">
      {rows.map((b) => (
        <div class="spine-row" role="listitem" key={b.id}>
          <span class="when">{hhmm(b.startedAt)}</span>
          <span class={`dot ${b.lane ?? ''}`} aria-hidden="true" />
          <span>{b.title ?? (b.lane === 'own' ? 'Own project' : 'Focus block')}</span>
          <span class="state">{state(b)}</span>
        </div>
      ))}
    </div>
  )
}
