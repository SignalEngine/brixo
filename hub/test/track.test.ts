import { describe, it, expect } from 'vitest'
import { appendFileSync, mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { laneMinutes } from '../src/day.js'
import { addTurn, chatTurns } from '../src/turns.js'
import { checkinAnswer, checkinDue, folderAnswer, folderQuestion, folderOf, meetingSpans, scanTranscripts, trackTick, trackedMinutes } from '../src/track.js'
import { httpBot, ok } from './bot-http.js'
import { createStore } from '../src/store.js'
import { buildAsk, typedPrompt } from '../src/buildTime.js'
import { createEventsBetween } from '../src/calendar.js'
const R = homedir() // never a literal /root: the tests also run where the home folder is another path

const DAY = '2026-11-09' // London winter: UTC = London
const at = (hm: string) => `${DAY}T${hm}:00.000Z`
const NOW = at('16:00')

const line = (hm: string, cwd: string, text = 'do the thing', over: Record<string, unknown> = {}) =>
  JSON.stringify({ type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp: at(hm), cwd, uuid: `${hm}${cwd}${text}`, message: { content: text }, ...over }) + '\n'

const setup = () => {
  const root = mkdtempSync(join(tmpdir(), 'track-'))
  mkdirSync(join(root, 'p'))
  const file = join(root, 'p', 's.jsonl')
  const put = (data: string, mtime = '2026-11-09T17:00:00Z') => { appendFileSync(file, data); utimesSync(file, new Date(mtime), new Date(mtime)) }
  return { db: openDb(':memory:'), root, file, put }
}
const spans = (db: ReturnType<typeof openDb>) => db.prepare("SELECT key, start, end, source FROM tracked ORDER BY start").all() as { key: string; start: string; end: string; source: string }[]
const NORTHWIND = `${R}/oakfield-systems/app`

describe('folderOf', () => {
  it.each([
    [`${R}/oakfield-systems/x/y`, 'oakfield-systems'],
    [`${R}/brixo`, 'brixo'],
    ['/tmp/x', null], [`${R}`, null], [`${R}/wt-foo`, null], [`${R}/wt1`, null], [`${R}/kestrel/.worktrees/a`, null],
    [`${R}/foo-wt-bar`, null], [`${R}/lily-20261031-1458`, null], [`${R}/brixo-20261201-1005`, null], [undefined, null],
  ])('%s -> %s', (cwd, want) => expect(folderOf(cwd)).toBe(want))
})

describe('scanTranscripts', () => {
  it('counts his prompts and not builder, hook or tool lines', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND) + line('10:05', NORTHWIND, "Builder 'x' just ended its turn") + line('10:06', NORTHWIND, '<task-notification>x') + line('10:07', NORTHWIND, 'hi', { origin: { kind: 'peer' } }) + line('10:08', NORTHWIND, 'x', { isSidechain: true }))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toEqual([{ key: 'oakfield-systems', start: at('10:00'), end: at('10:10'), source: 'claude' }])
  })
  it('learns each session title and its folder, newest kept', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND, 'go', { sessionId: 's1' }) + JSON.stringify({ type: 'ai-title', aiTitle: 'Old name', sessionId: 's1' }) + '\n' + JSON.stringify({ type: 'ai-title', aiTitle: 'Northwind login fix', sessionId: 's1' }) + '\n')
    scanTranscripts(t.db, t.root, NOW)
    const v = JSON.parse((t.db.prepare("SELECT value FROM settings WHERE key = 'track_titles'").get() as { value: string }).value)
    expect(v).toEqual({ s: { s1: 'oakfield-systems' }, t: { s1: 'Northwind login fix' } })
  })
  it('the plan prefix list applies on top of humanText', () => {
    const t = setup()
    for (const [i, p] of ['[Artifact comment sent', '<command-name>x', 'Caveat: x', 'This session is being continued', '<system-reminder>x'].entries())
      t.put(line(`1${i}:00`, NORTHWIND, `  ${p}`))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toEqual([])
  })
  it('worktree, /tmp, bare /root and lily- cwds add nothing', () => {
    const t = setup()
    t.put([`${R}/wt-x`, '/tmp/a', `${R}`, `${R}/lily-20261031-1458`, `${R}/kestrel/.worktrees/q`].map((c, i) => line(`1${i}:00`, c)).join(''))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toEqual([])
  })
  it('joins prompts within 30 min of the last one; a lone prompt is 10 min', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND) + line('10:25', NORTHWIND) + line('10:50', NORTHWIND) + line('12:00', NORTHWIND) + line('11:00', `${R}/brixo`))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toEqual([
      { key: 'oakfield-systems', start: at('10:00'), end: at('11:00'), source: 'claude' },
      { key: 'brixo', start: at('11:00'), end: at('11:10'), source: 'claude' },
      { key: 'oakfield-systems', start: at('12:00'), end: at('12:10'), source: 'claude' },
    ])
  })
  it('a half-written last line is skipped now and read next scan', () => {
    const t = setup()
    const full = line('10:00', NORTHWIND), half = line('10:20', NORTHWIND)
    t.put(full + half.slice(0, 40))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toHaveLength(1)
    expect(spans(t.db)[0].end).toBe(at('10:10'))
    t.put(half.slice(40), '2026-11-09T18:00:00Z')
    scanTranscripts(t.db, t.root, at('17:00'))
    expect(spans(t.db)).toEqual([{ key: 'oakfield-systems', start: at('10:00'), end: at('10:30'), source: 'claude' }])
  })
  it('a second scan with no new bytes adds nothing, even for a touched file', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND))
    scanTranscripts(t.db, t.root, NOW)
    utimesSync(t.file, new Date('2026-11-09T18:00:00Z'), new Date('2026-11-09T18:00:00Z'))
    scanTranscripts(t.db, t.root, at('17:00'))
    expect(spans(t.db)).toHaveLength(1)
  })
  it('the first run only counts from 00:00 London today', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND, 'a', { timestamp: '2026-11-08T10:00:00.000Z' }) + line('10:00', NORTHWIND))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db).map((s) => s.start)).toEqual([at('10:00')])
  })
  it('a broken line does not stop the scan', () => {
    const t = setup()
    t.put('{"human" nope\n' + line('10:00', NORTHWIND))
    scanTranscripts(t.db, t.root, NOW)
    expect(spans(t.db)).toHaveLength(1)
  })
})

const addSpan = (db: ReturnType<typeof openDb>, source: string, key: string, a: string, b: string, label: string | null = null) =>
  db.prepare('INSERT INTO tracked (start, end, source, key, created_at, label) VALUES (?, ?, ?, ?, ?, ?)').run(at(a), at(b), source, key, NOW, label)
const addBlock = (db: ReturnType<typeof openDb>, a: string, b: string, lane = 'client', planned = 30) =>
  db.prepare("INSERT INTO blocks (side, lane, planned_min, started_at, ended_at, completed) VALUES ('work', ?, ?, ?, ?, 1)").run(lane, planned, at(a), at(b))

describe('trackedMinutes', () => {
  it('review focus 2: a 10:30-11:00 meeting over northwind prompts is 30 min, not 60', () => {
    const { db } = setup()
    addSpan(db, 'claude', 'oakfield-systems', '10:30', '11:00'); addSpan(db, 'meeting', 'ev1', '10:30', '11:00', 'Northwind kickoff')
    expect(trackedMinutes(db, DAY)).toEqual({ client: 30, own: 0, life: 0, byLabel: { 'Northwind kickoff': 30 } })
  })
  it('review focus 3: answering "Don\'t count" removes the folder\'s time from the totals', () => {
    const { db } = setup()
    addSpan(db, 'claude', 'newthing', '10:00', '12:00')
    expect(trackedMinutes(db, DAY).client).toBe(0)
    db.prepare("INSERT INTO settings (key, value) VALUES ('track_folders', ?)").run(JSON.stringify({ newthing: { lane: 'client', label: 'Other client' } }))
    expect(trackedMinutes(db, DAY).client).toBe(120)
    db.prepare("UPDATE settings SET value = ? WHERE key = 'track_folders'").run(JSON.stringify({ newthing: { lane: 'skip', label: '' } }))
    expect(trackedMinutes(db, DAY)).toMatchObject({ client: 0, own: 0, life: 0 })
  })
  it('a block and a session at the same time count once, as the block', () => {
    const { db } = setup()
    addBlock(db, '10:00', '10:30'); addSpan(db, 'claude', 'oakfield-systems', '10:00', '10:30')
    expect(trackedMinutes(db, DAY).client).toBe(0)
    expect(laneMinutes(db, DAY).client).toBe(30)
  })
  it('check-in answers map to lane and label', () => {
    const { db } = setup()
    addSpan(db, 'checkin', 'life', '09:00', '09:30'); addSpan(db, 'checkin', 'client', '09:30', '10:00')
    expect(trackedMinutes(db, DAY)).toEqual({ client: 30, own: 0, life: 30, byLabel: { Break: 30, 'Other client': 30 } })
  })
})

const ev = (id: string, over: Record<string, unknown> = {}) => ({ id, title: `Meet ${id}`, start: at('10:30'), end: at('11:00'), allDay: false, attendees: 1, ...over })

describe('meetingSpans', () => {
  it('an event with another person becomes a span; solo, all-day and cancelled do not', () => {
    const { db } = setup()
    meetingSpans(db, [ev('a'), ev('solo', { attendees: 0 }), ev('none', { attendees: undefined }), ev('day', { allDay: true, start: DAY, end: '2026-11-10' }), ev('x', { cancelled: true })], NOW)
    expect(spans(db)).toEqual([{ key: 'a', start: at('10:30'), end: at('11:00'), source: 'meeting' }])
    expect(trackedMinutes(db, DAY).byLabel).toEqual({ 'Meet a': 30 })
  })
  it('a solo event counts as a meeting when Teams or Zoom was open on the PC during it', () => {
    const { db } = setup()
    addSpan(db, 'pc', 'ms-teams', '10:40', '10:42')
    addSpan(db, 'pc', 'zoom', '12:10', '12:11')
    addSpan(db, 'pc', 'chrome:gmail', '13:10', '13:20')
    meetingSpans(db, [ev('call', { attendees: 0 }), ev('z', { attendees: undefined, start: at('12:00'), end: at('12:30') }), ev('mail', { attendees: 0, start: at('13:00'), end: at('13:30') })], NOW)
    expect(spans(db).filter((s: { source: string }) => s.source === 'meeting').map((s: { key: string }) => s.key)).toEqual(['call', 'z'])
  })
  it('counts only the part before now', () => {
    const { db } = setup()
    meetingSpans(db, [ev('a')], at('10:40'))
    expect(spans(db)[0].end).toBe(at('10:40'))
    meetingSpans(db, [ev('a')], at('11:30'))
    expect(spans(db)[0].end).toBe(at('11:00'))
  })
  it('a moved event updates its span; one gone from the read loses it', () => {
    const { db } = setup()
    meetingSpans(db, [ev('a'), ev('b', { start: at('12:00'), end: at('12:30') })], NOW)
    meetingSpans(db, [ev('a', { start: at('11:00'), end: at('11:30'), title: 'Moved' })], NOW)
    expect(spans(db)).toEqual([{ key: 'a', start: at('11:00'), end: at('11:30'), source: 'meeting' }])
  })
  it('an event that turns cancelled loses its span', () => {
    const { db } = setup()
    meetingSpans(db, [ev('a')], NOW)
    meetingSpans(db, [ev('a', { cancelled: true })], NOW)
    expect(spans(db)).toEqual([])
  })
})

describe('check-in', () => {
  const scanned = (db: ReturnType<typeof openDb>, hm: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('track_scan_last', ?)").run(at(hm))

  it('never asks once PC tracking has synced', () => {
    const { db } = setup()
    scanned(db, '11:00')
    db.prepare("INSERT INTO settings (key, value) VALUES ('pc_last_sync', ?)").run(at('10:55'))
    expect(checkinDue(db, at('11:02'))).toBeNull()
  })
  it('one push per window', () => {
    const { db } = setup()
    scanned(db, '11:00')
    expect(checkinDue(db, at('11:00'))).not.toBeNull()
    expect(checkinDue(db, at('11:05'))).toBeNull()
  })
  it('review focus 5: a fully covered window, or under 30 min unseen, asks nothing', () => {
    const { db } = setup()
    addSpan(db, 'claude', 'brixo', '09:00', '10:35'); scanned(db, '11:00')
    expect(checkinDue(db, at('11:00'))).toBeNull() // 25 min unseen
    const d2 = setup().db
    addBlock(d2, '13:00', '14:00'); addSpan(d2, 'meeting', 'm', '14:00', '15:00', 'M')
    scanned(d2, '15:00')
    expect(checkinDue(d2, at('15:00'))).toBeNull()
  })
  it('not at weekends, outside the 30 min after a window, or before a scan since the window ended', () => {
    const { db } = setup()
    scanned(db, '10:50')
    expect(checkinDue(db, at('11:00'))).toBeNull() // last scan was before 11:00
    scanned(db, '11:40')
    expect(checkinDue(db, at('11:40'))).toBeNull() // 40 min late
    expect(checkinDue(db, '2026-11-08T11:00:00.000Z')).toBeNull() // Sunday
    expect(checkinDue(db, at('12:00'))).toBeNull() // not a window end
  })
  it('no answer records nothing', () => {
    const { db } = setup()
    scanned(db, '11:00'); checkinDue(db, at('11:00'))
    expect(spans(db)).toEqual([])
  })
})

describe('folder question', () => {
  it('answers write the mapping and re-file past time', () => {
    const { db } = setup()
    addSpan(db, 'claude', 'newthing', '10:00', '10:40'); addSpan(db, 'claude', 'second', '11:00', '11:30')
    folderQuestion(db, NOW); folderQuestion(db, NOW)
    expect(folderAnswer(db, 'client', 0)).toBe('Got it: newthing counts as Other client.')
    expect(folderAnswer(db, 'skip', 1)).toBe('Got it: second will not be counted.')
    expect(trackedMinutes(db, DAY)).toMatchObject({ client: 40, own: 0, byLabel: { 'Other client': 40 } })
    expect(folderQuestion(db, NOW)).toBeNull()
  })
})

describe('trackTick and app parity', () => {
  it('scans, then sends the check-in and a folder question', async () => {
    const t = setup()
    t.put(line('09:00', NORTHWIND) + line('09:30', `${R}/brandnew`) + line('09:45', `${R}/brandnew`) + line('10:00', `${R}/brandnew`), '2026-11-09T11:00:00Z')
    const sent: { text: string; keys: { text: string; data: string }[] }[] = []
    await trackTick(t.db, at('11:02'), t.root, async (text, keys) => void sent.push({ text, keys }))
    expect(sent.map((s) => s.text.split(' ').slice(0, 3).join(' '))).toEqual(['⏱ 09:00–11:00: about', 'I see time'])
    await trackTick(t.db, at('11:05'), t.root, async (text, keys) => void sent.push({ text, keys }))
    expect(sent).toHaveLength(2)
  })
  it('the check-in is a normal Lily turn with keys; an app tap on a stored key runs the same handler', async () => {
    const t = httpBot(() => ok())
    const db = t.store.db
    db.prepare("INSERT INTO settings (key, value) VALUES ('track_scan_last', ?)").run(at('11:00'))
    const c = checkinDue(db, at('11:00'))!
    await t.bot.push(c.text, c.keys)
    const turn = chatTurns(db).at(-1)!
    expect(turn).toMatchObject({ source: 'push', who: 'lily', text: c.text, keys: c.keys })
    const app = createApi(db, { chatKey: (d) => t.bot.chatKey(d) })
    const res = await app.request('/api/chat/key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ turnId: turn.id, data: 'tk:own:261109:0900' }) })
    expect(res.status).toBe(200)
    expect(spans(db)).toEqual([{ key: 'own', start: at('09:00'), end: at('11:00'), source: 'checkin' }])
    expect(chatTurns(db).at(-1)!.text).toBe('Got it: 2 h as Own project.')
    expect(t.http).toHaveLength(1) // only the push itself; the app tap makes no Telegram call
  })
  it('a Telegram tap runs the check-in and folder handlers', async () => {
    const t = httpBot(() => ok())
    const db = t.store.db
    db.prepare("INSERT INTO settings (key, value) VALUES ('track_scan_last', ?)").run(at('11:00'))
    checkinDue(db, at('11:00'))
    const tap = (data: string) => t.bot.handleUpdate({ update_id: 1, callback_query: { id: 'x', chat_instance: 'x', from: { id: 4242, is_bot: false, first_name: 'J' }, message: { message_id: 1, date: 0, chat: { id: 4242, type: 'private' }, text: '' }, data } } as never)
    await tap('tk:life:261109:0900')
    expect(t.http.some((h) => h.method === 'sendMessage' && /Got it: 2 h as Break\./.test(h.payload.text))).toBe(true)
    addSpan(db, 'claude', 'newthing', '12:00', '12:30'); folderQuestion(db, NOW)
    await tap('tf:own:0')
    expect(t.http.some((h) => h.method === 'sendMessage' && /Got it: newthing counts as Own project\./.test(h.payload.text))).toBe(true)
  })
})

describe('review round 1', () => {
  const human = { type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp: at('10:00'), message: { content: 'x' } }


  it('P2-3: a meeting inside a completed block counts once, as the block', () => {
    const { db } = setup()
    addBlock(db, '10:00', '11:00', 'client', 60); addSpan(db, 'meeting', 'm', '10:00', '11:00', 'M')
    expect(trackedMinutes(db, DAY).client).toBe(0)
    expect(laneMinutes(db, DAY).client).toBe(60) // the block's 60 min, once
  })
  it.each(["Build 'x' just ended", "Builder 'x' is done", 'Stack update from the master stack session: x', 'From commentor: hi', 'Another Claude session sent a message:\n<agent-message', 'fleet-pulse: you said WAITING', 'Stop hook feedback: x'])('P2-4: %s is not him typing', (content) => {
    expect(typedPrompt({ ...human, message: { content } })).toBeNull()
    expect(typedPrompt({ ...human, message: { content: [{ type: 'text', text: content }] } })).toBeNull()
  })
  it('P2-5: an old file touched later adds no old spans, on any scan', () => {
    const t = setup()
    t.put(line('10:00', NORTHWIND, 'now'), '2026-11-09T17:00:00Z')
    scanTranscripts(t.db, t.root, NOW)
    const old = join(t.root, 'p', 'old.jsonl')
    writeFileSync(old, line('10:00', NORTHWIND, 'old', { timestamp: '2026-11-03T10:00:00.000Z' }))
    utimesSync(old, new Date('2026-11-09T18:00:00Z'), new Date('2026-11-09T18:00:00Z'))
    scanTranscripts(t.db, t.root, at('17:30'))
    expect(spans(t.db).map((x) => x.start)).toEqual([at('10:00')])
  })
  it('P2-6: no meeting time when he declined; rooms do not count as people', async () => {
    const items = [
      { id: 'd', summary: 'Declined', start: { dateTime: at('10:00') }, end: { dateTime: at('11:00') }, attendees: [{ self: true, responseStatus: 'declined' }, { email: 'a@b.c' }] },
      { id: 'r', summary: 'Room only', start: { dateTime: at('10:00') }, end: { dateTime: at('11:00') }, attendees: [{ self: true }, { resource: true }] },
      { id: 'p', summary: 'Real', start: { dateTime: at('10:00') }, end: { dateTime: at('11:00') }, attendees: [{ self: true, responseStatus: 'accepted' }, { resource: true }, { email: 'a@b.c' }] },
    ]
    const get = createEventsBetween({ token: async () => 't', hasScope: () => true, fetch: (async () => new Response(JSON.stringify({ items }))) as never })
    const events = (await get(at('00:00'), at('23:00')))!
    expect(events.map((e) => [e.id, e.attendees])).toEqual([['d', 0], ['r', 0], ['p', 1]])
    const { db } = setup(); meetingSpans(db, events, NOW)
    expect(spans(db).map((x) => x.key)).toEqual(['p'])
  })
  it('P3-7: a scan reads in chunks of at most the cap but reaches the end in one scan, still stopping before a partial line', () => {
    const t = setup()
    const l = (hm: string) => line(hm, NORTHWIND)
    const cap = l('10:00').length * 2 + 10 // two whole lines and a bit
    t.put(l('10:00') + l('11:00') + l('12:00') + l('13:00').slice(0, 30), '2026-11-09T15:00:00Z')
    scanTranscripts(t.db, t.root, NOW, cap)
    expect(spans(t.db).map((x) => x.start)).toEqual([at('10:00'), at('11:00'), at('12:00')])
    scanTranscripts(t.db, t.root, at('16:10'), cap)
    expect(spans(t.db).map((x) => x.start)).toEqual([at('10:00'), at('11:00'), at('12:00')])
    t.put(l('13:00').slice(30), '2026-11-09T17:00:00Z')
    scanTranscripts(t.db, t.root, at('16:20'), cap)
    expect(spans(t.db)).toHaveLength(4)
  })
  it('P3-8: the folder question waits for 09:00-18:00 Mon-Fri and claims nothing outside', () => {
    const { db } = setup()
    addSpan(db, 'claude', 'newthing', '10:00', '10:40')
    expect(folderQuestion(db, at('18:00'))).toBeNull()
    expect(folderQuestion(db, at('08:30'))).toBeNull()
    expect(folderQuestion(db, at('17:59'))).not.toBeNull()
    const w = setup().db
    w.prepare('INSERT INTO tracked (start, end, source, key, created_at) VALUES (?, ?, ?, ?, ?)').run('2026-11-08T10:00:00.000Z', '2026-11-08T10:40:00.000Z', 'claude', 'newthing', NOW)
    expect(folderQuestion(w, '2026-11-08T12:00:00.000Z')).toBeNull() // Sunday
    expect(JSON.parse((w.prepare("SELECT value FROM settings WHERE key = 'track_asked'").get() as { value: string } | undefined)?.value ?? '[]')).toEqual([])
  })
})
