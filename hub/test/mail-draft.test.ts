import { describe, it, expect, vi } from 'vitest'
import { readdirSync, readFileSync } from 'node:fs'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { normalizeActions, UNDERSTAND_PROMPT } from '../src/ai.js'
import { openMail } from '../src/mail/sync.js'
import { runProposal, runProposalAsync } from '../src/proposals.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const fresh = () => createStore(openDb(':memory:'))
const addMail = (s: ReturnType<typeof fresh>, o: { from?: string; name?: string | null; subject: string; action?: string; status?: string; received: string }) =>
  Number(s.db.prepare('INSERT INTO mail (gmail_id, thread_id, from_addr, from_name, subject, received_at, action, status, side, at) VALUES (?,?,?,?,?,?,?,?,?,?)')
    .run(`g${Math.random()}`, 't', o.from ?? 'x@y.com', o.name ?? null, o.subject, o.received, o.action ?? 'needs_reply', o.status ?? 'open', 'work', o.received).lastInsertRowid)

describe('openMail (what the model may see)', () => {
  it('lists only open needs-reply/important from the last 7 days, newest first, max 10, with id/from/subject and nothing else', () => {
    const s = fresh()
    const grace = addMail(s, { name: 'Grace', subject: 'The contract', received: '2026-10-28T09:00:00.000Z' })
    addMail(s, { subject: 'old', received: '2026-10-01T09:00:00.000Z' })
    addMail(s, { subject: 'done', status: 'done', received: '2026-10-28T09:00:00.000Z' })
    addMail(s, { subject: 'receipt', action: 'receipt', received: '2026-10-28T09:00:00.000Z' })
    const list = openMail(s, AT)
    expect(list).toEqual([{ id: grace, from: 'Grace', subject: 'The contract' }])
    for (let i = 0; i < 12; i++) addMail(s, { subject: `s${i}`, action: 'important', received: '2026-10-29T08:00:00.000Z' })
    expect(openMail(s, AT)).toHaveLength(10)
  })
})

describe('mail_draft in chat', () => {
  it('prompt offers it and normalize keeps an integer id or null', () => {
    expect(UNDERSTAND_PROMPT).toContain('- mail_draft {mailId}')
    expect(normalizeActions({ actions: [{ type: 'mail_draft', mailId: 3 }, { type: 'mail_draft', mailId: 'x' }] }, new Set())).toEqual([{ type: 'mail_draft', mailId: 3 }, { type: 'mail_draft', mailId: null }])
  })

  it('a picked id offers ONE proposal and drafts nothing; the model sees from+subject only', async () => {
    const s = fresh()
    const draft = vi.fn()
    const ai = fakeAi({ actions: [{ type: 'mail_draft', mailId: 7 }] })
    const r = await ingestText(s, ai, 'draft a reply to Grace about the contract', AT, null, {
      allowStack: true,
      openMail: () => [{ id: 7, from: 'Grace', subject: 'The contract' }],
    })
    expect(r.reply).toBe('Draft a reply to Grace about The contract?')
    expect(r.proposals).toHaveLength(1)
    expect(r.proposals![0].label).toBe('Draft reply: Grace — The contract')
    expect(r.untrusted).toBe(true)
    expect(draft).not.toHaveBeenCalled()
    expect(ai.inputs[0].openMail).toEqual([{ id: 7, from: 'Grace', subject: 'The contract' }])
    expect(Object.keys(ai.inputs[0].openMail![0]).sort()).toEqual(['from', 'id', 'subject'])
  })

  it('an id not in the list, or null, asks which email', async () => {
    for (const mailId of [99, null]) {
      const r = await ingestText(fresh(), fakeAi({ actions: [{ type: 'mail_draft', mailId }] }), 'reply to Bob', AT, null, { allowStack: true, openMail: () => [{ id: 7, from: 'Grace', subject: 'x' }] })
      expect(r.reply).toMatch(/^Which email/)
      expect(r.proposals).toBeUndefined()
    }
  })

  it('without allowStack (forwarded text) the model gets no mail list and a pick offers nothing', async () => {
    const ai = fakeAi({ actions: [{ type: 'mail_draft', mailId: 7 }] })
    const r = await ingestText(fresh(), ai, 'draft a reply', AT, null, { openMail: () => [{ id: 7, from: 'Grace', subject: 'x' }] })
    expect(ai.inputs[0].openMail).toBeUndefined()
    expect(r.proposals).toBeUndefined()
  })
})

describe('running the proposal', () => {
  const offer = async (s: ReturnType<typeof fresh>) => (await ingestText(s, fakeAi({ actions: [{ type: 'mail_draft', mailId: 7 }] }), 'draft Grace', AT, null, { allowStack: true, openMail: () => [{ id: 7, from: 'Grace', subject: 'The contract' }] })).proposals![0].id

  it('calls draft once, replies with the drafts link, second tap is Already done; the sync runner refuses it', async () => {
    const s = fresh(); const id = await offer(s)
    expect(runProposal(s, id, AT).status).toBe('missing')
    const draft = vi.fn(async () => ({ draftUrl: 'https://mail.google.com/mail/u/0/#drafts' }))
    const r = await runProposalAsync(s, id, AT, { draft })
    expect(draft).toHaveBeenCalledWith(7)
    expect(r).toMatchObject({ status: 'ok', reply: 'Draft saved in Gmail for Grace. Check it and send it yourself.\nhttps://mail.google.com/mail/u/0/#drafts' })
    expect((await runProposalAsync(s, id, AT, { draft })).status).toBe('done')
    expect(draft).toHaveBeenCalledTimes(1)
  })

  it('a failed draft stays tappable; no mail service fails cleanly', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const s = fresh(); const id = await offer(s)
    expect((await runProposalAsync(s, id, AT, { draft: async () => { throw new Error('gmail down') } })).status).toBe('failed')
    expect((await runProposalAsync(s, id, AT)).status).toBe('failed')
    expect((await runProposalAsync(s, id, AT, { draft: async () => ({ draftUrl: 'u' }) })).status).toBe('ok')
    err.mockRestore()
  })
})

describe('nothing ever sends', () => {
  it('no Gmail send path exists in src', () => {
    const files = ['src/mail', 'src'].flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.ts')).map((f) => `${d}/${f}`))
    for (const f of files) expect(readFileSync(f, 'utf8'), f).not.toMatch(/messages\/send|drafts\/send|\.send\(\{ ?userId|users\.messages\.send/)
  })
})
