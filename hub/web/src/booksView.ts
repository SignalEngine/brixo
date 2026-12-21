import type { Book, BookFormat, BookStatus } from './types'

export const BOOKS_SHOWN = 5

// The card's rows and whether "Show all" is needed. Empty list: the card is hidden.
export const booksCard = (books: Book[]): { rows: Book[]; more: boolean } => ({ rows: books.slice(0, BOOKS_SHOWN), more: books.length > BOOKS_SHOWN })

// ⋯ menu: label -> the status it sets. "Not interested" drops the book from the list.
export const BOOK_MENU: { label: string; status: BookStatus }[] = [
  { label: 'Reading', status: 'reading' }, { label: 'Not started', status: 'want' }, { label: 'Paused', status: 'paused' }, { label: 'Read', status: 'read' }, { label: 'Not interested', status: 'dropped' },
]

export const statusLabel = (s: BookStatus): string => ({ want: 'Not started', reading: 'Reading', paused: 'Started, paused', read: 'Read', dropped: 'Not interested' })[s]

// ---- Sort, place text and the type (Audiobook / Physical / Kindle) shown on every row ----
export type SortKey = 'now' | 'recent' | 'title' | 'author'
export const SORTS: { key: SortKey; label: string }[] = [
  { key: 'now', label: 'Reading now' }, { key: 'recent', label: 'Recent' }, { key: 'title', label: 'Title' }, { key: 'author', label: 'Author' },
]
export const SORT_STORE = 'hub.books.sort'
export const isSortKey = (v: unknown): v is SortKey => SORTS.some((s) => s.key === v)

export const FORMAT_LABEL: Record<BookFormat, string> = { audio: 'Audiobook', paper: 'Physical', kindle: 'Kindle' }
export const FORMAT_ORDER: BookFormat[] = ['audio', 'paper', 'kindle']
// Icon paths, 24 viewBox, stroke 2.
export const FORMAT_PATHS: Record<BookFormat, string[]> = {
  audio: ['M3 14v-2a9 9 0 0118 0v2', 'M3 14h3v6H4.5A1.5 1.5 0 013 18.5z', 'M21 14h-3v6h1.5a1.5 1.5 0 001.5-1.5z'],
  paper: ['M2 5h6a4 4 0 014 4v11a3 3 0 00-3-3H2z', 'M22 5h-6a4 4 0 00-4 4v11a3 3 0 013-3h7z'],
  kindle: ['M8.5 7h7M8.5 10.5h7M8.5 14h4', 'M11 18.5h2'], // plus the <rect> the icon component draws
}
export const typeLabel = (f: BookFormat | null) => (f ? FORMAT_LABEL[f] : 'Set type')

const bare = (t: string) => t.trim().toLowerCase().replace(/^(the|a|an)\s+/, '')
const byTitle = (a: Book, b: Book) => bare(a.title).localeCompare(bare(b.title)) || b.id - a.id
const newestFirst = (a: Book, b: Book) => b.id - a.id

// Reading now: Reading, Paused, Not started, Read, Not interested. Inside a group the books he ordered by hand come first (ascending), then place time (reading) and newest id.
const GROUPS: BookStatus[] = ['reading', 'paused', 'want', 'read', 'dropped']
export const REORDERABLE: BookStatus[] = ['reading', 'paused', 'want']
// Pure and stable (ties fall to newest id).
export function sortBooks(books: Book[], key: SortKey): Book[] {
  const out = [...books]
  if (key === 'recent') return out.sort(newestFirst)
  if (key === 'title') return out.sort(byTitle)
  if (key === 'author') return out.sort((a, b) => (a.author === null ? 1 : 0) - (b.author === null ? 1 : 0) || (a.author ?? '').toLowerCase().localeCompare((b.author ?? '').toLowerCase()) || byTitle(a, b))
  const group = (b: Book) => GROUPS.indexOf(b.status)
  return out.sort((a, b) => {
    const g = group(a) - group(b)
    if (g) return g
    if (a.sortOrder !== b.sortOrder) return a.sortOrder === null ? 1 : b.sortOrder === null ? -1 : a.sortOrder - b.sortOrder
    if (group(a) === 0) {
      const pa = a.place.at, pb = b.place.at
      if (pa !== pb) return pa === null ? 1 : pb === null ? -1 : pa < pb ? 1 : -1
    }
    return newestFirst(a, b)
  })
}

// Right of the row: "Ch 12 · p 88", "Ch 12", "43%" while reading, "Read" when done, nothing for want.
export function placeText(b: Book): string {
  if (b.status === 'read') return 'Read'
  if (b.status !== 'reading') return ''
  const { chapter, page, pct } = b.place
  if (chapter !== null) return page !== null ? `Ch ${chapter} · p ${page}` : `Ch ${chapter}`
  return pct !== null ? `${Math.round(pct)}%` : ''
}

// Move one book a step inside its status group. Returns the group's ids in the new order, or null at the edge (or for a status that has no manual order).
export function moveInGroup(sorted: Book[], id: number, dir: -1 | 1): number[] | null {
  const b = sorted.find((x) => x.id === id)
  if (!b || !REORDERABLE.includes(b.status)) return null
  const ids = sorted.filter((x) => x.status === b.status).map((x) => x.id)
  const i = ids.indexOf(id), j = i + dir
  if (j < 0 || j >= ids.length) return null
  ;[ids[i], ids[j]] = [ids[j], ids[i]]
  return ids
}
