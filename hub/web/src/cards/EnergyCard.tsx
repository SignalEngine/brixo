import { useState } from 'preact/hooks'
import { api } from '../api'
import { ENERGY_FAILED, energyCard, type Energy } from '../energy'

export function EnergyCard(p: { energy: Energy | null; onSaved: () => void }) {
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const card = energyCard(p.energy)
  if (!card) return null
  const save = (level: Energy) => {
    setBusy(true); setFailed(false)
    api.setEnergy(level).then(p.onSaved).catch(() => setFailed(true)).finally(() => setBusy(false))
  }
  return (
    <section class="card energy" aria-label={card.label}>
      <p class="notice">{card.label}</p>
      <div class="energy-keys">
        {card.keys.map((k) => <button key={k.level} class="key" type="button" aria-pressed="false" disabled={busy} onClick={() => save(k.level)}>{k.text}</button>)}
      </div>
      {failed && <p class="notice err" role="status">{ENERGY_FAILED}</p>}
    </section>
  )
}
