import { eveningLines } from '../lifeView'
import type { Evening } from '../types'

// The after-work note: plain sentences built on the server, no keys.
export function EveningCard(p: { evening: Evening | null | undefined }) {
  const lines = eveningLines(p.evening)
  if (!lines.length) return null
  return (
    <div class="card">
      <h3 class="card-title">This evening</h3>
      {lines.map((l, i) => <p class="sentence evening-line" key={i}>{l}</p>)}
    </div>
  )
}
