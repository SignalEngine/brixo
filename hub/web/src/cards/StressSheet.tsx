import { hhmm } from '../time'
import type { StressDay } from '../types'
import { Sheet } from '../ui/Sheet'

// Today's stress by the hour, from the watch. 0 in an hour means no reading, so it draws no bar.
export function StressSheet(p: { stress: StressDay; onClose: () => void }) {
  const { avg, hourly, last } = p.stress
  const readings = hourly.map((v, h) => `${String(h).padStart(2, '0')}:00 ${v}`).filter((_, h) => hourly[h] > 0).join(', ')
  return (
    <Sheet title="Stress today" onClose={p.onClose}>
      <p class="stress-big">{last.value}<span class="hint"> at {hhmm(last.at)} · average {avg}</span></p>
      <div class="stress-bars" role="img" aria-label={`Stress by hour: ${readings}`}>
        {hourly.map((v, h) => <span key={h} class="stress-bar" style={{ height: `${v}%` }} />)}
      </div>
      <div class="stress-axis" aria-hidden="true"><span>00</span><span>06</span><span>12</span><span>18</span></div>
      <p class="hint">0 to 100, higher means more stressed. It updates when you open Hub on your watch.</p>
    </Sheet>
  )
}
