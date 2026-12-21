import type { Proposal } from './ai.js'
import { pageNum, startUndo, undoPlaced } from './bookMemory.js'
import { bookRow, placePage, startRead, stopRead } from './readingDays.js'
import { saveProposals } from './proposals.js'
import type { Result } from './ingest.js'
import type { Store } from './store.js'

// "page 212", "start reading", "stop reading at page 240": his own short words about the paper book he is reading. Anything else goes to the model.
const PAGE = /^\s*(?:(?:i'?m|i am)\s+)?(?:on\s+)?page\s+(\d{1,5})\s*[.!]?\s*$/i
const START = /^\s*start(?:ed)?\s+reading(?:\s+(?:at|on|from)\s+(?:page\s+)?(\d{1,5}))?\s*[.!]?\s*$/i
const STOP = /^\s*stop(?:ped)?\s+reading\s+(?:at|on)\s+(?:page\s+)?(\d{1,5})\s*[.!]?\s*$/i

type ReadProposal = Extract<Proposal, { type: 'book_read' }>
// The same books the morning ask names (set down in the last week) when there are any, so "page 212" goes where the question pointed.
const paperReading = (store: Store, at: string): { id: number; title: string }[] => {
  const all = store.db.prepare("SELECT id, title, pos_at FROM books WHERE status = 'reading' AND format = 'paper' ORDER BY id").all() as { id: number; title: string; pos_at: string | null }[]
  const week = new Date(Date.parse(at) - 7 * 86_400_000).toISOString(), recent = all.filter((b) => b.pos_at !== null && b.pos_at >= week)
  return (recent.length ? recent : all).map(({ id, title }) => ({ id, title }))
}
const VERB = { page: 'On page', start: 'Start reading', stop: 'Stop reading' } as const

// One place for the chat words and the "which book?" taps, so both do the same thing.
function act(store: Store, p: { do: ReadProposal['do']; bookId: number; page: number | null }, at: string): { ok: true; reply: string; entryKey: string } | { ok: false; reply: string } {
  const book = bookRow(store.db, p.bookId)
  if (!book) return { ok: false, reply: 'That book is gone.' }
  if (p.do === 'page') {
    if (p.page === null) return { ok: false, reply: 'Which page?' }
    const undo = startUndo(store.db, book.id, at)
    placePage(store.db, book.id, p.page, at, true) // a bare page answer is the morning ask's reply
    undoPlaced(store.db, undo)
    return { ok: true, reply: `${book.title}: you're on p ${p.page}.`, entryKey: `book:${undo}` }
  }
  if (p.do === 'start') {
    const page = p.page ?? book.place.page
    if (page === null) return { ok: false, reply: `What page is ${book.title} on? Say "start reading at page 120".` }
    startRead(store, book.id, page, at)
    return { ok: true, reply: `${book.title}: timing from p ${page}. Say "stop reading at page N" when you stop.`, entryKey: '' }
  }
  if (p.page === null) return { ok: false, reply: 'Which page did you stop at?' }
  const r = stopRead(store, book, p.page, at)
  return r.ok ? { ok: true, reply: r.reply, entryKey: '' } : { ok: false, reply: r.error }
}

export const readBookTap = (store: Store, p: ReadProposal, at: string) => act(store, p, at)

export function readingChat(store: Store, text: string, at: string): Result | null {
  const m = PAGE.exec(text) ?? START.exec(text) ?? STOP.exec(text)
  if (!m) return null
  const kind: ReadProposal['do'] = PAGE.test(text) ? 'page' : START.test(text) ? 'start' : 'stop'
  const page = m[1] === undefined ? null : pageNum(Number(m[1]))
  if (m[1] !== undefined && page === null) return { saved: [], reply: 'Page must be 1-5000.', entryKeys: [] }
  const books = paperReading(store, at)
  if (!books.length) return kind === 'page' ? null : { saved: [], reply: 'Which book? None of your books is marked as reading on paper.', entryKeys: [] }
  if (books.length === 1) {
    const r = act(store, { do: kind, bookId: books[0].id, page }, at)
    return { saved: [], reply: r.reply, entryKeys: r.ok && r.entryKey ? [r.entryKey] : [] }
  }
  const group = `read:${at}`
  const proposals = saveProposals(store, books.map((b): ReadProposal => ({ type: 'book_read', do: kind, bookId: b.id, title: `${VERB[kind]}: ${b.title}`.slice(0, 60), page, group })), at)
  return { saved: [], reply: 'Which book?', entryKeys: [], proposals }
}
