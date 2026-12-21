import { useState } from 'preact/hooks'
import type { Task } from '../types'
import { Check } from '../ui/Check'
import { MoreMenu } from '../ui/MoreMenu'

interface Props {
  tasks: Task[]
  grouped: boolean // Work: Client, Own, Other. Life: one list.
  doneIds: Set<number>
  onToggle: (t: Task, checkEl: HTMLElement) => void
  onDrop: (t: Task) => void
  onMove: (t: Task) => void
  onEdit: (t: Task) => void
  onPin?: (t: Task) => void // Work: pin for today / unpin
  onBreak?: (t: Task) => void
  onImportant?: (t: Task) => void // Mark important / Not important
  onPick?: (t: Task) => void // Work, idle only: tap the text to put the task on the clock
  readOnly?: boolean // the desk card: no hint and no menu
}

const GROUPS: { name: string; lane: Task['lane'] }[] = [
  { name: 'Client', lane: 'client' },
  { name: 'Own projects', lane: 'own' },
  { name: 'Other', lane: null },
]

export function TaskList(p: Props) {
  const [showAll, setShowAll] = useState(false)
  if (!p.tasks.length) return null
  const pinned = p.grouped ? p.tasks.filter((t) => t.pinned) : []
  const rest = pinned.length ? p.tasks.filter((t) => !t.pinned) : p.tasks
  const byLane = p.grouped ? GROUPS.map((g) => ({ name: g.name, tasks: rest.filter((t) => t.lane === g.lane) })).filter((g) => g.tasks.length) : [{ name: '', tasks: rest }]
  // With picks for today, only they show until "Show all".
  const collapsed = pinned.length > 0 && !showAll && !p.readOnly // the desk has no Show all tap: it lists everything and scrolls
  const groups = [...(pinned.length ? [{ name: 'Today', tasks: pinned }] : []), ...(collapsed ? [] : byLane)]
  return (
    <div class="list">
      {p.onPick && !p.readOnly && <p class="hint">Tap a task to put it on the clock</p>}
      {groups.map((g) => (
        <section key={g.name} aria-label={g.name || 'Tasks'}>
          {g.name && <h3>{g.name}</h3>}
          {g.tasks.map((t) => (
            <div class={`row ${p.doneIds.has(t.id) ? 'done' : ''}`} key={t.id}>
              <Check checked={p.doneIds.has(t.id)} label={`Mark done: ${t.title}`} onToggle={(el) => p.onToggle(t, el)} />
              <div class="grow">
                {p.onPick
                  ? <button type="button" aria-label={`Put ${t.title} on the clock`} onClick={() => p.onPick!(t)}>{t.title}</button>
                  : <span>{t.title}</span>}
                {t.parentTitle && <small class="muted">from: {t.parentTitle}</small>}
              </div>
              {t.estMinutes ? <span class="chip">{t.estMinutes}m</span> : <span />}
              {p.readOnly ? <span /> : <MoreMenu name={t.title} actions={[
                { label: 'Edit', run: () => p.onEdit(t) },
                ...(p.grouped && p.onPin ? [{ label: t.pinned ? 'Unpin' : 'Pin for today', run: () => p.onPin!(t) }] : []),
                ...(p.onImportant ? [{ label: t.important ? 'Not important' : 'Mark important', run: () => p.onImportant!(t) }] : []),
                ...(p.onBreak && !t.parentTitle ? [{ label: 'Break into steps', run: () => p.onBreak!(t) }] : []),
                { label: 'Remove', run: () => p.onDrop(t) },
                { label: t.side === 'work' ? 'Move to Life' : 'Move to Work', run: () => p.onMove(t) },
              ]} />}
            </div>
          ))}
        </section>
      ))}
      {collapsed && rest.length > 0 && <button class="key" type="button" onClick={() => setShowAll(true)}>Show all ({rest.length})</button>}
    </div>
  )
}
