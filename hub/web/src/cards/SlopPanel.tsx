import { useRef, useState } from 'preact/hooks'
import { ApiError, api, type SlopResult } from '../api'
import { Field } from '../ui/Fields'

const HEAD: Record<SlopResult['verdict'], string> = { slop: 'Slop', unclear: 'Unclear: could go either way', 'not slop': 'Not slop' }

// Paste a link or a post; Jev says whether it reads as AI slop, and why. Nothing is saved.
export function SlopPanel() {
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [r, setR] = useState<SlopResult | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const seq = useRef(0) // editing the text drops any answer still on its way

  const check = async (e: Event) => {
    e.preventDefault()
    if (!input.trim() || busy) return
    const mine = ++seq.current
    setBusy(true); setErr(null); setR(null)
    try { const res = await api.slopCheck(input.trim()); if (mine === seq.current) setR(res) } catch (x) { if (mine === seq.current) setErr(x instanceof ApiError && x.detail ? x.detail : "Couldn't check that — try again") } finally { setBusy(false) }
  }

  return (
    <form class="exact" onSubmit={check}>
      <Field label="Link or text to check"><textarea rows={4} value={input} required placeholder="Paste a link, post or email" onInput={(e) => { seq.current++; setR(null); setErr(null); setInput(e.currentTarget.value) }} /></Field>
      {err && <p class="notice err" role="alert">{err}</p>}
      {r && (
        <div class="result" role="status">
          <p><strong>{HEAD[r.verdict]} ({Math.round(r.slop * 100)}%)</strong></p>
          {r.reasons.length > 0 && <p>Why: {r.reasons.join(', ')}</p>}
          <p>Checked: {r.checked}</p>
        </div>
      )}
      <div class="sheet-actions">
        <button class="key go" type="submit" disabled={busy || !input.trim()}>{busy ? 'Checking…' : 'Check'}</button>
      </div>
    </form>
  )
}
