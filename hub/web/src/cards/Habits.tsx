import type { LogEntry } from '../types'
import { hhmm } from '../time'
import { MoreMenu } from '../ui/MoreMenu'

const ENERGY = ['Low', 'OK', 'High']
const amount = (e: LogEntry): string => e.value === null ? '' : e.unit === 'level' ? ENERGY[e.value - 1] ?? `level ${e.value}` : `${e.value} ${e.unit ?? ''}`

// Habits and measurements logged today.
export function Habits(p: { entries: LogEntry[]; onRemove: (l: LogEntry) => void; onEdit: (l: LogEntry) => void }) {
  if (!p.entries.length) return null
  return (
    <div class="list">
      <h3>Logged today</h3>
      {p.entries.map((e) => (
        <div class="meal" key={e.id}>
          <span class="macro">{hhmm(e.at)}</span>
          <span>{e.name[0].toUpperCase() + e.name.slice(1)}</span>
          <span class="macro">{amount(e)}</span>
          <MoreMenu name={e.name} actions={[{ label: 'Edit', run: () => p.onEdit(e) }, { label: 'Remove', run: () => p.onRemove(e) }]} />
        </div>
      ))}
    </div>
  )
}
