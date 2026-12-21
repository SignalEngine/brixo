import { useEffect, useRef, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { isoDay } from '../time'
import type { Item } from '../types'
import { Field } from '../ui/Fields'
import { MoreMenu } from '../ui/MoreMenu'

const DEBOUNCE_MS = 250
const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not do that — try again')

// Search the second brain. Empty query lists the latest 20.
export function FindPanel(p: { onChanged: () => void }) {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<Item[] | null>(null)
  const [editing, setEditing] = useState<{ id: number; text: string } | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const seq = useRef(0)

  useEffect(() => {
    const mine = ++seq.current
    const t = window.setTimeout(() => {
      api.items(q.trim()).then((r) => { if (mine === seq.current) { setItems(r); setErr(null) } }, (e) => { if (mine === seq.current) setErr(errText(e)) })
    }, items === null ? 0 : DEBOUNCE_MS)
    return () => clearTimeout(t)
  }, [q])

  const remove = async (it: Item) => {
    try { await api.removeItem(it.id); setItems((l) => l && l.filter((x) => x.id !== it.id)); setErr(null); p.onChanged() } catch (e) { setErr(errText(e)) }
  }
  const saveEdit = async (e: Event) => {
    e.preventDefault()
    if (!editing || !editing.text.trim()) return
    try {
      const updated = await api.editItem(editing.id, editing.text.trim())
      setItems((l) => l && l.map((x) => (x.id === updated.id ? updated : x)))
      setEditing(null); setErr(null); p.onChanged()
    } catch (x) { setErr(errText(x)) }
  }

  return (
    <div class="exact">
      <Field label="Find in notes, ideas, links">
        <input type="search" value={q} onInput={(e) => setQ(e.currentTarget.value)} autocomplete="off" />
      </Field>
      {err && <p class="notice err" role="alert">{err}</p>}
      {items && items.length === 0 && <p class="notice" role="status">Nothing found.</p>}
      {items && items.length > 0 && (
        <ul class="found">
          {items.map((it) => (
            <li key={it.id}>
              {editing?.id === it.id ? (
                <form class="foundedit" onSubmit={saveEdit}>
                  <Field label="Edit text"><input type="text" value={editing.text} required onInput={(e) => setEditing({ id: it.id, text: e.currentTarget.value })} autocomplete="off" /></Field>
                  <div class="sheet-actions">
                    <button class="textbtn" type="button" onClick={() => setEditing(null)}>Cancel</button>
                    <button class="key go" type="submit">Save</button>
                  </div>
                </form>
              ) : (
                <>
                  <div class="foundrow">
                    <span class="foundtext">
                      {isoDay(it.at)} · {it.kind} ·{' '}
                      {it.kind === 'link' && it.url
                        ? <a href={it.url} target="_blank" rel="noopener noreferrer">{it.title ?? it.text}</a>
                        : it.title ?? it.text}
                    </span>
                    <MoreMenu name={it.title ?? it.text} actions={[{ label: 'Edit', run: () => setEditing({ id: it.id, text: it.text }) }, { label: 'Remove', run: () => void remove(it) }]} />
                  </div>
                  {it.summary && <p class="foundsum">{it.summary}</p>}
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
