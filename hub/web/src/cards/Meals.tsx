import type { LogEntry } from '../types'
import { hhmm } from '../time'
import { MoreMenu } from '../ui/MoreMenu'

export function Meals(p: { meals: LogEntry[]; kcal: number; onRemove: (l: LogEntry) => void; onEdit: (l: LogEntry) => void }) {
  if (!p.meals.length) return null
  return (
    <div class="list">
      <h3>Meals today</h3>
      {p.meals.map((m) => (
        <div class="meal" key={m.id}>
          <span class="macro">{hhmm(m.at)}</span>
          <span>{m.name}</span>
          <span class="kc">{m.kcal === null ? '—' : `${Math.round(m.kcal)} kcal`}{m.proteinG !== null && <span class="macro">P {Math.round(m.proteinG)} g</span>}</span>
          <MoreMenu name={m.name} actions={[{ label: 'Edit', run: () => p.onEdit(m) }, { label: 'Remove', run: () => p.onRemove(m) }]} />
        </div>
      ))}
      <div class="total"><span>Total</span><span>{Math.round(p.kcal)} kcal</span></div>
    </div>
  )
}
