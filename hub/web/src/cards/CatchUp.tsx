import { useState } from 'preact/hooks'
import { api } from '../api'
import { HearIt } from './AddSheet'

// "Previously on" etc: a label line starts with one of these and ends at the colon.
const LABEL = /^(Previously on[^:\n]*|Last time|On stage|Stakes|Thread to watch)(:?)\s*(.*)$/

// The brief as paragraphs: each label bold, each on its own line.
export function catchUpParas(text: string): { label: string | null; body: string }[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => {
    const m = LABEL.exec(l)
    return m ? { label: m[1] + (m[2] || ''), body: m[3] } : { label: null, body: l }
  })
}

// The re-entry brief for one book, written only from chapters behind his place. Sits in the Story so far card:
// the spoiler line on the left, "Longer catch-up" on the right; the brief opens and closes inside the card.
export function CatchUp(p: { id: number; note?: string | null; canAsk?: boolean }) {
  const [text, setText] = useState<string | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const go = async () => {
    if (busy) return
    if (open) { setOpen(false); return }
    if (text) { setOpen(true); return }
    setBusy(true); setErr(null)
    try { setText((await api.catchUp(p.id)).text); setOpen(true) } catch { setErr("Couldn't write the brief. Try again.") }
    setBusy(false)
  }
  return (
    <div class="catch-up">
      <div class="story-foot">
        {p.note && <span class="hint">{p.note}</span>}
        {p.canAsk !== false && <button class="textbtn" type="button" aria-expanded={open} disabled={busy} onClick={() => void go()}>{busy ? 'Writing…' : open ? 'Hide catch-up' : 'Longer catch-up'}</button>}
      </div>
      {err && <p class="notice err" role="alert">{err}</p>}
      {open && text && (
        <div class="catch-up-text" role="status">
          {catchUpParas(text).map((l, i) => <p key={i}>{l.label ? <><b>{l.label}</b> {l.body}</> : l.body}</p>)}
          <HearIt key={text} heard="catch me up" reply={text} auto={false} btn="key-sm" exact />
        </div>
      )}
    </div>
  )
}
