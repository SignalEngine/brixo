import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { answerBubble, bubbleTick, currentBubble, liveBubble, pickBubble, type BubbleFacts, type BubbleRow } from '../src/bubbles.js'
import { openDb } from '../src/db.js'
import { createDeskApi } from '../src/deskApi.js'
import { createDeskFirst, deskFirstTick } from '../src/deskFirst.js'
import type { NtfyPush } from '../src/ntfy.js'
import { createStore } from '../src/store.js'
import { shownPost } from '../web/src/desk/bubble.js'

const T0 = Date.parse('2026-12-01T12:00:00.000Z')
const PUSH: NtfyPush = { message: 'Your week is written up.\nSecond line.', title: 'Life Hub', priority: 3, click: 'https://hub.test/?lily=1' }

beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(T0) })
afterEach(() => { vi.useRealTimers() })

const later = (s: number) => vi.setSystemTime(Date.now() + s * 1000)
const now = () => new Date().toISOString()

function hub() {
  const db = openDb(':memory:'), store = createStore(db)
  const app = createApi(db, {})
  app.route('/', createDeskApi(store, { allowed: () => true })) // as server.ts mounts it
  const sent: NtfyPush[] = []
  let fail: string[] = []
  const phone = { push: vi.fn(async (p: NtfyPush) => { const e = fail.shift(); if (e) throw new Error(e); sent.push(p) }) }
  const ntfy = createDeskFirst({ store, ntfy: phone, bubblesOn: () => store.getSetting('bubbles', 'on') !== 'off' })
  const json = (path: string, body: unknown) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const desk = {
    report: () => json('/api/desk/presence', { kind: 'seen', who: null, id: false, score: 0.9 }),
    away: () => json('/api/desk/presence', { kind: 'away' }),
    stranger: () => json('/api/desk/who', { name: null, score: 0.1, tries: 3 }),
    shown: (id: number) => app.request(`/api/desk/bubble/${id}/shown`, shownPost),
  }
  const outcome = () => (db.prepare("SELECT outcome FROM bubbles WHERE kind = 'note' ORDER BY id").all() as { outcome: string | null }[]).map((r) => r.outcome)
  const tick = (to = phone) => deskFirstTick(store, now(), to)
  const run = async (seconds: number) => { for (let t = 0; t < seconds; t += 30) { later(30); await tick() } }
  return { db, store, app, sent, phone, ntfy, desk, outcome, tick, run, failNext: (...e: string[]) => { fail = e } }
}
// the desk saw him, then a text alert arrives
const atDeskWithNote = async () => { const h = hub(); await h.desk.report(); await h.ntfy.push(PUSH); return h }

describe('one place at a time: each message reaches him exactly once', () => {
  it('at the desk and drawn: it stays on the face', async () => {
    const h = await atDeskWithNote()
    expect(h.sent).toEqual([])
    expect(currentBubble(h.store, now())).toMatchObject({ kind: 'note', text: 'Your week is written up. … more in the chat', action: false, beep: false })
    await h.desk.shown(1)
    later(30); await h.desk.report(); await h.tick()
    expect(h.outcome()).toEqual(['seen'])
    expect(currentBubble(h.store, now())).toMatchObject({ kind: 'note' }) // still drawn until its 10 min expiry
    await h.run(900)
    expect(h.sent).toEqual([])
    expect(currentBubble(h.store, now())).toBeNull()
  })
  it('at the desk with a card open (never drawn): the whole push goes to the phone at 2 min', async () => {
    const h = await atDeskWithNote()
    later(119); await h.desk.report(); await h.tick()
    expect(h.sent).toEqual([])
    later(1); await h.tick()
    expect(h.sent).toEqual([PUSH])
    expect(h.outcome()).toEqual(['phone'])
    expect(currentBubble(h.store, now())).toBeNull()
    await h.run(300)
    expect(h.sent).toHaveLength(1)
  })
  it('he leaves before it is drawn: the next tick sends it', async () => {
    const h = await atDeskWithNote()
    await h.desk.away(); later(30); await h.tick()
    expect(h.sent).toEqual([PUSH])
    await h.run(300)
    expect(h.sent).toHaveLength(1)
  })
  it('drawn, then no desk report after it: the phone, 60 s after the draw and not before', async () => {
    const h = await atDeskWithNote()
    later(5); await h.desk.shown(1); await h.desk.away()
    later(59); await h.tick()
    expect(h.sent).toEqual([])
    later(1); await h.tick(); await h.tick()
    expect(h.sent).toEqual([PUSH])
    expect(h.outcome()).toEqual(['phone'])
  })
  it('drawn is never sent only because of age', async () => {
    const h = await atDeskWithNote()
    later(10); await h.desk.shown(1); later(10); await h.desk.report()
    later(3600); await h.tick()
    expect(h.outcome()).toEqual(['seen'])
    expect(h.sent).toEqual([])
  })
  it('Hub restarts before the tick: the note is in the table and goes once', async () => {
    const h = await atDeskWithNote()
    await h.desk.away()
    const again = createStore(h.db)
    later(30); await deskFirstTick(again, now(), h.phone); await deskFirstTick(again, now(), h.phone)
    expect(h.sent).toEqual([PUSH])
  })
  it('the phone refuses twice: one try a minute, then delivered once', async () => {
    const h = await atDeskWithNote()
    h.failNext('ntfy 503', 'ntfy 503')
    await h.desk.away(); later(30); await h.tick()
    later(30); await h.tick()
    expect(h.phone.push).toHaveBeenCalledTimes(1)
    await h.run(120)
    expect(h.phone.push).toHaveBeenCalledTimes(3)
    expect(h.sent).toEqual([PUSH])
    expect(h.outcome()).toEqual(['phone'])
  })
  it('ntfy 429 is final, and 1 hour of failures ends as expired', async () => {
    const a = await atDeskWithNote()
    a.failNext('ntfy 429'); await a.desk.away(); await a.tick(); await a.run(180)
    expect(a.phone.push).toHaveBeenCalledTimes(1)
    expect(a.outcome()).toEqual(['phone'])
    later(1000)
    const b = await atDeskWithNote()
    b.failNext('ntfy 503'); await b.desk.away(); await b.tick()
    later(3600 - 30); await b.tick()
    expect(b.outcome()).toEqual(['phone']) // still tried inside the hour
    const c = await atDeskWithNote()
    c.failNext('ntfy 503'); await c.desk.away(); await c.tick()
    later(3601); await c.tick()
    expect(c.phone.push).toHaveBeenCalledTimes(1)
    expect(c.outcome()).toEqual(['expired'])
  })
  it('bubbles off, away for over 90 s, or a spoken clip: straight to the phone, no note', async () => {
    const off = hub(); off.store.setSetting('bubbles', 'off'); await off.desk.report(); await off.ntfy.push(PUSH)
    const gone = hub(); await gone.desk.report(); later(91); await gone.ntfy.push(PUSH)
    const clip = hub(); await clip.desk.report(); await clip.ntfy.push({ ...PUSH, audio: Buffer.from('x') })
    for (const h of [off, gone, clip]) { expect(h.sent).toHaveLength(1); expect(h.outcome()).toEqual([]) }
  })
  it('takes bubblesOn from its caller', async () => {
    const h = hub(); await h.desk.report()
    await createDeskFirst({ store: h.store, ntfy: h.phone, bubblesOn: () => false }).push(PUSH)
    expect(h.sent).toEqual([PUSH])
  })
  it('sends one note at a time: a tick during a slow send starts nothing', async () => {
    const h = await atDeskWithNote()
    await h.ntfy.push({ message: 'second' })
    await h.desk.away()
    let release = () => {}
    const slow = { push: vi.fn(() => new Promise<void>((r) => { release = r })) }
    const first = h.tick(slow)
    await h.tick(slow)
    expect(slow.push).toHaveBeenCalledTimes(1)
    release(); await Promise.resolve(); await Promise.resolve(); release(); await first
  })
  it('a stranger never sees it: hidden from the face, sent to the phone', async () => {
    const h = await atDeskWithNote()
    await h.desk.stranger()
    expect(currentBubble(h.store, now())).toBeNull()
    expect(h.outcome()).toEqual([null])
    later(30); await h.tick()
    expect(h.sent).toEqual([PUSH])
  })
  it('drawn, then hidden by a stranger before he was there: coming back later is not "seen"', async () => {
    const h = await atDeskWithNote()
    later(5); await h.desk.shown(1)
    later(5); await h.desk.stranger()
    later(60); await h.desk.report(); await h.tick()
    expect(h.outcome()).toEqual(['phone'])
    expect(h.sent).toEqual([PUSH])
  })
  it('two ticks at once send one copy', async () => {
    const h = await atDeskWithNote()
    await h.desk.away()
    await Promise.all([h.tick(), h.tick()])
    expect(h.sent).toHaveLength(1)
  })
})

describe('a note beside the questions', () => {
  const question = (h: ReturnType<typeof hub>) => {
    h.db.prepare("INSERT INTO proposals (action, label, created_at) VALUES (?, 'Log a glass', ?)").run(JSON.stringify({ type: 'bubble', kind: 'water' }), now())
    h.db.prepare("INSERT INTO bubbles (kind, text, proposal_id, created_at, shown_at, expires_at) VALUES ('water', 'Water?', 1, ?, ?, ?)").run(now(), now(), new Date(Date.now() + 600_000).toISOString())
  }
  it('is drawn over a live question without answering it, then yields after 60 s on screen', async () => {
    const h = hub(); question(h); await h.desk.report(); await h.ntfy.push(PUSH)
    expect(currentBubble(h.store, now())).toMatchObject({ id: 2, kind: 'note' })
    expect(liveBubble(h.store, now())).toMatchObject({ kind: 'water' }) // "Brixo, yeah" still answers the question
    await h.desk.shown(2)
    later(59); expect(currentBubble(h.store, now())).toMatchObject({ kind: 'note' })
    later(1); expect(currentBubble(h.store, now())).toMatchObject({ id: 1, kind: 'water', action: true })
    expect(answerBubble(h.store, 'yes', now())).toBe('Logged a glass.')
  })
  it('a sent note does not hide an older live question', async () => {
    const h = hub(); question(h); await h.desk.report(); await h.ntfy.push(PUSH)
    await h.desk.away(); await h.tick()
    expect(currentBubble(h.store, now())).toMatchObject({ kind: 'water' })
  })
  it('a newer sent note leaves an older waiting one on the face', async () => {
    const h = hub(); await h.desk.report(); await h.ntfy.push({ message: 'older' }); await h.ntfy.push({ message: 'newer' })
    h.db.prepare("UPDATE bubbles SET outcome = 'phone' WHERE id = 2").run()
    expect(currentBubble(h.store, now())).toMatchObject({ id: 1, text: 'older' })
  })
  it('clips a long first line to 80 and refuses an answer tap', async () => {
    const h = hub(); await h.desk.report(); await h.ntfy.push({ message: 'word '.repeat(40) })
    expect(currentBubble(h.store, now())!.text.length).toBeLessThanOrEqual(80)
    expect((await h.app.request('/api/desk/bubble/1/answer', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"answer":"yes"}' })).status).toBe(400)
  })
  it('a live meeting pop-up takes over from a newer note at once', async () => {
    const h = hub(); await h.desk.report()
    h.db.prepare("INSERT INTO bubbles (kind, text, created_at, expires_at) VALUES ('meeting', 'Call at 12:05', ?, ?)").run(now(), new Date(Date.now() + 600_000).toISOString())
    await h.ntfy.push(PUSH)
    expect(currentBubble(h.store, now())).toMatchObject({ kind: 'meeting' })
    later(601); expect(currentBubble(h.store, now())).toBeNull()
  })
  it('a shortened note says the rest is in the chat, within 80 characters', async () => {
    const tail = ' … more in the chat'
    const draw = async (message: string) => { const h = hub(); await h.desk.report(); await h.ntfy.push({ message }); return currentBubble(h.store, now())!.text }
    expect(await draw('One short line.')).toBe('One short line.')
    expect(await draw('One short line.\n')).toBe('One short line.')
    expect(await draw('x'.repeat(80))).toBe('x'.repeat(80))
    expect(await draw('First.\nSecond.')).toBe('First.' + tail)
    for (const long of ['word '.repeat(40), 'x'.repeat(81), 'x'.repeat(70) + '\nmore']) {
      const text = await draw(long)
      expect(text.endsWith(tail), text).toBe(true)
      expect(text.length).toBeLessThanOrEqual(80)
      expect(text).not.toContain('… …')
    }
  })
  it('a meeting does not mark a waiting note replaced', async () => {
    const h = hub(); await h.desk.report(); await h.ntfy.push(PUSH)
    const start = new Date(Date.now() + 5 * 60_000).toISOString(), end = new Date(Date.now() + 35 * 60_000).toISOString()
    await bubbleTick(h.store, now(), { events: async () => [{ id: 'e1', title: 'Call', start, end }] as never, talkOpen: () => false })
    expect((h.db.prepare("SELECT COUNT(*) AS n FROM bubbles WHERE kind = 'meeting'").get() as { n: number }).n).toBe(1)
    expect(h.outcome()).toEqual([null])
  })
  it('counts in no cap, gap or live check, whoever passes the rows', () => {
    const at = now(), ago = (m: number) => new Date(T0 - m * 60_000).toISOString()
    const note = (m: number): BubbleRow => ({ kind: 'note', text: 'x', createdAt: ago(m), shownAt: ago(m), expiresAt: ago(m - 10), answeredAt: null, outcome: null })
    const facts: BubbleFacts = { on: true, commentsOn: false, waterOn: true, raceOn: true, windDownOn: true, gymOn: true, mealsOn: true, talk: false, deskLastSeen: ago(1), events: [],
      rows: Array.from({ length: 9 }, (_, i) => note(i)), water: { ml: 0, byNow: 1000, glass: 300 }, gym: { day: false, done: false }, spa: null, quick: [], meals: [ago(30)], kcalLeft: null, bedtime: '23:00' }
    expect(pickBubble(facts, at)).toMatchObject({ kind: 'water', action: true })
  })
})
