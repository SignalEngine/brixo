import { useEffect, useState } from 'preact/hooks'
import { api, type Proposal } from '../api'

// Tonight's estimate of untimed building. Nothing lands in the lanes without a tap.
export function BuildTimeCard(p: { onRan: () => void }) {
  const [ask, setAsk] = useState<{ text: string | null; proposals: Proposal[] }>({ text: null, proposals: [] })
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const load = () => api.buildTime().then(setAsk).catch(() => { /* no card is fine: the chat message still has the buttons */ })
  useEffect(() => { void load(); const t = setInterval(load, 60_000); return () => clearInterval(t) }, [])
  if (!ask.proposals.length) return null
  const run = (id: number) => {
    setBusy(true); setFailed(false)
    api.runProposal(id).then(p.onRan).catch(() => setFailed(true)).finally(() => { setBusy(false); void load() })
  }
  return (
    <section class="card energy" aria-label="Build time">
      <p class="notice">{ask.text}</p>
      <div class="energy-keys">
        {ask.proposals.map((x) => <button key={x.id} class="key proposal" type="button" disabled={busy} onClick={() => run(x.id)}>{x.label}</button>)}
      </div>
      {failed && <p class="notice err" role="status">Could not add that — try again</p>}
    </section>
  )
}
