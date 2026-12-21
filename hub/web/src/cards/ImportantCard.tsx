import { importantTasks } from '../importantView'
import type { Task } from '../types'
import { Check } from '../ui/Check'

const LANE: Record<string, string> = { client: 'Client', own: 'Own' }

// First card on a side that has open important tasks; each row ticks off like a task-list row.
export function ImportantCard(p: { tasks: Task[]; showLane: boolean; doneIds: Set<number>; onToggle: (t: Task, checkEl: HTMLElement) => void }) {
  const rows = importantTasks(p.tasks)
  if (!rows.length) return null
  return (
    <section class="list important" aria-label="Important">
      <h3>Important</h3>
      {rows.map((t) => (
        <div class={`row hot ${p.doneIds.has(t.id) ? 'done' : ''}`} key={t.id}>
          <Check checked={p.doneIds.has(t.id)} label={`Mark done: ${t.title}`} onToggle={(el) => p.onToggle(t, el)} />
          <div class="grow"><span>{t.title}</span></div>
          {p.showLane && t.lane ? <span class="chip">{LANE[t.lane]}</span> : <span />}
        </div>
      ))}
    </section>
  )
}
