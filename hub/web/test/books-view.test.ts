import { describe, it, expect } from 'vitest'
import { BOOKS_SHOWN, BOOK_MENU, booksCard, statusLabel } from '../src/booksView'
import { RELABEL_KEYS } from '../src/mailView'
import type { Book } from '../src/types'

const book = (id: number, over: Partial<Book> = {}): Book => ({ id, title: `T${id}`, author: null, mailId: null, status: 'want', at: '2026-10-29T10:00:00.000Z', format: null, place: { chapter: null, page: null, pct: null, at: null }, cover: false, sortOrder: null, ...over })

describe('booksCard', () => {
  it('empty list has no rows (the card hides)', () => {
    expect(booksCard([])).toEqual({ rows: [], more: false })
  })
  it('shows at most 5 rows and offers Show all only beyond 5', () => {
    expect(BOOKS_SHOWN).toBe(5)
    expect(booksCard([1, 2, 3, 4, 5].map((i) => book(i)))).toMatchObject({ more: false })
    const r = booksCard([1, 2, 3, 4, 5, 6].map((i) => book(i)))
    expect(r.rows.map((b) => b.id)).toEqual([1, 2, 3, 4, 5])
    expect(r.more).toBe(true)
  })
})

describe('BOOK_MENU', () => {
  it('is Reading / Not started / Paused / Read / Not interested mapped to reading / want / paused / read / dropped', () => {
    expect(BOOK_MENU).toEqual([{ label: 'Reading', status: 'reading' }, { label: 'Not started', status: 'want' }, { label: 'Paused', status: 'paused' }, { label: 'Read', status: 'read' }, { label: 'Not interested', status: 'dropped' }])
    expect(statusLabel('want')).toBe('Not started'); expect(statusLabel('paused')).toBe('Started, paused')
    expect(statusLabel('reading')).toBe('Reading')
  })
})

describe('RELABEL_KEYS', () => {
  it('seven keys in the spec order, mapped to server actions', () => {
    expect(RELABEL_KEYS.map((k) => `${k.label}:${k.action}`)).toEqual(['Needs reply:needs_reply', 'Important:important', 'Receipt:receipt', 'Newsletter:newsletter', 'Book:book', 'Spam:trash', 'Nothing:none'])
  })
})
