import { describe, it, expect } from 'vitest'
import { actionLabel, filedLine, mailState } from '../src/mailView'
import type { MailView } from '../src/types'

const view = (o: Partial<MailView> = {}): MailView => ({ configured: true, connected: true, status: 'ok', calendarWrite: true, items: [], filed: { receipts: 0, newsletters: 0, books: 0, spam: 0 }, arrived: { count: 0, items: [] }, actions: [], ...o })
const item = { id: 1, fromName: 'Ann', fromAddr: 'a@b.c', subject: 's', reason: 'needs_reply' as const, deadline: false, project: null, receivedAt: '2026-10-29T10:00:00.000Z', threadUrl: 'u', hasDraft: false }

describe('mailState', () => {
  it('hidden while loading or when mail is not configured', () => {
    expect(mailState(undefined)).toBe('hidden')
    expect(mailState(view({ configured: false, connected: false, status: 'off' }))).toBe('hidden')
  })
  it('connect when not connected or needing reauth', () => {
    expect(mailState(view({ connected: false, status: 'disconnected' }))).toBe('connect')
    expect(mailState(view({ connected: false, status: 'reauth' }))).toBe('connect')
  })
  it('empty with no items, list with items', () => {
    expect(mailState(view())).toBe('empty')
    expect(mailState(view({ items: [item] }))).toBe('list')
  })
})

describe('filedLine', () => {
  it('matches the brief and pluralises', () => {
    expect(filedLine({ receipts: 3, newsletters: 5, books: 0, spam: 1 })).toBe('Filed today: 3 receipts · 5 newsletters · 1 spam')
    expect(filedLine({ receipts: 1, newsletters: 1, books: 2, spam: 0 })).toBe('Filed today: 1 receipt · 1 newsletter · 2 book alerts')
  })
  it('null when nothing was filed', () => expect(filedLine({ receipts: 0, newsletters: 0, books: 0, spam: 0 })).toBeNull())
  it('action labels', () => { expect(actionLabel('trash')).toBe('Moved to bin as spam'); expect(actionLabel('receipt')).toBe('Filed as receipt') })
})

import { NO_RULES, ruleRow, wrongLabelAria } from '../src/mailView'
describe('sender rules sheet helpers', () => {
  it('rows read "sender → Label" with an aria-labelled remove key', () => {
    expect(ruleRow({ sender: 'a@b.com', action: 'trash' })).toEqual({ text: 'a@b.com → Spam', removeLabel: 'Remove rule for a@b.com' })
  })
  it('empty text and wrong-label aria', () => {
    expect(NO_RULES).toBe('No sender rules yet. Use Wrong label on a mail to make one.')
    expect(wrongLabelAria('Invoice')).toBe('Wrong label: Invoice')
  })
})
