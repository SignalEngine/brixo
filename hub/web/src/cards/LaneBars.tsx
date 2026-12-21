import { minutesText } from '../homeView'
import type { Today } from '../types'

// Past the target the label says by how much, and the bar marks where the target was.
export const overText = (min: number, target: number): string | null => (min > target ? `${minutesText(min - target)} over` : null)
export const tickPct = (min: number, target: number): number | null => (min > target ? (target / min) * 100 : null)

// live = minutes into the running block, drawn as a faint fill after the banked minutes
export function LaneBars(p: { lanes: Today['lanes']; targets: Today['targets']; live?: { lane: 'client' | 'own'; min: number } }) {
  const rows = [
    { name: 'Client', lane: 'client', min: p.lanes.client, target: p.targets.client, color: 'var(--work)' },
    { name: 'Own projects', lane: 'own', min: p.lanes.own, target: p.targets.own, color: 'var(--own)' },
  ].filter((r) => r.target > 0)
  if (!rows.length) return null
  return (
    <div class="card bars">
      {rows.map((r) => {
        const over = overText(r.min, r.target), tick = tickPct(r.min, r.target)
        return (
          <div class="bar" key={r.name}>
            <span>{r.name} · {r.min} of {r.target} min{over ? ` · ${over}` : ''}{p.live?.lane === r.lane ? ` · +${p.live.min} now` : ''}</span>
            <div role="progressbar" aria-label={r.name} aria-valuemin={0} aria-valuemax={r.target} aria-valuenow={Math.min(r.min, r.target)} aria-valuetext={over ? `${r.min} of ${r.target} minutes, ${over}` : undefined}>
              <i class="grow-x" style={{ width: `${Math.min(100, (r.min / r.target) * 100)}%`, background: r.color }} />
              {p.live?.lane === r.lane && <i class="live" style={{ width: `${Math.min(100, (p.live.min / r.target) * 100)}%`, background: r.color }} />}
              {tick !== null && <b class="bar-tick" style={{ left: `${tick}%` }} />}
            </div>
          </div>
        )
      })}
    </div>
  )
}
