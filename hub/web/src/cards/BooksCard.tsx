import { queueOrderSave } from '../orderSave'
import { useEffect, useState } from 'preact/hooks'
import { api } from '../api'
import { BOOK_MENU, SORTS, SORT_STORE, booksCard, isSortKey, moveInGroup, placeText, REORDERABLE, sortBooks, typeLabel, type SortKey } from '../booksView'
import { isoDay } from '../time'
import { readingRow } from '../lifeView'
import { couldntOpen } from '../desk/lines'
import type { Book, LogEntry } from '../types'
import { MoreMenu } from '../ui/MoreMenu'
import { Sheet } from '../ui/Sheet'
import { BookSheet } from './BookSheet'
import { FormatIcon } from './FormatIcon'

const savedSort = (): SortKey => { try { const v = localStorage.getItem(SORT_STORE); return isSortKey(v) ? v : 'now' } catch { return 'now' } }

// 40px tile: the cover with a small type badge, else the type tile (tint = type, never colour alone: the label rides on it).
export function BookTile(p: { book: Book }) {
  const { book: b } = p
  const label = typeLabel(b.format)
  return (
    <span class={`btile ${b.format ? `fmt-${b.format}` : 'fmt-none'}${b.cover ? ' has-cover' : ''}`} role="img" aria-label={label}>
      {b.cover ? <img src={`/api/books/${b.id}/cover`} alt="" width={40} height={40} loading="lazy" decoding="async" /> : <FormatIcon format={b.format} size={22} />}
      {b.cover && b.format && <span class="bbadge" aria-hidden="true"><FormatIcon format={b.format} size={12} /></span>}
    </span>
  )
}

export function SortChips(p: { value: SortKey; onPick: (k: SortKey) => void }) {
  return (
    <div class="bchips" role="radiogroup" aria-label="Sort books">
      {SORTS.map((s) => (
        <button key={s.key} type="button" role="radio" aria-checked={p.value === s.key} class="bchip" onClick={() => p.onPick(s.key)}>{s.label}</button>
      ))}
    </div>
  )
}

export type ReadingLog = { rows: LogEntry[]; onEdit: (l: LogEntry) => void; onRemove: (l: LogEntry) => void }

// The books list. Chips sort what is already loaded; the choice is remembered. A row opens the book page; ⋯ marks reading, read or not interested.
// `log`: today's reading logs, edited or removed here now the separate Reading card is gone.
export function BooksCard(p: { log?: ReadingLog; desk?: boolean } = {}) {
  const [books, setBooks] = useState<Book[]>([])
  const [sort, setSort] = useState<SortKey>(savedSort)
  const [all, setAll] = useState(false)
  const [reorder, setReorder] = useState(false)
  const [open, setOpen] = useState<Book | null>(null)
  const [err, setErr] = useState('')
  const [mins, setMins] = useState<Record<number, number>>({}) // minutes per book today
  const [got, setGot] = useState<'loading' | 'ok' | 'error'>('loading') // desk only: it must not call a failed load empty
  const load = () => {
    void api.readingDay(isoDay(new Date().toISOString())).then((rows) => setMins(Object.fromEntries(rows.filter((r) => r.minutes).map((r) => [r.bookId, r.minutes!])))).catch(() => {})
    return api.books().then((b) => { setBooks(b); setGot('ok') }).catch(() => setGot((g) => (g === 'ok' ? g : 'error')))
  }
  useEffect(() => { void load() }, [])
  const pick = (k: SortKey) => { setSort(k); try { localStorage.setItem(SORT_STORE, k) } catch { /* private window: the choice just isn't kept */ } }
  const set = async (b: Book, status: Book['status']) => { setErr(''); await api.setBookStatus(b.id, status).catch(() => setErr(`Couldn't change ${b.title}. Try again.`)); void load() }
  const logRows = p.log?.rows ?? []
  const total = Object.values(mins).reduce((t, m) => t + m, 0)
  const sorted = sortBooks(books, p.desk ? 'now' : sort) // the desk has no chips: the list is fixed
  const editing = !p.desk && reorder && sort === 'now'
  const { rows, more } = editing ? { rows: sorted, more: false } : booksCard(sorted)
  // Optimistic: the new order shows at once; a failed save says so and reloads the saved one.
  const move = (b: Book, dir: -1 | 1) => {
    const ids = moveInGroup(sorted, b.id, dir)
    if (!ids) return
    setBooks((cur) => cur.map((x) => (ids.includes(x.id) ? { ...x, sortOrder: ids.indexOf(x.id) } : x)))
    setErr('')
    queueOrderSave(api.setBookOrder, ids, () => { setErr("Couldn't save the order, so it's back how it was. Try again."); void load() })
  }
  const row = (b: Book) => {
    const place = placeText(b)
    return (
      <div class="brow" key={b.id}>
        <button class="brow-main" type="button" onClick={() => { setAll(false); setOpen(b) }}>
          <BookTile book={b} />
          <span class="brow-text"><b class="brow-title">{b.title}</b>{b.author && <span class="muted">{b.author}</span>}{mins[b.id] > 0 && <span class="muted">{`${mins[b.id]} min today`}</span>}</span>
          {place && <span class="macro">{place}</span>}
        </button>
        {editing && REORDERABLE.includes(b.status) ? (
          <span class="bmoves">
            <button class="bmove" type="button" aria-label={`Move ${b.title} up`} onClick={() => move(b, -1)}>↑</button>
            <button class="bmove" type="button" aria-label={`Move ${b.title} down`} onClick={() => move(b, 1)}>↓</button>
          </span>
        ) : <MoreMenu name={b.title} actions={BOOK_MENU.map((m) => ({ label: m.label, run: () => void set(b, m.status) }))} />}
      </div>
    )
  }
  if (p.desk) {
    if (got !== 'ok') return got === 'error' ? <p class="notice err" role="alert">{couldntOpen('Reading')}</p> : null
    return (
      <div class="list books">
        {!!books.length && <div class="bhead"><h3>Books</h3><span class="macro">{books.length}</span>{total > 0 && <span class="macro">{`${total} min today`}</span>}</div>}
        {!books.length && <p class="notice">Nothing in Reading yet.</p>}
        {err && <p class="notice err" role="alert">{err}</p>}
        {sorted.map(row)}
        {open && <BookSheet portal id={open.id} title={open.title} onClose={() => { setOpen(null); void load() }} />}
      </div>
    )
  }
  if (!books.length && !logRows.length) return null
  return (
    <div class="list books">
      <div class="bhead"><h3>Books</h3><span class="macro">{books.length}</span>{total > 0 && <span class="macro">{`${total} min today`}</span>}{sort === 'now' && <button class="textbtn" type="button" aria-pressed={reorder} onClick={() => { setReorder(!reorder); setErr('') }}>{reorder ? 'Done' : 'Reorder'}</button>}</div>
      <SortChips value={sort} onPick={pick} />
      {err && <p class="notice err" role="alert">{err}</p>}
      {rows.map(row)}
      {more && <button class="textbtn" type="button" onClick={() => setAll(true)}>Show all {books.length}</button>}
      {open && <BookSheet id={open.id} title={open.title} onClose={() => { setOpen(null); void load() }} />}
      {logRows.length > 0 && <h4 class="blog-head">Reading log today</h4>}
      {logRows.map((l) => (
        <div class="row two" key={l.id}>
          <span class="grow">{readingRow(l)}</span>
          <span />
          <MoreMenu name={l.name} actions={[{ label: 'Edit', run: () => p.log!.onEdit(l) }, { label: 'Remove', run: () => p.log!.onRemove(l) }]} />
        </div>
      ))}
      {all && <Sheet title="Books" onClose={() => setAll(false)}><SortChips value={sort} onPick={pick} />{sorted.map(row)}</Sheet>}
    </div>
  )
}
