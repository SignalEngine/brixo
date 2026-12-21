import { useState } from 'preact/hooks'
import { api } from '../api'
import { FORMATS, FORMAT_KEY, NO_BOOK, READ_KEYS, currentBookId, readFormat, readingLine, readingRow } from '../lifeView'
import type { LogEntry, ReadingFormat, ReadingToday } from '../types'
import { CatchUp } from './CatchUp'
import { MoreMenu } from '../ui/MoreMenu'

const storedFormat = (): ReadingFormat => {
  try { return readFormat(localStorage.getItem(FORMAT_KEY)) } catch { return 'book' }
}

// Reading and listening time: three quick keys, a Book / Audio switch, and today's entries.
export function ReadingCard(p: { reading: ReadingToday; logs: LogEntry[]; reload: () => Promise<void>; onRemove: (l: LogEntry) => void; onEdit: (l: LogEntry) => void }) {
  const [format, setFormat] = useState<ReadingFormat>(storedFormat)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const choose = (f: ReadingFormat) => {
    try { localStorage.setItem(FORMAT_KEY, f) } catch { /* private mode: the choice just isn't remembered */ }
    setFormat(f)
  }
  const add = async (minutes: number) => {
    if (busy) return
    setBusy(true); setErr(null)
    try { await api.logReading({ minutes, format, bookId: currentBookId(p.reading) }); await p.reload() } catch { setErr('Could not save that — try again') }
    setBusy(false)
  }
  return (
    <div class="list reading">
      <h3>Reading</h3>
      <p class="sentence">{readingLine(p.reading)}</p>
      {p.reading.current.length
        ? p.reading.current.map((b) => <div key={b.id}><p class="row-line"><b>{b.title}</b>{b.author && <span class="muted"> {b.author}</span>}</p><CatchUp id={b.id} /></div>)
        : <p class="muted">{NO_BOOK}</p>}
      <div class="field">
        <span id="read-format-label">Format</span>
        <div class="segc" role="radiogroup" aria-labelledby="read-format-label">
          {FORMATS.map((f) => <button key={f.id} type="button" role="radio" aria-checked={format === f.id} onClick={() => choose(f.id)}>{f.label}</button>)}
        </div>
      </div>
      <div class="energy-keys">
        {READ_KEYS.map((m) => <button key={m} class="key" type="button" disabled={busy} aria-label={`Add ${m} minutes of ${format === 'audio' ? 'listening' : 'reading'}`} onClick={() => void add(m)}>+{m}</button>)}
      </div>
      {err && <p class="notice err" role="alert">{err}</p>}
      {p.logs.map((l) => (
        <div class="row two" key={l.id}>
          <span class="grow">{readingRow(l)}</span>
          <span />
          <MoreMenu name={l.name} actions={[{ label: 'Edit', run: () => p.onEdit(l) }, { label: 'Remove', run: () => p.onRemove(l) }]} />
        </div>
      ))}
    </div>
  )
}
