import { describe, expect, it } from 'vitest'
import { ruImport } from '../src/russian.js'
import { CHAT, httpBot, ok } from './bot-http.js'

const FSRS = '{"due":"2026-11-10T09:00:00.000Z","stability":3,"difficulty":5,"elapsed_days":0,"scheduled_days":3,"reps":2,"lapses":0,"learning_steps":0,"state":2,"last_review":"2026-11-07T09:00:00.000Z"}'
function rig(n: number, overdue = true) {
  const t = httpBot(() => ok())
  ruImport(t.store.db, Array.from({ length: n }, (_, i) => ({ key: 'k' + i, kind: 'phrase', pos: i + 1, en: 'en' + i, ru: 'Как дела\u0301?', note: null, source: 't' })), 'plain', '2026-11-01T09:00:00Z')
  if (overdue) t.store.db.prepare("UPDATE ru_cards SET fsrs = ?, due_at = '2026-11-10T09:00:00.000Z', introduced_day = '2026-11-07', touched_at = '2026-11-07T09:00:00.000Z'").run(FSRS)
  let id = 1
  const cmd = (text: string, from = CHAT) => t.bot.handleUpdate({ update_id: id++, message: { message_id: id, date: 0, chat: { id: from, type: 'private' }, from: { id: from, is_bot: false, first_name: 'J' }, text, entities: [{ type: 'bot_command', offset: 0, length: text.length }] } } as never)
  const tap = (data: string, from = CHAT) => t.bot.handleUpdate({ update_id: id++, callback_query: { id: 'q' + id, from: { id: from, is_bot: false, first_name: 'J' }, chat_instance: 'c', data, message: { message_id: 5, date: 0, chat: { id: CHAT, type: 'private' } } } } as never)
  const sent = () => t.http.filter((h) => h.method === 'sendMessage').map((h) => h.payload)
  const last = () => { const p = sent().at(-1)!; return { text: p.text as string, keys: ((p.reply_markup?.inline_keyboard ?? []).flat() as { text: string; callback_data: string }[]) } }
  const rows = () => t.store.db.prepare('SELECT card_id, grade, surface, retry FROM ru_reviews ORDER BY id').all()
  return { ...t, cmd, tap, sent, last, rows }
}

describe('/russian', () => {
  it('runs 5 cards: Show answer then Got it, and stops with the run line', async () => {
    const r = rig(8)
    await r.cmd('/russian')
    for (let i = 0; i < 5; i++) {
      expect(r.last().text).toMatch(/^Say it in Russian:\nen/)
      expect(r.last().keys.map((k) => k.text)).toEqual(['Show answer'])
      await r.tap(r.last().keys[0].callback_data)
      expect(r.last().text).toContain('Sounds like:'); expect(r.last().text).toContain('No sound here. Open Russian in the Hub app to hear it.')
      expect(r.last().keys.map((k) => k.text)).toEqual(['Missed', 'Got it'])
      await r.tap(r.last().keys[1].callback_data)
    }
    expect(r.last().text).toBe("That's 5 for now. Send /russian for more.")
    const rows = r.rows() as { surface: string; grade: string }[]
    expect(rows).toHaveLength(5); expect(rows.every((x) => x.surface === 'bot' && x.grade === 'good')).toBe(true)
  })
  it('a new card shows Next and the Hub app hint', async () => {
    const r = rig(3, false)
    await r.cmd('/russian')
    expect(r.last().text).toMatch(/^New · en0/); expect(r.last().text).toContain('Hear it in the Hub app.')
    expect(r.last().keys.map((k) => k.text)).toEqual(['Next'])
  })
  it('a letter card tests the sound: no Russian, no example meaning', async () => {
    const r = rig(1)
    r.store.db.prepare("UPDATE ru_cards SET kind = 'letter', en = 'Ж ж', ru = 'жук', note = 's in pleasure · жук = beetle'").run()
    await r.cmd('/russian')
    expect(r.last().text).toBe('Ж ж\nWhat sound? Think of its word, then tap Show answer.')
    expect(r.last().keys.map((k) => k.text)).toEqual(['Show answer'])
  })
  it('a letter card with the three-part note gives nothing away on the front', async () => {
    const r = rig(1)
    r.store.db.prepare("UPDATE ru_cards SET kind = 'letter', en = 'Ж ж', ru = 'жанр', note = 's in pleasure · ZH as the s in pleasure · жанр = genre'").run()
    await r.cmd('/russian')
    expect(r.last().text).toBe('Ж ж\nWhat sound? Think of its word, then tap Show answer.')
  })
  it('no deck, nothing due', async () => {
    const r = rig(0); await r.cmd('/russian'); expect(r.last().text).toBe('No Russian cards yet.')
    const d = rig(2, true); d.store.db.prepare("UPDATE ru_cards SET due_at = '2027-01-01T00:00:00Z'").run(); await d.cmd('/russian'); expect(d.last().text).toBe('Nothing due in Russian today.')
  })
  it('a stale key writes nothing', async () => {
    const r = rig(2, false)
    await r.tap('ru:g:1:0')
    expect(r.last().text).toBe('That card is already done.'); expect(r.rows()).toEqual([])
  })
  it('a foreign chat gets nothing', async () => {
    const r = rig(3)
    await r.cmd('/russian', 999); await r.tap('ru:g:1:0', 999)
    expect(r.sent()).toEqual([]); expect(r.rows()).toEqual([])
  })
})
