import { useState } from 'preact/hooks'
import { Sheet } from '../ui/Sheet'
import type { GameSheet } from './sheet'

type Memory = GameSheet['memories'][number]

export const MEMORIES_EMPTY = 'Your first memory comes at your next level-up.'
const PLACEHOLDER: Record<string, string> = {
  queued: 'Drawing soon', waiting: "Waiting for tomorrow's drawing allowance", drawing: 'Drawing now', nolook: 'Waiting for your look', failed: 'Could not draw this one',
}

export function Memories(p: { items: Memory[] }) {
  const [open, setOpen] = useState<number | null>(null)
  const items = p.items.filter((m) => m.status !== 'skipped')
  const cur = items.find((m) => m.id === open && m.url)
  return (
    <section><h4 class="card-title">Memories</h4>
      {items.length === 0 ? <p class="muted">{MEMORIES_EMPTY}</p> : (
        <ul class="mem-row">
          {items.map((m) => (
            <li key={m.id} class="mem">
              {m.url
                ? <button class="mem-thumb" type="button" aria-label={`${m.label}: ${m.scene}`} onClick={() => setOpen(m.id)}><img src={m.url} alt="" width="112" height="168" loading="lazy" /></button>
                : <div class="mem-thumb mem-wait">{PLACEHOLDER[m.status] ?? PLACEHOLDER.waiting}</div>}
              <span class="mem-label">{m.label}</span>
            </li>
          ))}
        </ul>
      )}
      {cur && (
        <Sheet title={cur.label} onClose={() => setOpen(null)}>
          <img class="mem-full" src={cur.url!} alt={cur.scene} />
          <p>{cur.scene}</p>
        </Sheet>
      )}
    </section>
  )
}
