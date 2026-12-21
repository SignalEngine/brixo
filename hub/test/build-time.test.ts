import { describe, it, expect } from 'vitest'
import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { laneMinutes, localDay } from '../src/day.js'
import { buildAsk, buildAskTick, estimate, laneOf, scanPrompts, typedPrompt } from '../src/buildTime.js'
import { saveProposals, runProposal, ALREADY_DONE } from '../src/proposals.js'
import { logPastBlock, runningBlock, startBlock } from '../src/blocks.js'
import { removeEntry, resolveEntries } from '../src/ingest.js'
const R = homedir() // never a literal /root: the tests also run where the home folder is another path

const MIN = 60_000
const T = Date.parse('2026-10-30T09:00:00.000Z')
const iso = (ms: number) => new Date(ms).toISOString()
const typed = { type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, timestamp: iso(T), uuid: 'u1', message: { content: 'x' } }

describe('typedPrompt', () => {
  it.each([
    ['builder brief', '<pasted_content id="a1"> You are the BUILDER.'],
    ['Lily brief', 'Robin asked for this by voice or chat through Life Hub'],
  ])('%s marked human -> null', (_n, content) => {
    expect(typedPrompt({ ...typed, message: { content } })).toBeNull()
    expect(typedPrompt({ ...typed, message: { content: [{ type: 'text', text: content }] } })).toBeNull()
  })
  it('stack hooks that prompt a session are not him typing; his own words before a pasted notice are', () => {
    for (const content of ["Builder 'build-h2' just ended its turn (event-driven)", 'You ended your last turn with WAITING 20 min ago']) expect(typedPrompt({ ...typed, message: { content } })).toBeNull()
    expect(typedPrompt({ ...typed, message: { content: "done that. Builder 'x' just ended its turn" } })).toBe(T)
  })

  it('typed and queued human prompts give the timestamp', () => {
    expect(typedPrompt(typed)).toBe(T)
    expect(typedPrompt({ ...typed, message: { content: [{ type: 'text', text: 'x' }] } })).toBe(T)
  })
  it.each([
    ['task-notification', { origin: { kind: 'task-notification' } }],
    ['plugin', { origin: { kind: 'plugin' } }],
    ['no origin', { origin: undefined }],
    ['sdk-cli entrypoint', { entrypoint: 'sdk-cli' }],
    ['sidechain', { isSidechain: true }],
    ['meta', { isMeta: true }],
    ['compact summary', { isCompactSummary: true }],
    ['tool result', { message: { content: [{ type: 'tool_result', content: 'x' }] } }],
    ['assistant', { type: 'assistant' }],
    ['bad timestamp', { timestamp: 'nope' }],
  ])('%s -> null', (_n, over) => expect(typedPrompt({ ...typed, ...over })).toBeNull())
  it.each([null, undefined, 'str', 5, []])('garbage %j -> null', (g) => expect(typedPrompt(g)).toBeNull())
})

describe('estimate', () => {
  const p = (min: number, lane: 'client' | 'own' = 'own') => ({ ms: T + min * MIN, lane })
  it('one prompt is 10 minutes', () => expect(estimate([p(0)], [])).toEqual({ client: 0, own: 10 }))
  it('two prompts 5 minutes apart are 15', () => expect(estimate([p(0), p(5)], [])).toEqual({ client: 0, own: 15 }))
  it('client and own in the same minutes split; total equals the clock', () => {
    expect(estimate([p(0, 'client'), p(0, 'own')], [])).toEqual({ client: 5, own: 5 })
    expect(estimate([p(0, 'client'), p(0, 'own'), p(10, 'own')], [])).toEqual({ client: 5, own: 15 })
  })
  it('a covered range removes its minutes', () => {
    expect(estimate([p(0), p(10)], [[T, T + 10 * MIN]])).toEqual({ client: 0, own: 10 })
    expect(estimate([p(0)], [[T - MIN, T + 20 * MIN]])).toEqual({ client: 0, own: 0 })
  })
  it('rounds each lane to the nearest 5', () => expect(estimate([p(0), p(2)], [])).toEqual({ client: 0, own: 10 })) // 12 -> 10
})

const root = () => mkdtempSync(join(tmpdir(), 'bt-'))
const write = (r: string, dir: string, file: string, lines: (object | string)[]) => {
  mkdirSync(join(r, dir), { recursive: true })
  writeFileSync(join(r, dir, file), lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n') + '\n')
  return join(r, dir, file)
}

describe('scanPrompts / laneOf', () => {
  it('a file older than fromMs is not read; prompts outside the window are dropped', async () => {
    const r = root()
    const f = write(r, '-root-brixo', 'old.jsonl', [typed])
    utimesSync(f, new Date(T - 3_600_000), new Date(T - 3_600_000))
    expect(await scanPrompts(r, T - MIN, T + 60 * MIN)).toEqual([])
    write(r, '-root-brixo', 'new.jsonl', [{ ...typed, uuid: 'late', timestamp: iso(T + 90 * MIN) }])
    expect(await scanPrompts(r, T - MIN, T + 60 * MIN)).toEqual([])
  })
  it('2 days of automatic lines count zero', async () => {
    const r = root()
    const auto = (kind: string | undefined, i: number) => ({ ...typed, uuid: `a${i}`, origin: kind ? { kind } : undefined, timestamp: iso(T + i * 5 * MIN) })
    write(r, '-root-brixo', 'auto.jsonl', Array.from({ length: 576 }, (_, i) => auto(i % 2 ? 'task-notification' : undefined, i)))
    const got = await scanPrompts(r, T - MIN, T + 3 * 86_400_000)
    expect(got).toEqual([])
    expect(estimate(got, [])).toEqual({ client: 0, own: 0 })
  })
})

const NOW = '2026-10-30T22:31:00.000Z' // London = UTC on this date
const DAY = localDay(NOW)
const typedAt = (r: string, dir: string, file: string, startMin: number, n: number) =>
  write(r, dir, file, Array.from({ length: n }, (_, i) => ({ ...typed, uuid: `${file}${i}`, timestamp: iso(Date.parse('2026-10-30T10:00:00Z') + (startMin + i * 10) * MIN) })))

describe('buildAsk', () => {
  it('N1: never offers time from a "Don\'t count" or not-yet-answered folder (it would be counted again once answered)', async () => {
    const s = createStore(openDb(':memory:'))
    const r = root()
    const at = (dir: string, cwd: string, file: string) =>
      write(r, dir, file, Array.from({ length: 4 }, (_, i) => ({ ...typed, cwd, uuid: `${file}${i}`, timestamp: iso(Date.parse('2026-10-30T10:00:00Z') + i * 10 * MIN) })))
    at('-root-forex-trading', `${R}/forex-trading`, 'f.jsonl')
    at('-root-kestrel', `${R}/kestrel`, 'i.jsonl')
    s.setSetting('track_folders', JSON.stringify({ 'forex-trading': { lane: 'skip', label: 'forex' } }))
    expect(await buildAsk(s, NOW, r)).toBeNull()
    s.setSetting('track_folders', JSON.stringify({ 'forex-trading': { lane: 'skip', label: 'forex' }, kestrel: { lane: 'own', label: 'Own project' } }))
    expect((await buildAsk(s, NOW, r))!.text).toBe("Looks like 40m own you didn't time. Add it?")
  })
})

describe('buildAskTick', () => {
  const setup = () => {
    const s = createStore(openDb(':memory:'))
    const r = root()
    typedAt(r, '-root-brixo', 'o.jsonl', 0, 3)
    const sent: { text: string; keys?: { text: string; data: string }[] }[] = []
    const send = async (text: string, keys?: { text: string; data: string }[]) => { sent.push({ text, keys }) }
    return { s, r, sent, send }
  }
  const ok = async () => {}
  it('before build_ask_time sends nothing and does not spend the day', async () => {
    const { s, r, sent, send } = setup()
    await buildAskTick(s, '2026-10-30T22:29:00.000Z', send, ok, r)
    expect(sent).toEqual([])
    expect(s.getSetting('build_ask_day', '')).toBe('')
  })
  it('after the time sends once across two ticks, with a p:<id> button and a stored ask', async () => {
    const { s, r, sent, send } = setup()
    await buildAskTick(s, NOW, send, ok, r)
    await buildAskTick(s, '2026-10-30T22:31:30.000Z', send, ok, r)
    expect(sent).toHaveLength(1)
    expect(sent[0].keys).toEqual([{ text: 'Add 30m Own', data: expect.stringMatching(/^p:\d+$/) }])
    expect(JSON.parse(s.getSetting('build_ask', ''))).toMatchObject({ day: DAY, ids: [expect.any(Number)] })
  })
  it('a null ask sends nothing, and the day is still spent', async () => {
    const s = createStore(openDb(':memory:'))
    const sent: unknown[] = []
    await buildAskTick(s, NOW, async (t) => { sent.push(t) }, ok, root())
    expect(sent).toEqual([])
    expect(s.getSetting('build_ask_day', '')).toBe(DAY)
  })
  it('a refused alert the send waits on retries in 15 min', async () => {
    const { s, r } = setup()
    const send = async (_t: string, _k: unknown, alert?: (t: string) => Promise<unknown>) => { await alert?.('x') }
    await expect(buildAskTick(s, NOW, send, () => Promise.reject(new Error('ntfy down')), r)).rejects.toThrow('ntfy down')
    expect(s.getSetting('build_ask_day', '')).toBe('')
    expect(s.getSetting('build_ask_retry', '')).not.toBe('')
  })
  it('uses the build_ask_time setting', async () => {
    const { s, r, sent, send } = setup()
    s.setSetting('build_ask_time', '23:00')
    await buildAskTick(s, NOW, send, ok, r)
    expect(sent).toEqual([])
  })
})

describe('worked proposal', () => {
  it('runs once, adds to the lane, second run is ALREADY_DONE', () => {
    const s = createStore(openDb(':memory:'))
    const [ref] = saveProposals(s, [{ type: 'worked', minutes: 90, lane: 'own' }], NOW)
    const a = runProposal(s, ref.id, NOW)
    expect(a).toMatchObject({ status: 'ok', reply: 'Added 1h 30m to Own.', entryKeys: [expect.stringMatching(/^block:\d+$/)] })
    expect(laneMinutes(s.db, DAY).own).toBe(90)
    expect(runProposal(s, ref.id, NOW)).toEqual({ status: 'done', reply: ALREADY_DONE })
    expect(laneMinutes(s.db, DAY).own).toBe(90)
  })
  it('/api/buildtime lists open proposals only: empty with no ask, drops a run one, ignores yesterday', async () => {
    const db = openDb(':memory:')
    const s = createStore(db)
    const app = createApi(db)
    const get = async () => (await app.request('/api/buildtime')).json()
    expect(await get()).toEqual({ text: null, proposals: [] })
    const now = new Date().toISOString()
    const refs = saveProposals(s, [{ type: 'worked', minutes: 30, lane: 'client' }, { type: 'worked', minutes: 20, lane: 'own' }], now)
    s.setSetting('build_ask', JSON.stringify({ day: localDay(now), text: 'T', ids: refs.map((r) => r.id) }))
    expect(await get()).toEqual({ text: 'T', proposals: refs })
    runProposal(s, refs[0].id, now)
    expect((await get()).proposals).toEqual([refs[1]])
    const old = saveProposals(s, [{ type: 'worked', minutes: 15, lane: 'own' }], new Date(Date.parse(now) - 25 * 3_600_000).toISOString())
    s.setSetting('build_ask', JSON.stringify({ day: localDay(now), text: 'T', ids: [refs[1].id, old[0].id] }))
    expect((await get()).proposals).toEqual([refs[1]]) // the 25 h old one has expired
    s.setSetting('build_ask', JSON.stringify({ day: '2020-01-01', text: 'T', ids: [refs[1].id] }))
    expect(await get()).toEqual({ text: null, proposals: [] })
  })
})

describe('scanPrompts automated dirs', () => {
  it('counts a human prompt in a project dir, not in a builder worktree or temp dir', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bt-auto-'))
    const enc = R.replace(/\//g, '-') // the encoded home folder, as Claude names its project folders
    for (const d of ['-srv-brixo', `${enc}-wt-some-build`, '-tmp-claude-0-x']) {
      mkdirSync(join(root, d))
      writeFileSync(join(root, d, 's.jsonl'), JSON.stringify({ ...typed, uuid: d }) + '\n')
    }
    const got = await scanPrompts(root, T - 1000, T + 1000)
    expect(got).toEqual([{ ms: T, lane: 'own' }])
  })
})

const rootWith = () => {
  const dir = mkdtempSync(join(tmpdir(), 'bt-with-')); mkdirSync(join(dir, '-root-x'))
  writeFileSync(join(dir, '-root-x', 's.jsonl'), [0, 1, 2].map((i) => JSON.stringify({ ...typed, uuid: `w${i}`, timestamp: iso(T + i * 10 * MIN) })).join('\n') + '\n')
  return dir
}

describe('review fixes', () => {
  const fresh = () => createStore(openDb(':memory:'))
  it('an ask that could not be sent retries after 15 min, not on the next tick, and not never', async () => {
    const s = fresh(); const r = rootWith(); const seen: string[] = []
    const fail = async () => { throw new Error('telegram down') }
    await expect(buildAskTick(s, NOW, fail, async () => {}, r)).rejects.toThrow('telegram down')
    const send = async (t: string) => { seen.push(t) }
    await buildAskTick(s, new Date(Date.parse(NOW) + 60_000).toISOString(), send, async () => {}, r)
    expect(seen).toHaveLength(0)
    await buildAskTick(s, new Date(Date.parse(NOW) + 16 * 60_000).toISOString(), send, async () => {}, r)
    expect(seen).toHaveLength(1)
  })
  it('a worked proposal tapped next morning counts on the day it was worked', () => {
    const s = fresh()
    const [ref] = saveProposals(s, [{ type: 'worked', minutes: 60, lane: 'own', endAt: '2026-10-30T21:30:00.000Z' }], '2026-10-30T21:30:00.000Z')
    expect(runProposal(s, ref.id, '2026-10-31T07:00:00.000Z').status).toBe('ok')
    expect(laneMinutes(s.db, '2026-10-30').own).toBe(60)
    expect(laneMinutes(s.db, '2026-10-31').own).toBe(0)
  })
  it('estimates over 600 minutes are capped so the tap cannot throw', async () => {
    const s = fresh(); const dir = mkdtempSync(join(tmpdir(), 'bt-cap-')); mkdirSync(join(dir, '-root-x'))
    const start = Date.parse('2026-10-30T00:30:00.000Z')
    const lines = Array.from({ length: 70 }, (_, i) => JSON.stringify({ ...typed, uuid: `c${i}`, timestamp: iso(start + i * 600_000) }))
    writeFileSync(join(dir, '-root-x', 's.jsonl'), lines.join('\n') + '\n')
    const ask = await buildAsk(s, '2026-10-30T23:00:00.000Z', dir)
    expect(runProposal(s, ask!.refs[0].id, '2026-10-30T23:01:00.000Z').status).toBe('ok')
    expect(laneMinutes(s.db, '2026-10-30').own).toBe(600)
  })
  it('undo cannot remove a running block; a reply can resolve and remove logged time', () => {
    const s = fresh()
    const running = startBlock(s.db, { side: 'work', lane: 'own' }, NOW)
    expect(removeEntry(s, `block:${running.id}`, NOW)).toBe(false)
    expect(runningBlock(s.db)?.id).toBe(running.id)
    expect(resolveEntries(s, [`block:${running.id}`])).toEqual([])
    const past = logPastBlock(s.db, { side: 'work', lane: 'client', minutes: 90 }, NOW)
    expect(resolveEntries(s, [`block:${past.id}`])).toEqual([{ key: `block:${past.id}`, label: 'Time: 1h 30m on Client' }])
  })
})

