import { describe, it, expect, vi } from 'vitest'
import { chatTurns } from '../src/turns.js'

import { CHAT, httpBot, ok } from './bot-http.js'

describe('bot.push', () => {
  it("her line goes after the words in the turn, Telegram and the alert, and a retry keeps the same line", async () => {
    let fail = true
    const t = httpBot(() => { if (fail) throw new Error('down'); return ok() })
    const alerts: string[] = []
    let n = 0
    const line = async () => `Line ${++n === 1 ? 'one' : 'two'}`
    await expect(t.bot.push('⏰ Drink water\nbehind', undefined, (x) => alerts.push(x), line)).rejects.toThrow()
    fail = false
    await t.bot.push('⏰ Drink water\nbehind', undefined, (x) => alerts.push(x), line)
    expect(n).toBe(1)
    expect(alerts).toEqual(['⏰ Drink water\nbehind\nLine one'])
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['⏰ Drink water\nbehind\nLine one'])
    expect(t.http.at(-1)?.payload.text).toContain('behind\nLine one')
  })
  it('a failed or declined line sends the words alone', async () => {
    const t = httpBot(() => ok())
    await t.bot.push('Break over', undefined, undefined, async () => { throw new Error('model down') })
    await t.bot.push('Block done', undefined, undefined, async () => null)
    expect(chatTurns(t.store.db).map((x) => x.text).sort()).toEqual(['Block done', 'Break over'])
  })
  it('sends, then records one push turn with its keys', async () => {
    const t = httpBot(() => ok())
    const keys = [{ text: 'Do it', data: 'p:1' }]
    expect(await t.bot.push('Break over', keys)).toBe(7)
    expect(t.http.map((h) => h.method)).toEqual(['sendMessage'])
    const turns = chatTurns(t.store.db)
    expect(turns).toHaveLength(1)
    expect(turns[0]).toMatchObject({ source: 'push', who: 'lily', text: 'Break over', keys })
    expect((t.store.db.prepare('SELECT untrusted FROM lily_turns').get() as { untrusted: number }).untrusted).toBe(1)
  })
  it('with Telegram off: the chat turn and alert happen and nothing reaches Telegram', async () => {
    const t = httpBot(() => ok(), { telegramOut: () => false })
    const alerts: string[] = [], keys = [{ text: 'Do it', data: 'p:1' }]
    await expect(t.bot.push('Break over', keys, (x) => alerts.push(x))).resolves.toBe(0)
    await t.bot.push('Break over', keys, (x) => alerts.push(x)) // not stuck as unsent: a real repeat is a new message
    await expect(t.bot.deliver('Report', { link: 'https://a.b', file: '/nope.png' })).resolves.toBe(0)
    await expect(t.bot.sendMessage('x')).resolves.toBe(0)
    expect(t.http).toEqual([])
    expect(alerts).toEqual(['Break over', 'Break over'])
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['Break over', 'Break over'])
    expect(chatTurns(t.store.db)[0].keys).toEqual(keys)
  })
  it('with Telegram off, a refused alert fails the send; the retry repeats only the alert', async () => {
    const t = httpBot(() => ok(), { telegramOut: () => false })
    let up = false, tries = 0
    const alert = async () => { tries++; if (!up) throw new Error('ntfy 503') }
    await expect(t.bot.push('Reminder', undefined, alert)).rejects.toThrow('ntfy 503')
    up = true
    await expect(t.bot.push('Reminder', undefined, alert)).resolves.toBe(0)
    expect(tries).toBe(2)
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['Reminder'])
  })
  it('with Telegram off, a rate-limited alert is not retried: the chat has it', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = httpBot(() => ok(), { telegramOut: () => false })
    let tries = 0
    const alert = async () => { tries++; throw new Error('ntfy 429') }
    await expect(t.bot.push('Evening update', undefined, alert)).resolves.toBe(0)
    expect(tries).toBe(1)
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['Evening update'])
    err.mockRestore()
  })
  it('with Telegram off, a chat turn that fails to save fails the send', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = httpBot(() => ok(), { telegramOut: () => false })
    t.store.db.exec('DROP TABLE lily_turns')
    await expect(t.bot.push('Reminder')).rejects.toThrow('chat turn not saved')
    err.mockRestore()
  })
  it('with Telegram on, a refused alert is logged and the send still succeeds', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const t = httpBot(() => ok())
    await expect(t.bot.push('Reminder', undefined, async () => { throw new Error('ntfy 503') })).resolves.toBe(7)
    await new Promise((r) => setTimeout(r))
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
  it('with Telegram off, a reply to his own Telegram message still goes', async () => {
    const t = httpBot(() => ok(), { telegramOut: () => false })
    await t.bot.handleUpdate({ update_id: 1, message: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text: 'a thought' } } as never)
    expect(t.http.map((h) => h.method)).toContain('sendMessage')
  })
  it('Telegram refusing still records the turn, and the error is rethrown', async () => {
    const t = httpBot(() => new Response(JSON.stringify({ ok: false, error_code: 502, description: 'down' }), { status: 502 }))
    await expect(t.bot.push('Morning')).rejects.toThrow()
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['Morning'])
  })
  it('a Telegram reply to him is two turns and no push', async () => {
    const t = httpBot(() => ok())
    await t.bot.handleUpdate({ update_id: 1, message: { message_id: 2, date: 0, chat: { id: CHAT, type: 'private' }, from: { id: CHAT, is_bot: false, first_name: 'J' }, text: 'buy milk' } } as never)
    expect(chatTurns(t.store.db).map((x) => `${x.source}:${x.who}`)).toEqual(['telegram:james', 'telegram:lily'])
  })
})

describe('bot.push retried after a failed send', () => {
  const failing = () => httpBot(() => new Response(JSON.stringify({ ok: false, error_code: 502, description: 'down' }), { status: 502 }))
  it('every tick tries Telegram, but there is one turn and one alert', async () => {
    const t = failing()
    const alert = vi.fn()
    for (let i = 0; i < 20; i++) await expect(t.bot.push('⏰ Vitamins', undefined, alert)).rejects.toThrow()
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['⏰ Vitamins'])
    expect(alert).toHaveBeenCalledTimes(1)
    expect(t.http).toHaveLength(20)
  })
  it('a retry that rebuilt the rest of the message is still the same message', async () => {
    const t = failing()
    for (const body of ['a', 'b']) await expect(t.bot.push(`Morning briefing\n${body}`)).rejects.toThrow()
    expect(chatTurns(t.store.db)).toHaveLength(1)
  })
  it('once it goes through, the same words later are a new message', async () => {
    let up = false
    const t = httpBot(() => (up ? ok() : new Response(JSON.stringify({ ok: false, error_code: 502, description: 'down' }), { status: 502 })))
    await expect(t.bot.push('⏰ Vitamins')).rejects.toThrow()
    up = true
    await t.bot.push('⏰ Vitamins')
    expect(chatTurns(t.store.db)).toHaveLength(1)
    await t.bot.push('⏰ Vitamins')
    expect(chatTurns(t.store.db)).toHaveLength(2)
  })
  it('a different message during the outage still shows', async () => {
    const t = failing()
    await expect(t.bot.push('⏰ A')).rejects.toThrow()
    await expect(t.bot.push('⏰ B')).rejects.toThrow()
    expect(chatTurns(t.store.db).map((x) => x.text)).toEqual(['⏰ A', '⏰ B'])
  })
  it('a message still failing after 12 hours counts as new', async () => {
    const t = failing()
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await expect(t.bot.push('⏰ A')).rejects.toThrow()
      vi.setSystemTime(Date.now() + 12 * 3_600_000)
      await expect(t.bot.push('⏰ A')).rejects.toThrow()
    } finally { vi.useRealTimers() }
    expect(chatTurns(t.store.db)).toHaveLength(2)
  })
})
