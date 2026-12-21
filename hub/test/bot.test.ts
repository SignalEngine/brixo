import { describe, it, expect } from 'vitest'
import { mkdtempSync, existsSync, truncateSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createBot } from '../src/bot.js'
import { addItem } from '../src/brain.js'
import { addReminder } from '../src/reminders.js'
import { localDay, totalXp } from '../src/day.js'
import type { Action, Ai } from '../src/ai.js'
import { MEAL, fakeAi } from './fakes.js'

const CHAT = 4242
let updateId = 1

const setup = (over: { ai?: Partial<Ai> & { actions?: Action[] | ((i: any) => Action[]) }; transcribe?: (p: string) => Promise<string>; mail?: any; slop?: any; voices?: any; pushVoice?: (m: string, a: Buffer) => Promise<unknown>; tts?: { say(text: string, nowIso: string): Promise<Buffer | null> } } = {}) => {
  const store = createStore(openDb(':memory:'))
  // Default: every message is a habit named after it; every photo is not food.
  const ai = fakeAi({
    actions: (i) => [{ type: 'habit', name: i.message }], understandPhoto: async () => ({ isFood: false, meal: null }), ...over.ai,
  })
  const photosDir = mkdtempSync(join(tmpdir(), 'hub-test-photos-'))
  const voicesDir = mkdtempSync(join(tmpdir(), 'hub-test-voices-'))
  const bot = createBot('123:TEST', CHAT, {
    store, ai, tts: over.tts, mail: over.mail, slop: over.slop, voices: over.voices, pushVoice: over.pushVoice,
    transcribe: over.transcribe ?? (async () => 'hello world'),
    fetchFile: async () => Buffer.from([1, 2, 3]),
    photosDir, voicesDir,
  })
  bot.botInfo = { id: 1, is_bot: true, first_name: 'Hub', username: 'hub_bot', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false }
  const calls: { method: string; payload: any }[] = []
  bot.api.config.use(async (_prev, method, payload) => {
    calls.push({ method, payload })
    if (method === 'getFile') return { ok: true, result: { file_id: 'f', file_unique_id: 'u1', file_path: 'p/x' } } as any
    return { ok: true, result: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' }, text: '' } } as any
  })
  const send = (message: Record<string, unknown>, chatId = CHAT) =>
    bot.handleUpdate({
      update_id: updateId++,
      message: { message_id: updateId, date: 0, chat: { id: chatId, type: 'private' }, from: { id: chatId, is_bot: false, first_name: 'J' }, ...message },
    } as any)
  const cmd = (text: string, chatId = CHAT) =>
    send({ text, entities: [{ type: 'bot_command', offset: 0, length: text.split(' ')[0].length }] }, chatId)
  const replies = () => calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload.text as string)
  return { store, bot, calls, send, cmd, replies, photosDir }
}

describe('bot', () => {
  it('/slop checks the text after it, or the message it replies to; nothing is captured', async () => {
    const seen: string[] = []
    const t = setup({ slop: { check: async (s: string) => { seen.push(s); if (s === 'oops') throw new Error('jev down'); return { verdict: 'slop', slop: 0.9, reasons: ['stock AI phrasing'], checked: s.slice(0, 10) } } } })
    await t.cmd('/slop In today\'s fast-paced world')
    await t.send({ text: '/slop', entities: [{ type: 'bot_command', offset: 0, length: 5 }], reply_to_message: { message_id: 7, date: 0, chat: { id: CHAT, type: 'private' }, text: 'https://example.com/post' } })
    await t.cmd('/slop')
    await t.cmd('/slop oops')
    expect(seen).toEqual(["In today's fast-paced world", 'https://example.com/post', 'oops'])
    expect(t.replies()).toEqual([
      'Slop (90%). Why: stock AI phrasing.\nChecked: In today\'s',
      'Slop (90%). Why: stock AI phrasing.\nChecked: https://ex',
      'Usage: /slop <link or text>, or reply /slop to a message.',
      "Couldn't check that right now. Try again in a minute.",
    ])
    expect(t.store.logsOn(localDay(new Date().toISOString()))).toEqual([])
  })

  it('rejects foreign chat', async () => {
    const t = setup()
    await t.send({ text: 'hello' }, 999)
    await t.cmd('/today', 999)
    await t.send({ voice: { file_id: 'v', file_unique_id: 'vu', duration: 1 } }, 999)
    expect(t.calls).toEqual([])
    expect(t.store.logsOn(localDay(new Date().toISOString()))).toEqual([])
    expect(t.store.listTasks()).toEqual([])
  })

  it('text routes to ingestText', async () => {
    const t = setup()
    await t.send({ text: 'gym done' })
    expect(t.replies()).toEqual(['Habit: gym done'])
    expect(t.store.logsOn(localDay(new Date().toISOString()))[0]).toMatchObject({ kind: 'habit', raw: 'gym done' })
  })

  it('voice reply quotes transcript', async () => {
    const t = setup()
    await t.send({ voice: { file_id: 'v', file_unique_id: 'vu', duration: 2 } })
    expect(t.replies()[0].startsWith('"hello world"')).toBe(true)
    expect(t.replies()[0]).toContain('Habit: hello world')
  })

  describe('spoken reply', () => {
    const VOICE = { voice: { file_id: 'v', file_unique_id: 'vu', duration: 2 } }
    const rig = (o: { say?: () => Promise<Buffer | null>; speak?: () => Promise<string> } = {}) => {
      const said: string[] = []
      const spoke: any[] = []
      const t = setup({
        ai: { speak: async (i) => { spoke.push(i); return o.speak ? o.speak() : 'Done, boss.' } },
        tts: { say: async (text) => { said.push(text); return o.say ? o.say() : Buffer.from('OggS') } },
      })
      const voices = () => t.calls.filter((c) => c.method === 'sendVoice')
      // The voice step runs in the background: wait for it before looking at sendVoice.
      const send = async (m: Record<string, unknown>) => { await t.send(m); await t.bot.voiceIdle() }
      return { t: { ...t, send }, said, spoke, voices }
    }

    it('voice note with the setting on: text reply, then one sendVoice', async () => {
      const { t, said, spoke, voices } = rig()
      await t.send(VOICE)
      expect(t.replies()[0]).toContain('Habit: hello world')
      expect(spoke[0]).toMatchObject({ heard: 'hello world', reply: 'Habit: hello world' })
      expect(said).toEqual(['Done, boss.'])
      expect(voices()).toHaveLength(1)
      expect(voices()[0].payload.chat_id).toBe(CHAT)
      expect(voices()[0].payload.reply_parameters).toMatchObject({ message_id: expect.any(Number) }) // threaded under its note
      expect(t.calls.findIndex((c) => c.method === 'sendMessage')).toBeLessThan(t.calls.findIndex((c) => c.method === 'sendVoice'))
    })

    it('a TTS call that never returns does not hold up the bot', async () => {
      const t = setup({ ai: { speak: async () => 'Done, boss.' }, tts: { say: () => new Promise<Buffer | null>(() => {}) } })
      await t.send(VOICE) // resolves although the voice step is still pending
      await t.cmd('/voice off')
      expect(t.replies().at(-1)).toBe('Voice replies off.')
    })

    it('setting off: no speak, no sendVoice', async () => {
      const { t, spoke, voices } = rig()
      t.store.setSetting('voice', 'off')
      await t.send(VOICE)
      expect(spoke).toHaveLength(0)
      expect(voices()).toHaveLength(0)
      expect(t.replies()[0]).toContain('Habit: hello world')
    })

    it('tts or speak throwing leaves the text reply alone and sends no voice', async () => {
      for (const o of [{ say: async () => { throw new Error('tts 401') } }, { speak: async () => { throw new Error('claude down') } }]) {
        const { t, voices } = rig(o)
        await t.send(VOICE)
        expect(t.replies()).toHaveLength(1)
        expect(t.replies()[0]).toContain('Habit: hello world')
        expect(voices()).toHaveLength(0)
      }
    })

    it('cap reached (tts null) or empty line: no sendVoice', async () => {
      expect((await (async () => { const r = rig({ say: async () => null }); await r.t.send(VOICE); return r.voices() })())).toHaveLength(0)
      const e = rig({ speak: async () => '  ' }); await e.t.send(VOICE)
      expect(e.said).toHaveLength(0)
      expect(e.voices()).toHaveLength(0)
    })

    it('no tts dep: text only', async () => {
      const t = setup({ ai: { speak: async () => { throw new Error('should not be called') } } })
      await t.send(VOICE)
      expect(t.replies()).toHaveLength(1)
      expect(t.calls.some((c) => c.method === 'sendVoice')).toBe(false)
    })

    it('a text message never calls speak', async () => {
      const { t, spoke, voices } = rig()
      await t.send({ text: 'gym done' })
      expect(spoke).toHaveLength(0)
      expect(voices()).toHaveLength(0)
    })

    it('pushVoice gets the same bytes and the tag-stripped line from one TTS call', async () => {
      const pushed: { m: string; a: Buffer }[] = []
      const said: string[] = []
      const clip = Buffer.from('OggSclip')
      const t = setup({ ai: { speak: async () => '[playfully] Done, boss.' }, tts: { say: async (x) => { said.push(x); return clip } }, pushVoice: async (m, a) => { pushed.push({ m, a }) } })
      await t.send(VOICE); await t.bot.voiceIdle()
      expect(said).toHaveLength(1)
      expect(pushed).toHaveLength(1)
      expect(pushed[0].a.equals(clip)).toBe(true)
      expect(pushed[0].m).toBe('Done, boss.')
      expect(t.calls.filter((c) => c.method === 'sendVoice')).toHaveLength(1)
    })

    it('a push failure leaves the voice message; a failed sendVoice still pushes', async () => {
      const a = setup({ ai: { speak: async () => 'Done.' }, tts: { say: async () => Buffer.from('OggS') }, pushVoice: async () => { throw new Error('ntfy 500') } })
      await a.send(VOICE); await a.bot.voiceIdle()
      expect(a.calls.filter((c) => c.method === 'sendVoice')).toHaveLength(1)
      let pushes = 0
      const b = setup({ ai: { speak: async () => 'Done.' }, tts: { say: async () => Buffer.from('OggS') }, pushVoice: async () => { pushes++ } })
      b.bot.api.config.use(async (prev, method, payload) => { if (method === 'sendVoice') throw new Error('telegram down'); return prev(method, payload) })
      await b.send(VOICE); await b.bot.voiceIdle()
      expect(pushes).toBe(1)
    })

    it('voice off, no clip: no push', async () => {
      let pushes = 0
      const off = setup({ ai: { speak: async () => 'Done.' }, tts: { say: async () => Buffer.from('OggS') }, pushVoice: async () => { pushes++ } })
      off.store.setSetting('voice', 'off')
      await off.send(VOICE); await off.bot.voiceIdle()
      const none = setup({ ai: { speak: async () => 'Done.' }, tts: { say: async () => null }, pushVoice: async () => { pushes++ } })
      await none.send(VOICE); await none.bot.voiceIdle()
      expect(pushes).toBe(0)
    })

    describe('/voice name', () => {
      const list = [
        { id: 'aaaaaaaaaa', name: 'Lily', about: 'x', preview: null }, { id: 'bbbbbbbbbb', name: 'Liam', about: '', preview: null },
        { id: 'cccccccccc', name: 'Sam', about: '', preview: null }, { id: 'dddddddddd', name: 'Sammy', about: '', preview: null },
      ]
      const mkv = () => setup({ voices: { list: async () => list, current: () => 'aaaaaaaaaa' } })
      it('shows the current voice name; list lists names', async () => {
        const t = mkv()
        await t.cmd('/voice'); await t.cmd('/voice list')
        expect(t.replies()).toEqual(["Voice replies are on. Brixo's voice: Lily.", 'Lily, x\nLiam\nSam\nSammy'])
      })
      it('two voices with one name: the name alone refuses, the full line picks', async () => {
        const dup = [{ id: 'eeeeeeeeee', name: 'Brian', about: 'Deep', preview: null }, { id: 'ffffffffff', name: 'Brian', about: 'Light', preview: null }]
        const t = setup({ voices: { list: async () => dup, current: () => 'eeeeeeeeee' } })
        await t.cmd('/voice brian'); await t.cmd('/voice brian, light')
        expect(t.replies()).toEqual(['No single voice called "brian". /voice list shows them.', 'Voice changed to Brian.'])
        expect(t.store.getSetting('voice_id', '')).toBe('ffffffffff')
      })
      it('exact (any case) then single prefix sets voice_id', async () => {
        const t = mkv()
        await t.cmd('/voice SAM'); expect(t.store.getSetting('voice_id', '')).toBe('cccccccccc')
        await t.cmd('/voice lia'); expect(t.store.getSetting('voice_id', '')).toBe('bbbbbbbbbb')
        expect(t.replies()).toEqual(['Voice changed to Sam.', 'Voice changed to Liam.'])
      })
      it('ambiguous or none: no change, message names the input', async () => {
        const t = mkv()
        await t.cmd('/voice Li'); await t.cmd('/voice Zed')
        expect(t.store.getSetting('voice_id', '')).toBe('')
        expect(t.replies()).toEqual(['No single voice called "Li". /voice list shows them.', 'No single voice called "Zed". /voice list shows them.'])
      })
      it('no voices dep: not available; on/off unchanged', async () => {
        const t = setup()
        await t.cmd('/voice list'); await t.cmd('/voice off')
        expect(t.replies()).toEqual(["Voice list isn't available.", 'Voice replies off.'])
      })
    })

    it('/voice shows and sets the state', async () => {
      const t = setup()
      await t.cmd('/voice')
      await t.cmd('/voice off')
      expect(t.store.getSetting('voice', 'on')).toBe('off')
      await t.cmd('/voice on')
      await t.cmd('/voice loud')
      expect(t.store.getSetting('voice', 'on')).toBe('on')
      expect(t.replies()).toEqual(['Voice replies are on.', 'Voice replies off.', 'Voice replies on.', "Voice list isn't available."])
    })
  })

  it('a voice note is timed in one turn: transcribe, then the chat stages', async () => {
    const t = setup({ ai: { actions: [{ type: 'habit', name: 'legs' }] } })
    await t.send({ voice: { file_id: 'v', file_unique_id: 'vu2', duration: 2 } })
    const rows = t.store.db.prepare('SELECT turn, path, stage FROM turn_timing').all() as { turn: string; path: string; stage: string }[]
    expect(rows.map((r) => r.stage)).toEqual(expect.arrayContaining(['transcribe', 'understand', 'reply_saved', 'total']))
    expect(rows.filter((r) => r.stage === 'total')).toHaveLength(1)
    expect(new Set(rows.map((r) => r.turn)).size).toBe(1)
    expect(new Set(rows.map((r) => r.path))).toEqual(new Set(['telegram']))
  })

  it('a failed transcription still closes its timing turn', async () => {
    const t = setup({ transcribe: async () => { throw new Error('whisper down') } })
    await t.send({ voice: { file_id: 'v', file_unique_id: 'vu3', duration: 2 } })
    expect((t.store.db.prepare('SELECT stage FROM turn_timing ORDER BY rowid').all() as { stage: string }[]).map((r) => r.stage)).toEqual(['transcribe', 'total'])
  })

  it('voice transcription failure keeps the audio and a note', async () => {
    const t = setup({ transcribe: async () => { throw new Error('whisper down') } })
    await t.send({ voice: { file_id: 'v', file_unique_id: 'vu', duration: 2 } })
    expect(t.replies()[0]).toContain("couldn't transcribe")
    const notes = t.store.logsOn(localDay(new Date().toISOString()))
    expect(notes).toHaveLength(1)
    expect(notes[0].kind).toBe('note')
    const saved = /transcription failed: (.+)\]$/.exec(notes[0].raw)?.[1]
    expect(saved && existsSync(saved)).toBe(true)
  })

  it('photo is saved to disk and routed to ingestPhoto', async () => {
    const t = setup({ ai: { understandPhoto: async () => ({ isFood: true, meal: MEAL }) } })
    await t.send({ photo: [{ file_id: 'a', file_unique_id: 'small', width: 10, height: 10 }, { file_id: 'b', file_unique_id: 'big', width: 100, height: 100 }], caption: 'breakfast' })
    expect(t.replies()[0]).toContain('kcal')
    const l = t.store.logsOn(localDay(new Date().toISOString()))[0]
    expect(l).toMatchObject({ kind: 'meal', raw: 'breakfast' })
    expect(existsSync(join(t.photosDir, 'u1.jpg'))).toBe(true)
  })

  it('a "should I eat this?" photo reply carries the Log it button', async () => {
    const t = setup({ ai: { understandPhoto: async () => ({ isFood: true, meal: MEAL, consider: true, tip: null }) } })
    await t.send({ photo: [{ file_id: 'b', file_unique_id: 'big', width: 100, height: 100 }], caption: 'should I eat this?' })
    const msg = t.calls.find((c) => c.method === 'sendMessage')!
    expect(msg.payload.reply_markup.inline_keyboard[0][0].text).toMatch(/^Log it: /)
  })

  it('/reminders lists open reminders, next due first', async () => {
    const t = setup()
    const base = { side: 'life' as const, lane: null, kind: 'ping' as const, repeat: null, createdAt: '2026-10-29T09:00:00.000Z' }
    addReminder(t.store.db, { ...base, text: 'later', dueAt: '2026-11-02T09:00:00.000Z' })
    addReminder(t.store.db, { ...base, text: 'standup', dueAt: '2026-10-30T08:00:00.000Z', repeat: { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '08:00' } })
    await t.cmd('/reminders')
    expect(t.replies()[0]).toBe('Fri 30 Oct 08:00 · standup (Weekdays 08:00)\nMon 2 Nov 09:00 · later')
    const empty = setup()
    await empty.cmd('/reminders')
    expect(empty.replies()[0]).toBe('No open reminders.')
  })

  it('/today shows "Client 0/240 min"', async () => {
    const t = setup()
    t.store.addTask({ title: 'x', side: 'work', lane: 'own', estMinutes: null, firstStep: null })
    await t.cmd('/today')
    const r = t.replies()[0]
    expect(r).toContain('Client 0/240 min')
    expect(r).toContain('Own 0/120 min')
    expect(r).toContain('Open tasks: 1')
    expect(r).toMatch(/XP 0/)
    expect(r).toMatch(/Level 1/)
  })

  it('/done appends guessed/took, and /review replies with the written review', async () => {
    const t = setup({ ai: { weeklyReview: async () => 'Week of 26 Oct\nDone' } })
    const task = t.store.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    const now = Date.now()
    t.store.db.prepare("INSERT INTO blocks (task_id, side, lane, planned_min, started_at, ended_at, completed, notified) VALUES (?, 'work', 'client', 20, ?, ?, 1, 1)")
      .run(task.id, new Date(now - 12 * 60_000).toISOString(), new Date(now).toISOString())
    await t.cmd(`/done ${task.id}`)
    await t.cmd('/review')
    expect(t.replies()).toEqual(['Done: "Quote" +10 XP — guessed 15 min, took 12 min.', 'Week of 26 Oct\nDone'])
    expect(t.store.db.prepare('SELECT entry_keys FROM hub_replies').all()).toHaveLength(1)
  })

  it('/done completes once and awards XP once', async () => {
    const t = setup()
    const task = t.store.addTask({ title: 'Ship it', side: 'work', lane: 'own', estMinutes: null, firstStep: null })
    await t.cmd(`/done ${task.id}`)
    await t.cmd(`/done ${task.id}`)
    await t.cmd('/done 999')
    await t.cmd('/done')
    expect(t.store.listTasks('work', 'done')).toHaveLength(1)
    expect(totalXp(t.store.db)).toBe(10)
    const r = t.replies()
    expect(r[0]).toContain('Ship it')
    expect(r[1]).toContain('already done')
    expect(r[2]).toContain('No task 999')
    expect(r[3]).toContain('Usage')
  })

  it('sendMessage helper sends to the allowed chat', async () => {
    const t = setup()
    await t.bot.sendMessage('block done')
    expect(t.calls[0]).toMatchObject({ method: 'sendMessage', payload: { chat_id: CHAT, text: 'block done' } })
  })

  it('no Task-or-note buttons; /fix is not a command', async () => {
    const t = setup({ ai: { actions: [{ type: 'unclear', question: 'Task or note?' }] } })
    await t.send({ text: 'maybe call Sam' })
    expect(t.calls.filter((c) => c.method === 'sendMessage').every((c) => !c.payload.reply_markup)).toBe(true)
    await t.cmd('/fix')
    expect(t.store.listTasks()).toEqual([])
  })

  it('/done on a dropped task says it was removed and awards nothing', async () => {
    const t = setup()
    const task = t.store.addTask({ title: 'Gone', side: 'work', lane: 'own', estMinutes: null, firstStep: null })
    t.store.dropTask(task.id)
    await t.cmd(`/done ${task.id}`)
    expect(t.replies()[0]).toContain('was removed')
    expect(totalXp(t.store.db)).toBe(0)
  })

  it('replying to a Hub message passes its entries as replyTo (read from the db)', async () => {
    const seen: any[] = []
    const t = setup({ ai: { actions: (i: any) => { seen.push(i.replyTo); return i.replyTo ? [] : [{ type: 'task', title: 'call Dave', side: 'life', lane: null }] } } })
    await t.send({ text: 'call Dave' }) // the mocked sendMessage returns message_id 1
    await t.send({ text: "no that's work", reply_to_message: { message_id: 1, date: 0, chat: { id: CHAT, type: 'private' } } })
    expect(seen[0]).toBeNull()
    expect(seen[1]).toEqual([{ key: 'task_1', label: 'task: call Dave' }])
  })

  it('/find lists the top 5 matches, one line each: date · kind · text-or-title', async () => {
    const t = setup()
    for (let i = 0; i < 7; i++) addItem(t.store.db, { kind: 'idea', side: 'work', text: `lifter idea ${i}` }, `2026-10-2${i}T10:00:00.000Z`)
    addItem(t.store.db, { kind: 'link', side: 'life', text: 'https://a.test', url: 'https://a.test', title: 'Lifter blog' }, '2026-10-28T10:00:00.000Z')
    await t.cmd('/find lifter')
    const lines = t.replies()[0].split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[0]).toBe('2026-10-28 · link · Lifter blog')
    expect(lines[1]).toMatch(/^2026-10-26 · idea · lifter idea 6$/)
  })

  it('/find with nothing, or no words, says so', async () => {
    const t = setup()
    await t.cmd('/find nothing here')
    await t.cmd('/find')
    expect(t.replies()).toEqual(['Nothing found.', 'Usage: /find <words>'])
  })

  describe('"Do it" proposals', () => {
    const withProposal = () => {
      const t = setup({ ai: {
        actions: [{ type: 'question', text: 'q' }],
        answer: async () => ({ answer: 'Weigh weekly.', sources: [], proposals: [{ type: 'task', title: 'buy scales', side: 'life', lane: null }] }),
      } })
      const tap = (data: string, chatId = CHAT) => t.bot.handleUpdate({
        update_id: updateId++,
        callback_query: { id: 'cb', from: { id: chatId, is_bot: false, first_name: 'J' }, chat_instance: 'ci', data, message: { message_id: 7, date: 0, chat: { id: chatId, type: 'private' }, text: 'x' } },
      } as any)
      return { ...t, tap }
    }

    it('the answer carries one inline button per proposal and creates nothing until tapped', async () => {
      const t = withProposal()
      await t.send({ text: 'q' })
      const sent = t.calls.find((c) => c.method === 'sendMessage')!
      expect(sent.payload.reply_markup.inline_keyboard).toEqual([[{ text: 'Add task: buy scales', callback_data: 'p:1' }]])
      expect(t.store.listTasks()).toEqual([])
    })

    it('tapping runs it, replies with the result (saved so undo works), a second tap says already done', async () => {
      const t = withProposal()
      await t.send({ text: 'q' })
      await t.tap('p:1')
      expect(t.replies().at(-1)).toBe('Task: buy scales (life)')
      expect(t.store.listTasks()).toHaveLength(1)
      expect(t.store.replyKeys(1)).toEqual([`task_${t.store.listTasks()[0].id}`])
      expect(t.calls.some((c) => c.method === 'answerCallbackQuery')).toBe(true)
      await t.tap('p:1')
      expect(t.replies().at(-1)).toBe('Already done.')
      expect(t.store.listTasks()).toHaveLength(1)
    })

    it('a tap from another chat id is ignored', async () => {
      const t = withProposal()
      await t.send({ text: 'q' })
      const before = t.calls.length
      await t.tap('p:1', 999)
      expect(t.calls.length).toBe(before)
      expect(t.store.listTasks()).toEqual([])
    })
  })

  it('/mail: not set up, and the digest text with one draft key per row', async () => {
    const off = setup()
    await off.cmd('/mail')
    expect(off.replies()).toEqual(["Mail isn't set up."])
    const on = setup({ mail: { digest: (_now: string, onDemand: boolean) => ({ text: `digest ${onDemand}`, keys: [{ label: 'Draft: Ann', data: 'md:7' }, { label: 'Draft: Bob', data: 'md:8' }] }) } })
    await on.cmd('/mail')
    const sent = on.calls.find((c) => c.method === 'sendMessage')!.payload
    expect(sent.text).toBe('digest true')
    expect(sent.reply_markup.inline_keyboard).toEqual([[{ text: 'Draft: Ann', callback_data: 'md:7' }], [{ text: 'Draft: Bob', callback_data: 'md:8' }]])
    expect(on.store.replyKeys(1)).toEqual(['mail:digest'])
  })

  it('md: button drafts and says so; any failure gets the one retry line', async () => {
    const press = (t: ReturnType<typeof setup>, data: string) => t.bot.handleUpdate({ update_id: updateId++, callback_query: { id: 'q', from: { id: CHAT, is_bot: false, first_name: 'J' }, chat_instance: 'c', data, message: { message_id: 5, date: 0, chat: { id: CHAT, type: 'private' } } } } as any)
    const ok = setup({ mail: { draft: async (id: number) => ({ text: `draft ${id}` }) } })
    await press(ok, 'md:7')
    expect(ok.replies()).toEqual(['Drafting… about 30 s', 'draft 7\n\nSaved as a Gmail draft.'])
    const bad = setup({ mail: { draft: async () => { throw new Error('unknown id') } } })
    await press(bad, 'md:99')
    expect(bad.replies()).toEqual(['Drafting… about 30 s', "Couldn't draft that — try again in the app."])
  })

  it('mt: meeting keys: Add and Free times reply with the mail service\'s line; Draft passes the instruction', async () => {
    const press = (t: ReturnType<typeof setup>, data: string) => t.bot.handleUpdate({ update_id: updateId++, callback_query: { id: 'q', from: { id: CHAT, is_bot: false, first_name: 'J' }, chat_instance: 'c', data, message: { message_id: 5, date: 0, chat: { id: CHAT, type: 'private' } } } } as any)
    let given: unknown = 'unset'
    const t = setup({ mail: { meetingAdd: async (id: number) => `added ${id}`, meetingFree: async (id: number) => `free ${id}`, meetingInstruction: async () => 'accept 10:30', draft: async (_id: number, i?: string) => { given = i; return { text: 'hi' } } } })
    await press(t, 'mt:a:7'); await press(t, 'mt:f:7'); await press(t, 'mt:d:7')
    expect(t.replies()).toEqual(['added 7', 'free 7', 'Drafting… about 30 s', 'hi\n\nSaved as a Gmail draft.'])
    expect(given).toBe('accept 10:30')
  })

  it('sendMessage with keys builds an inline keyboard, one per row; without keys none', async () => {
    const t = setup()
    await t.bot.sendMessage('hi', [{ text: 'A', data: 'a' }, { text: 'B', data: 'b' }])
    await t.bot.sendMessage('plain')
    const [a, b] = t.calls.filter((c) => c.method === 'sendMessage').map((c) => c.payload)
    expect(a.reply_markup.inline_keyboard).toEqual([[{ text: 'A', callback_data: 'a' }], [{ text: 'B', callback_data: 'b' }]])
    expect(b.reply_markup).toBeUndefined()
  })
})

describe('bot.deliver (hub say)', () => {
  const files = mkdtempSync(join(tmpdir(), 'hub-test-deliver-'))
  const png = join(files, 'a.png'), pdf = join(files, 'a.pdf')
  writeFileSync(png, 'x'); writeFileSync(pdf, 'x')
  const last = (t: ReturnType<typeof setup>) => t.calls[t.calls.length - 1]
  it('link: link in the text and one Open url button', async () => {
    const t = setup()
    await t.bot.deliver('Done', { link: 'https://a.b/' })
    expect(last(t).method).toBe('sendMessage')
    expect(last(t).payload.text).toBe('Done\nhttps://a.b/')
    expect(last(t).payload.reply_markup.inline_keyboard).toEqual([[{ text: 'Open', url: 'https://a.b/' }]])
  })
  it('png goes as a photo, pdf as a document, caption is the text, button when linked', async () => {
    const t = setup()
    await t.bot.deliver('pic', { file: png })
    expect(last(t).method).toBe('sendPhoto')
    expect(last(t).payload.caption).toBe('pic')
    expect(last(t).payload.reply_markup).toBeUndefined()
    await t.bot.deliver('doc', { file: pdf, link: 'https://a.b/' })
    expect(last(t).method).toBe('sendDocument')
    expect(last(t).payload.reply_markup.inline_keyboard[0][0].url).toBe('https://a.b/')
  })
  it('a png over 10 MB goes as a document; a caption over 1024 goes as its own message first', async () => {
    const t = setup()
    const big = join(files, 'big.png'); writeFileSync(big, ''); truncateSync(big, 10 * 1024 * 1024 + 1)
    await t.bot.deliver('x'.repeat(1030), { file: big })
    const ms = t.calls.map((c) => c.method)
    expect(ms).toEqual(['sendMessage', 'sendDocument'])
    expect(last(t).payload.caption).toBe('')
  })
  const refusing = (methods: (c: { method: string; payload: any }) => boolean, error_code = 400) => {
    const t = setup()
    const seen: string[] = []
    t.bot.api.config.use(async (prev, method, payload, signal) => {
      seen.push(method + (payload && 'reply_markup' in payload ? '+button' : ''))
      if (methods({ method, payload })) return { ok: false, error_code, description: 'refused' } as any
      return prev(method, payload, signal)
    })
    return { t, seen }
  }
  it('a photo Telegram refuses goes as a document', async () => {
    const { t, seen } = refusing((c) => c.method === 'sendPhoto')
    await t.bot.deliver('tall', { file: png })
    expect(seen).toEqual(['sendPhoto', 'sendDocument'])
    expect(last(t).payload.caption).toBe('tall')
  })
  it('a button Telegram refuses: the message still goes, link in the text', async () => {
    const { t, seen } = refusing((c) => !!c.payload?.reply_markup)
    await t.bot.deliver('Done', { link: 'http://localhost:5173/' })
    expect(seen).toEqual(['sendMessage+button', 'sendMessage'])
    expect(last(t).payload.text).toBe('Done\nhttp://localhost:5173/')
  })
  it('a file whose button is refused still arrives, then the link as its own message', async () => {
    const { t, seen } = refusing((c) => !!c.payload?.reply_markup)
    await t.bot.deliver('doc', { file: png, link: 'http://localhost:5173/' })
    expect(seen).toEqual(['sendPhoto+button', 'sendDocument+button', 'sendDocument', 'sendMessage'])
    expect(last(t).payload.text).toBe('http://localhost:5173/')
  })
  it('refused every way, or Telegram down: the send fails, so the caller finds out', async () => {
    const a = refusing((c) => c.method === 'sendDocument')
    await expect(a.t.bot.deliver('x', { file: pdf })).rejects.toThrow()
    const b = refusing((c) => c.method === 'sendPhoto', 500)
    await expect(b.t.bot.deliver('x', { file: png })).rejects.toThrow()
    expect(b.seen).toEqual(['sendPhoto']) // only a refusal falls back, not an outage
  })
})
