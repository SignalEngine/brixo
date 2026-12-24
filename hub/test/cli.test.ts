import { serve } from '@hono/node-server'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { formatTasks, formatToday, installEngineer, parseArgs, run, type ApiTask, type ApiToday } from '../src/cli.js'
import { openDb } from '../src/db.js'

describe('parseArgs', () => {
  it('event: all-day, timed, and refusals', () => {
    expect(parseArgs(['event', 'Northwind: on site', '--date', '2026-11-18'])).toEqual({ cmd: 'event', title: 'Northwind: on site', date: '2026-11-18' })
    expect(parseArgs(['event', 'David catch-up', '--date', '2026-11-11', '--time', '10:00', '--minutes', '30', '--notes', 'Teams'])).toEqual({ cmd: 'event', title: 'David catch-up', date: '2026-11-11', time: '10:00', minutes: 30, notes: 'Teams' })
    for (const a of [['event', 'x'], ['event', '--date', '2026-11-18'], ['event', 'x', '--date', '18/11'], ['event', 'x', '--date', '2026-11-18', '--time', '9am'], ['event', 'x', '--date', '2026-11-18', '--minutes', '30'], ['event', 'x', '--date', '2026-11-18', '--attendee', 'a@b.c']])
      expect(parseArgs(a)).toHaveProperty('usage')
  })
  it('help, no args', () => {
    expect(parseArgs([])).toEqual({ cmd: 'help' })
    expect(parseArgs(['help'])).toEqual({ cmd: 'help' })
  })
  it('today, tasks', () => {
    expect(parseArgs(['today'])).toEqual({ cmd: 'today' })
    expect(parseArgs(['tasks'])).toEqual({ cmd: 'tasks', side: null })
    expect(parseArgs(['tasks', 'life'])).toEqual({ cmd: 'tasks', side: 'life' })
    expect(parseArgs(['tasks', 'home'])).toHaveProperty('usage')
  })
  it('add: defaults to work own; flags', () => {
    expect(parseArgs(['add', 'Fix it'])).toEqual({ cmd: 'add', title: 'Fix it', side: 'work', lane: 'own', guess: null, important: false })
    expect(parseArgs(['add', 'Invoice', '--work', 'client', '--guess', '15'])).toEqual({ cmd: 'add', title: 'Invoice', side: 'work', lane: 'client', guess: 15, important: false })
    expect(parseArgs(['add', 'Buy milk', '--life'])).toEqual({ cmd: 'add', title: 'Buy milk', side: 'life', lane: null, guess: null, important: false })
    for (const bad of [['add'], ['add', ' '], ['add', 'x', '--work'], ['add', 'x', '--work', 'both'], ['add', 'x', '--guess', '0'], ['add', 'x', '--guess', 'abc'], ['add', 'x', '--bogus'], ['add', 'x', 'y']]) {
      expect(parseArgs(bad), bad.join(' ')).toHaveProperty('usage')
    }
  })
  it('done / drop need a positive integer id', () => {
    expect(parseArgs(['done', '12'])).toEqual({ cmd: 'done', id: 12 })
    expect(parseArgs(['drop', '3'])).toEqual({ cmd: 'drop', id: 3 })
    for (const id of ['abc', '0', '-1', '1.5', '1e2', '']) {
      expect(parseArgs(['done', id])).toHaveProperty('usage')
      expect(parseArgs(['drop', id])).toHaveProperty('usage')
    }
    expect(parseArgs(['done'])).toHaveProperty('usage')
    expect(parseArgs(['done', '1', '2'])).toHaveProperty('usage')
  })
  it('note defaults to life', () => {
    expect(parseArgs(['note', 'hello'])).toEqual({ cmd: 'note', text: 'hello', side: 'life' })
    expect(parseArgs(['note', 'hello', '--work'])).toEqual({ cmd: 'note', text: 'hello', side: 'work' })
    expect(parseArgs(['note'])).toHaveProperty('usage')
    expect(parseArgs(['add', '--', '--draft notes'])).toMatchObject({ cmd: 'add', title: '--draft notes' })
  })
  it('remind needs --at in YYYY-MM-DD HH:MM', () => {
    expect(parseArgs(['remind', 'call mum', '--at', '2026-11-01 09:00'])).toEqual({ cmd: 'remind', text: 'call mum', at: '2026-11-01 09:00', side: 'life' })
    expect(parseArgs(['remind', 'x', '--at', '2026-11-01 09:00', '--work'])).toMatchObject({ side: 'work' })
    expect(parseArgs(['remind', 'x'])).toHaveProperty('usage')
    expect(parseArgs(['remind', 'x', '--at'])).toHaveProperty('usage')
    expect(parseArgs(['remind', 'x', '--at', 'tomorrow'])).toHaveProperty('usage')
    expect(parseArgs(['remind', 'x', '--at', '2026-11-01 09:00', '--guess', '5'])).toHaveProperty('usage')
  })
  it('energy', () => {
    expect(parseArgs(['energy', 'low'])).toEqual({ cmd: 'energy', level: 'low' })
    expect(parseArgs(['energy', 'medium'])).toHaveProperty('usage')
    expect(parseArgs(['energy'])).toHaveProperty('usage')
  })
  it('unknown command', () => expect(parseArgs(['frobnicate'])).toHaveProperty('usage'))
})

const task = (o: Partial<ApiTask>): ApiTask => ({ id: 1, title: 'T', side: 'work', lane: 'own', estMinutes: null, pinned: false, parentId: null, parentTitle: null, ...o })

describe('formatTasks', () => {
  it('tags, pinned, guess; steps indented under their parent', () => {
    const out = formatTasks([
      task({ id: 1, title: 'Invoice', lane: 'client', estMinutes: 15, pinned: true }),
      task({ id: 2, title: 'Milk', side: 'life', lane: null }),
      task({ id: 5, title: 'Draft', parentId: 4, parentTitle: 'Write post' }),
      task({ id: 6, title: 'Edit', parentId: 4, parentTitle: 'Write post', estMinutes: 10 }),
    ])
    expect(out.split('\n')).toEqual([
      '#1 [work/client] Invoice (pinned) ~15m',
      '#2 [life] Milk',
      '#4 [work/own] Write post',
      '  #5 [work/own] Draft',
      '  #6 [work/own] Edit ~10m',
    ])
  })
  it('empty', () => expect(formatTasks([])).toBe('No open tasks.'))
})

describe('formatToday', () => {
  const base = { lanes: { client: 90, own: 30 }, targets: { client: 240, own: 120 }, kcalToday: 0, energy: null, tasks: [], reminders: [] }
  it('one screen from fixture JSON', () => {
    const work: ApiToday = { ...base, side: 'work', tasks: [task({ id: 7, title: 'Pitch', lane: 'client', pinned: true })], reminders: [1, 2, 3, 4].map((n) => ({ text: `r${n}`, at: `2026-11-0${n} 09:00`, repeat: null, repeatSpec: null })) }
    const life: ApiToday = { ...base, side: 'life', kcalToday: 1234.4, kcalTarget: { target: 2100 }, reminders: [{ text: 'gym', at: null, repeat: 'Weekdays', repeatSpec: { time: '07:00' } }] }
    const out = formatToday(work, life)
    expect(out).toContain('Work: client 90/240 min, own 30/120 min')
    expect(out).toContain('Life: 1234 / 2100 kcal')
    expect(out).toContain('Energy: not set')
    expect(out).toContain('#7 [work/client] Pitch (pinned)')
    expect(out).toContain('work: 2026-11-01 09:00 r1; 2026-11-02 09:00 r2; 2026-11-03 09:00 r3')
    expect(out).not.toContain('r4')
    expect(out).toContain('life: Weekdays 07:00 gym')
    expect(formatToday({ ...work, energy: 'high' }, life)).toContain('Energy: high')
  })
})

describe('cli against a live API', () => {
  let server: ReturnType<typeof serve>
  let base: string
  beforeAll(async () => {
    server = serve({ fetch: createApi(openDb(':memory:')).fetch, port: 0, hostname: '127.0.0.1' })
    await new Promise((r) => server.on('listening', r))
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  })
  afterAll(() => { server.close() })
  const hub = async (...argv: string[]) => {
    const out: string[] = [], err: string[] = []
    const code = await run(argv, base, (s) => out.push(s), (s) => err.push(s))
    return { code, out: out.join('\n'), err: err.join('\n') }
  }

  it('add → tasks → done round trip', async () => {
    const a = await hub('add', 'Send invoice', '--work', 'client', '--guess', '15')
    expect(a).toMatchObject({ code: 0, out: 'Added #1: Send invoice' })
    expect((await hub('tasks', 'work')).out).toBe('#1 [work/client] Send invoice ~15m')
    expect(await hub('done', '1')).toMatchObject({ code: 0, out: 'Done: Send invoice' })
    expect((await hub('tasks')).out).toBe('No open tasks.')
  })
  it('drop, note, remind, energy, today', async () => {
    await hub('add', 'Throwaway', '--life')
    expect((await hub('drop', '2')).out).toBe('Dropped: Throwaway')
    expect(await hub('note', 'an idea')).toMatchObject({ code: 0 })
    expect(await hub('remind', 'call mum', '--at', '2099-01-01 09:00')).toMatchObject({ code: 0 })
    expect((await hub('today')).out).toContain('Energy: not set')
    expect(await hub('energy', 'ok')).toMatchObject({ code: 0, out: 'Energy today: ok' })
    const t = (await hub('today')).out
    expect(t).toContain('Energy: ok')
    expect(t).toContain('life: 2099-01-01 09:00 call mum')
  })
  it('API error → its message on stderr, exit 1; usage error → exit 2', async () => {
    expect(await hub('done', '999')).toMatchObject({ code: 1, err: 'not found' })
    const u = await hub('done', 'abc')
    expect(u.code).toBe(2)
    expect(u.err).toContain('usage: hub done')
    expect(await hub()).toMatchObject({ code: 0 })
  })
  it('titles go as JSON, not into the URL or a shell', async () => {
    const evil = '"; rm -rf / # ../../x?y=1&z'
    expect((await hub('add', evil)).out).toMatch(/^Added #\d+: /)
    expect((await hub('tasks', 'work')).out).toContain(evil)
  })
})

describe('hub install engineer', () => {
  const say = () => { const lines: string[] = []; return { lines, f: (s: string) => void lines.push(s) } }
  const envFile = (text: string) => { const f = join(mkdtempSync(join(tmpdir(), 'brixo-cli-')), '.env'); writeFileSync(f, text); return f }
  const SWITCH = 'Engineer is switched off in Brixo. To switch it on, run: hub features on engineer'
  it('parses, and --help and -h give help', () => {
    expect(parseArgs(['install', 'engineer'])).toEqual({ cmd: 'install' })
    for (const bad of [['install'], ['install', 'x'], ['install', 'engineer', '--dry-run']]) expect(parseArgs(bad)).toEqual({ usage: 'usage: hub install engineer' })
    for (const h of ['--help', '-h']) expect(parseArgs([h])).toEqual({ cmd: 'help' })
  })
  it('runs setup/engineer.sh with inherited stdio and passes its exit code on', () => {
    const spawn = vi.fn(() => ({ status: 3 })), out = say()
    expect(installEngineer(out.f, out.f, spawn, envFile('HUB_FEATURES=none\n'), 'linux')).toBe(3)
    expect(spawn).toHaveBeenCalledWith('bash', [expect.stringMatching(/\/setup\/engineer\.sh$/)], { stdio: 'inherit' })
    expect(out.lines).toEqual([])
    expect(installEngineer(out.f, out.f, () => ({ status: null }), envFile(''), 'linux')).toBe(1)
  })
  it('says how to switch Engineer on only after success and only while it is off', () => {
    const off = say(), on = say()
    installEngineer(off.f, off.f, () => ({ status: 0 }), envFile('HUB_FEATURES=none\n'), 'linux')
    installEngineer(on.f, on.f, () => ({ status: 0 }), envFile('HUB_FEATURES=engineer\n'), 'linux')
    expect(off.lines).toEqual([SWITCH])
    expect(on.lines).toEqual([])
  })
  it('refuses a computer that is not Linux without running anything', () => {
    const spawn = vi.fn(() => ({ status: 0 })), out = say()
    expect(installEngineer(out.f, out.f, spawn, envFile(''), 'darwin')).toBe(1)
    expect(spawn).not.toHaveBeenCalled()
    expect(out.lines).toEqual(['Brixo Engineer needs Linux: Ubuntu 24.04 or newer, or Debian 13 or newer.'])
  })
})
