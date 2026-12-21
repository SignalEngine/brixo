import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { forgetGains, onGains } from './gains'
import { ackTracker, planFor, type Chip, type MomentData } from './juice'
import { Moment } from './Moment'
import { buzz, comboBlip, play, setBedBy } from './sfx'
import type { GameSheet } from './sheet'

const SHOW_MS = 900, MAX_VISIBLE = 3, MOMENT_DELAY_MS = 1000

// Turns gains into chips, sound, buzz and the overlay queue. Mounted once in App.
export function Juice(p: { game: GameSheet | null }) {
  const [vis, setVis] = useState<(Chip & { k: number })[]>([])
  const [moments, setMoments] = useState<MomentData[]>([])
  const [ready, setReady] = useState(false)
  const queue = useRef<Chip[]>([])
  const visN = useRef(0)
  const key = useRef(0)
  const ack = useRef(ackTracker((ids) => { void api.gameSeen(ids).catch(() => forgetGains(ids)) }))
  const game = useRef(p.game)
  game.current = p.game

  useEffect(() => { setBedBy(p.game?.quests.find((q) => q.kind === 'bed_by' && q.status === 'picked')?.target ?? null) }, [p.game])

  const pump = () => {
    while (visN.current < MAX_VISIBLE && queue.current.length) {
      const c = queue.current.shift()!
      const k = ++key.current
      visN.current++
      setVis((v) => [...v, { ...c, k }])
      if (c.sound) { if (c.sound === 'stat' && (c.combo ?? 0) >= 2) comboBlip(c.combo!); else play(c.sound); buzz([15]) }
      // Ack once it has been on screen; a hidden tab never showed it, so let the next poll bring it back.
      setTimeout(() => { visN.current--; setVis((v) => v.filter((x) => x.k !== k)); if (document.hidden) forgetGains([c.id]); else ack.current.shown([c.id]); pump() }, SHOW_MS)
    }
  }

  useEffect(() => onGains((gains) => {
    const plan = planFor(gains, game.current), chips = plan.chips, ms = plan.moments
    ack.current.add(plan)
    if (chips.length) { queue.current.push(...chips); pump() }
    if (ms.length) {
      setMoments((q) => { if (!q.length) { setReady(false); setTimeout(() => setReady(true), MOMENT_DELAY_MS) } return [...q, ...ms] })
    }
  }), [])

  const cur = ready ? moments[0] : undefined
  const done = () => { if (cur) ack.current.shown(cur.ids); setMoments((q) => q.slice(1)) }
  return (
    <>
      <div class="gain-chips" aria-live="polite">{vis.map((c) => <span key={c.k} class={`gain-chip gain-chip-${c.kind}`}>{c.text}</span>)}</div>
      {cur && <Moment key={`${cur.kind}:${cur.ids[0]}`} m={cur} onClose={done} />}
    </>
  )
}
