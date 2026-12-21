import { useEffect, useRef } from 'preact/hooks'
import type { Today } from '../types'
import { glowFlash } from '../ui/sparks'

// One-bit screen. A single glow flash, no particles. `flash` is true only when the day was finished in this session.
export function DoneForToday(p: { lanes: Today['lanes']; blocksDone: number; xpToday: number; flash: boolean }) {
  const card = useRef<HTMLDivElement>(null)
  useEffect(() => { if (p.flash && card.current) glowFlash(card.current) }, [])
  return (
    <div class="card done-card" ref={card}>
      <h2>Work done for today.</h2>
      <p>Client {p.lanes.client} min · Own projects {p.lanes.own} min</p>
      <div class="squares" role="img" aria-label={`${p.blocksDone} blocks done`}>
        {Array.from({ length: p.blocksDone }, (_, i) => <i key={i} />)}
      </div>
      <p>{p.blocksDone} {p.blocksDone === 1 ? 'block' : 'blocks'}</p>
      <span class="xp-pill">+{p.xpToday} XP today</span>
    </div>
  )
}
