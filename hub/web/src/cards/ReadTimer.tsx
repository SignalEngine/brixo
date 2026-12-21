import { useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import type { BookMemory } from '../types'
import { Field } from '../ui/Fields'

const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not do that. Try again.')

// A timed read of a paper book: Start asks the page he is on, Stop asks the page now, and the book keeps its own pages an hour.
export function ReadTimer(p: { mem: BookMemory; reload: () => Promise<unknown> }) {
  const [session, setSession] = useState(p.mem.session ?? null)
  const [pph, setPph] = useState(p.mem.pagesPerHour ?? null)
  const [asking, setAsking] = useState(false)
  const [page, setPage] = useState('')
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const id = p.mem.book.id
  const open = () => { setPage(session || p.mem.place.page === null ? '' : String(p.mem.place.page)); setMsg(null); setAsking(true) }
  const submit = async (e: Event) => {
    e.preventDefault()
    const n = Number(page)
    if (!Number.isInteger(n) || n < 1 || n > 5000) { setMsg('Enter a page number'); return }
    setBusy(true); setMsg(null)
    try {
      if (session) {
        const r = await api.stopRead(id, n)
        setSession(null); setPph(r.pagesPerHour); setMsg(`${r.pages} pages in ${r.minutes} min`)
      } else {
        const m = await api.startRead(id, n)
        setSession(m.session ?? { page: n, at: new Date().toISOString() })
      }
      setAsking(false)
      void p.reload().catch(() => {})
    } catch (x) {
      if (session && x instanceof ApiError && (x.status === 400 || x.status === 409)) { setSession(null); setAsking(false) } // the server dropped the session
      setMsg(errText(x))
    } finally { setBusy(false) }
  }
  return (
    <div class="book-timer">
      {pph !== null && <p class="hint">{`About ${Math.round(pph)} pages an hour in this book`}</p>}
      {asking ? (
        <form class="book-setplace" onSubmit={submit}>
          <Field label={session ? 'Page you are on now' : 'Page you are on'}>
            <input type="number" inputMode="numeric" min={1} max={5000} value={page} onInput={(e) => setPage((e.currentTarget as HTMLInputElement).value)} />
          </Field>
          <button class="key-sm" type="submit" disabled={busy}>{busy ? 'Saving…' : session ? 'Stop' : 'Start'}</button>
        </form>
      ) : (
        <button class="key-sm" type="button" onClick={open}>{session ? 'Stop' : 'Start timer'}</button>
      )}
      <p class="hint">Tap Start when you open the book and Stop when you close it.</p>
      {msg && <p class="hint" role="status">{msg}</p>}
    </div>
  )
}
