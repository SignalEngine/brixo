import { readFileSync } from 'node:fs'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import { createLaptop, LINK_PATH, type LaptopOpts } from '../src/laptop.js'
import { openDb } from '../src/db.js'
import { getRoutine, listRoutines, saveRoutine, setSchedule, type Step } from '../src/routines.js'
import type { RunClaude } from '../src/ai.js'

const KEY = 'k'
const cleanup: (() => unknown)[] = []
afterEach(async () => { for (const f of cleanup.splice(0).reverse()) await f() })
const until = async (ok: () => boolean) => { for (let i = 0; i < 400 && !ok(); i++) await new Promise((r) => setTimeout(r, 5)); expect(ok()).toBe(true) }
const envelope = (result: string) => JSON.stringify({ type: 'result', is_error: false, result })
const tokenOf = (args: string[]) => (JSON.parse(readFileSync(args[args.indexOf('--mcp-config') + 1], 'utf8')).mcpServers.laptop.headers.Authorization as string).slice(7)

type Cmd = { id: number; cmd: string; args: Record<string, any>; token?: object }
type El = { el: number; name: string; type: string; password?: boolean }
const NOW = '2026-12-17T09:00:30.000Z'

// A hub + fake laptop. `screen()` is the current element list; a click on el n reports the NAME it hit, so a test sees what was really clicked.
async function rig(o: { screen: () => El[]; needsConfirm?: (name: string) => boolean; win?: () => string; keyIn?: { process: string; window: string }; drawn?: () => unknown; script?: (tool: (n: string, a?: object) => Promise<any>) => Promise<string> } & Partial<LaptopOpts>) {
  const db = openDb(':memory:')
  const told: string[] = []
  const modelCalls: string[] = []
  let h!: ReturnType<typeof createLaptop>
  const run: RunClaude = async (args, prompt) => {
    modelCalls.push(prompt)
    const token = tokenOf(args)
    const tool = async (name: string, a: object = {}) => ((await (await h.app.request('/mcp/laptop', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: a } }) })).json()) as any).result
    return envelope(o.script ? await o.script(tool) : 'Done.')
  }
  h = createLaptop({ key: () => KEY, peerLocal: () => true, port: 8790, run, settleMs: 0, waitMs: 0, db, tell: (t) => told.push(t), ...o })
  const server: Server = createServer()
  h.attach(server)
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  const got: Cmd[] = []
  const ws = new WebSocket(`ws://127.0.0.1:${(server.address() as AddressInfo).port}${LINK_PATH}`, { headers: { Authorization: `Bearer ${KEY}` } })
  const hit: string[] = [] // names actually clicked with a yes
  ws.on('message', (raw) => {
    const c = JSON.parse(String(raw)) as Cmd
    got.push(c)
    let a: object = { ok: true, result: {} }
    const els = o.screen()
    if (c.cmd === 'point') a = { ok: true, result: { drawn: o.drawn ? o.drawn() : true } }
    else if (c.cmd === 'snapshot') a = { ok: true, result: { window: o.win?.() ?? 'Teams', windows: [o.win?.() ?? 'Teams'], process: 'ms-teams.exe', elements: els.map((e) => ({ rect: [0, 0, 1, 1], password: false, ...e })) } }
    else if (c.cmd === 'key' && o.keyIn) a = { ok: true, result: o.keyIn }
    else if (c.cmd === 'click' || c.cmd === 'type') {
      const e = els.find((x) => x.el === c.args.el)
      if (!e) a = { ok: false, error: 'not_found' }
      else if (o.needsConfirm?.(e.name) && !c.token) a = { ok: false, error: 'needs_confirm', element: e.name, window: o.win?.() ?? 'Teams' }
      else { hit.push(`${c.cmd}:${e.name}`); a = { ok: true, result: { process: 'ms-teams.exe', window: o.win?.() ?? 'Teams' } } }
    }
    ws.send(JSON.stringify({ id: c.id, ...(c.cmd.startsWith('job_') ? { ok: true, result: {} } : a) }))
  })
  await new Promise<void>((res, rej) => { ws.on('open', () => res()); ws.on('error', rej) })
  await until(() => h.online())
  cleanup.push(() => { h.close(); ws.terminate(); server.closeAllConnections(); server.close() })
  return { h, db, told, modelCalls, got, hit, ws }
}
const yes = async () => true
const BUSY: El[][] = []
void BUSY

describe('record, replay, fall back (G1/G2)', () => {
  it('limits the four-operation single-step fallback inside a recorded routine and skips later steps', async () => {
    let r!: Awaited<ReturnType<typeof rig>>
    let batchResult: any
    const rateLimit = Object.assign(new Error('private runner failure'), { why: '429 usage limit' })
    r = await rig({
      screen: () => [{ el: 1, name: 'Available', type: 'Button' }],
      run: async () => { throw rateLimit },
      runCodex: async (_prompt, _port, token) => {
        const response = await r.h.app.request('/mcp/laptop', {
          method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'do', arguments: { steps: Array.from({ length: 6 }, () => ({ tool: 'point', args: { el: 1, label: 'target' } })) } } }),
        })
        const outer = ((await response.json()) as any).result
        batchResult = JSON.parse(outer.content[0].text)
        return 'The step is finished.'
      },
    })
    saveRoutine(r.db, { name: 'bounded', steps: [{ tool: 'type', el: { name: 'Text', type: 'Edit', nth: 0 }, text: null }, { tool: 'launch', app: 'Calculator' }], plan: null, sourceWords: 'do the saved steps' }, NOW)

    const line = await r.h.runRoutine('bounded', yes)
    expect(r.got.filter((c) => c.cmd === 'point')).toHaveLength(4)
    expect(r.got.filter((c) => c.cmd === 'launch')).toHaveLength(0)
    expect(batchResult.steps).toHaveLength(5)
    expect(batchResult.steps.slice(0, 4).every((s: any) => s.ok)).toBe(true)
    expect(batchResult.steps[4]).toMatchObject({ ok: false, error: expect.stringMatching(/operation limit/i) })
    expect(batchResult).not.toHaveProperty('snapshot')
    expect(line).toBe('I stopped at step 1, typing into Text. I stopped at the laptop operation limit. Check any earlier actions before trying again.')
    expect(getRoutine(r.db, 'bounded')?.lastResult).toBe('failed step 1')
  })

  it('records names (not numbers), then replays with shuffled numbers: right elements, no model call', async () => {
    let round = 0
    const screen = (): El[] => (round === 0
      ? [{ el: 1, name: 'Busy', type: 'Button' }, { el: 2, name: 'Available', type: 'Button' }]
      : [{ el: 3, name: 'Busy', type: 'Button' }, { el: 7, name: 'Available', type: 'Button' }])
    const r = await rig({ screen, script: async (tool) => { await tool('launch', { name: 'Teams' }); await tool('click', { el: 2 }); return 'Done.' } })
    const asked: string[] = []
    const line = await r.h.run('do', 'open teams and set me available', yes, 'open teams and set me available', async (q) => { asked.push(q); return 'teams' })
    expect(line).toBe('Saved teams.')
    const saved = getRoutine(r.db, 'teams')!
    expect(saved.steps).toEqual([{ tool: 'launch', app: 'Teams' }, { tool: 'click', front: 'ms-teams.exe', window: 'Teams', el: { name: 'Available', type: 'Button', nth: 0, count: 1 } }])
    expect(asked).toEqual(['What should I call it?'])
    round = 1
    r.hit.length = 0
    const calls = r.modelCalls.length
    expect(await r.h.runRoutine('teams', yes)).toBe('Done.')
    expect(r.hit).toEqual(['click:Available'])
    expect(r.modelCalls.length).toBe(calls) // zero model calls
    expect(getRoutine(r.db, 'teams')?.lastResult).toBe('ok')
  })

  it('R10-1: a key in a do batch after a launch is recorded with the app the laptop said it ran in', async () => {
    const screen = (): El[] => [{ el: 1, name: 'Send', type: 'Button' }]
    const r = await rig({ screen, keyIn: { process: 'notepad.exe', window: 'Untitled' }, script: async (tool) => { await tool('do', { steps: [{ tool: 'launch', args: { name: 'Notepad' } }, { tool: 'key', args: { keys: 'ctrl+v' } }] }); return 'Done.' } })
    await r.h.run('do', 'paste in notepad', yes, 'paste in notepad', async () => 'paste')
    expect(getRoutine(r.db, 'paste')!.steps![1]).toEqual({ tool: 'key', keys: 'ctrl+v', front: 'notepad.exe', window: 'Untitled' })
  })

  it('a do batch records every step, from the snapshot that came with the job', async () => {
    const screen = (): El[] => [{ el: 1, name: 'Busy', type: 'Button' }, { el: 2, name: 'Available', type: 'Button' }]
    const r = await rig({ screen, script: async (tool) => { await tool('do', { steps: [{ tool: 'launch', args: { name: 'Teams' } }, { tool: 'click', args: { el: 2 } }] }); return 'Done.' } })
    await r.h.run('do', 'set me available', yes, 'set me available', async () => 'batch')
    expect(getRoutine(r.db, 'batch')!.steps).toEqual([{ tool: 'launch', app: 'Teams' }, { tool: 'click', front: 'ms-teams.exe', window: 'Teams', el: { name: 'Available', type: 'Button', nth: 0, count: 1 } }])
  })

  it('a renamed element costs exactly one model call, for that step', async () => {
    let renamed = false
    const screen = (): El[] => [{ el: 1, name: renamed ? 'Set available' : 'Available', type: 'Button' }]
    const r = await rig({ screen, script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    saveRoutine(r.db, { name: 'teams', steps: [{ tool: 'click', el: { name: 'Available', type: 'Button', nth: 0 } }], plan: null, sourceWords: 'x' }, NOW)
    renamed = true
    const before = r.modelCalls.length
    expect(await r.h.runRoutine('teams', yes)).toBe('Done.')
    expect(r.modelCalls.length - before).toBe(1)
    expect(r.modelCalls.at(-1)).toContain('"Available"') // the step goes in as data
    expect(r.hit).toEqual(['click:Set available'])
  })

  it('a step the model cannot do stops the routine and names the step', async () => {
    const r = await rig({ screen: () => [], script: async () => 'I could not find it.' })
    saveRoutine(r.db, { name: 'teams', steps: [{ tool: 'launch', app: 'Teams' }, { tool: 'click', el: { name: 'Available', type: 'Button', nth: 0 } }], plan: null, sourceWords: 'x' }, NOW)
    expect(await r.h.runRoutine('teams', yes)).toBe('I stopped at step 2, clicking Available.')
    expect(getRoutine(r.db, 'teams')?.lastResult).toBe('failed step 2')
  })

  it('a typed text he did not say is stored as null; text he said word for word is kept (G2)', async () => {
    const screen = (): El[] => [{ el: 1, name: 'Message', type: 'Edit' }, { el: 2, name: 'Subject', type: 'Edit' }]
    const r = await rig({ screen, script: async (tool) => { await tool('type', { el: 1, text: 'running late' }); await tool('type', { el: 2, text: 'Invented subject' }); return 'Done.' } })
    await r.h.run('do', 'type running late in the message box', yes, 'type running late in the message box', async () => 'late')
    const saved = getRoutine(r.db, 'late')!
    expect(saved.steps).toEqual([
      { tool: 'type', front: 'ms-teams.exe', window: 'Teams', el: { name: 'Message', type: 'Edit', nth: 0, count: 1 }, text: 'running late' },
      { tool: 'type', front: 'ms-teams.exe', window: 'Teams', el: { name: 'Subject', type: 'Edit', nth: 0, count: 1 }, text: null },
    ])
    expect(saved.sourceWords).toBe('type running late in the message box')
    expect(JSON.stringify(saved)).not.toContain('Invented subject')
  })

  it('does not offer a save for a password field, an unnamed element, or a failed job', async () => {
    const r = await rig({ screen: () => [{ el: 1, name: '', type: 'Button' }, { el: 2, name: 'Pass', type: 'Edit', password: true }], script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    const asked: string[] = []
    await r.h.run('do', 'click it', async (q) => { asked.push(q); return true }, 'click it', async () => 'x')
    expect(asked).toEqual([])
    const r2 = await rig({ screen: () => [{ el: 1, name: 'Pass', type: 'Edit', password: true }], script: async (tool) => { await tool('type', { el: 1, text: 'hunter2' }); return 'Done.' } })
    await r2.h.run('do', 'type hunter2', async (q) => { asked.push(q); return true }, 'type hunter2', async () => 'x')
    expect(asked).toEqual([])
  })

  it('save offer: a no, a too-long name, a duplicate name that is refused', async () => {
    const screen = (): El[] => [{ el: 1, name: 'Available', type: 'Button' }]
    const script = async (tool: any) => { await tool('click', { el: 1 }); return 'Done.' }
    const spy = vi.spyOn(console, 'log')
    const r = await rig({ screen, script })
    const asks: string[] = []
    expect(await r.h.run('do', 'a1', async (q) => { asks.push(q); return false }, 'a1', async () => 'never')).toBe('Okay.')
    expect(asks).toEqual(['Done. Want me to save that as a routine?']) // the job's final line is spoken first, then the offer
    expect(await r.h.run('do', 'a2', yes, 'a2', async () => 'x'.repeat(41))).toBe('Not saved.')
    expect(await r.h.run('do', 'a3', yes, 'a3', async () => null)).toBe('Not saved.')
    for (const w of ['no', 'Cancel.', 'never mind', 'stop', "don't"]) expect(await r.h.run('do', `a4 ${w}`, yes, `a4 ${w}`, async () => w)).toBe('Okay, not saved.')
    expect(listRoutines(r.db)).toEqual([])
    await r.h.run('do', 'a5', yes, 'a5', async () => 'one')
    const q: string[] = []
    expect(await r.h.run('do', 'a6', async (x) => { q.push(x); return x.includes('Want') }, 'a6', async () => 'ONE')).toBe('Not saved.')
    expect(q).toEqual(['Done. Want me to save that as a routine?', 'You already have ONE. Replace it?'])
    const outcomes = spy.mock.calls.filter((c) => c[0] === 'laptop routine offer').map((c) => JSON.parse(String(c[1])).outcome)
    spy.mockRestore()
    expect(outcomes).toEqual(['no_yes', 'name_long', 'no_name', ...Array(5).fill('name_declined'), 'saved', 'not_replaced']) // the outcome only: the next failed save shows which step lost it
  })
})

describe('scheduled runs stop at the final action', () => {
  const screen = (): El[] => [{ el: 1, name: 'Send', type: 'Button' }]
  const steps: Step[] = [{ tool: 'click', el: { name: 'Send', type: 'Button', nth: 0 } }]
  const soon = () => Date.parse('2026-12-17T09:05:00.000Z') // 5 min after the pause; a fixed clock, never the real one
  it('one Telegram line, nothing pressed; finish says the last step in words and touches nothing', async () => {
    const r = await rig({ screen, needsConfirm: () => true, now: soon })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toEqual(["mail stopped for your yes at step 1, clicking Send. Do the rest yourself on your laptop when you're ready."])
    expect(r.hit).toEqual([])
    expect(getRoutine(r.db, 'mail')).toMatchObject({ pausedStep: 0, lastResult: 'paused' })
    const before = r.got.length
    expect(await r.h.finishRoutine('mail')).toBe('mail stopped for your yes at step 1, clicking Send. Do the rest yourself on your laptop.')
    expect(r.got.length).toBe(before) // nothing sent to the laptop
    expect(r.hit).toEqual([])
    expect(getRoutine(r.db, 'mail')).toMatchObject({ pausedStep: null, lastResult: 'told' })
  })
  it('a model-written type step: its text is never said or kept', async () => {
    const typed: Step[] = [{ tool: 'type', el: { name: 'Message', type: 'Edit', nth: 0 }, text: null }]
    const r = await rig({ screen: () => [{ el: 1, name: 'Message', type: 'Edit' }], needsConfirm: () => true, now: soon, script: async (tool) => { await tool('type', { el: 1, text: 'private note 42' }); return 'Done.' } })
    saveRoutine(r.db, { name: 'note', steps: typed, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'note', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    const all = JSON.stringify([r.told, await r.h.finishRoutine('note'), r.db.prepare('SELECT * FROM laptop_routines').all()])
    expect(all).not.toContain('private note')
  })
  it('finish after 30 minutes is expired, nothing runs', async () => {
    let clock = Date.parse('2026-12-17T09:00:30.000Z')
    const r = await rig({ screen, needsConfirm: () => true, now: () => clock })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'mail', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    clock += 31 * 60_000
    expect(await r.h.finishRoutine('mail')).toBe("That's expired; say run mail to start again.")
    expect(r.hit).toEqual([])
    expect(getRoutine(r.db, 'mail')).toMatchObject({ pausedStep: null, lastResult: 'expired' })
  })
  it('a money page on a scheduled run ends it with one Telegram line and no finish', async () => {
    const r = await rig({ screen })
    r.ws.removeAllListeners('message')
    r.ws.on('message', (raw) => { const c = JSON.parse(String(raw)); r.ws.send(JSON.stringify({ id: c.id, ...(c.cmd === 'snapshot' ? { ok: true, result: { window: 'Tide', windows: ['Tide'], elements: [{ el: 1, name: 'Send', type: 'Button', rect: [0, 0, 1, 1], password: false }] } } : c.cmd === 'click' ? { ok: false, error: 'money_final', window: 'Tide' } : { ok: true, result: {} }) })) })
    saveRoutine(r.db, { name: 'pay', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'pay', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toEqual(['pay stopped at a money page.'])
    expect(getRoutine(r.db, 'pay')).toMatchObject({ lastResult: 'money_stop', pausedStep: null })
  })
  it('busy: one Telegram line, next_due moves on', async () => {
    let release!: () => void
    const hold = new Promise<void>((res) => { release = res })
    const r = await rig({ screen, script: async () => { await hold; return 'Done.' } })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'mail', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    const busy = r.h.run('do', 'something', yes)
    await until(() => !r.h.ready())
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toEqual(["mail didn't run: your laptop was busy."])
    expect(getRoutine(r.db, 'mail')?.lastResult).toBe('skipped busy')
    release(); await busy
  })
  it('a scheduled step that fails sends one Telegram line with the step number', async () => {
    const r = await rig({ screen: () => [{ el: 1, name: 'Other', type: 'Button' }], script: async () => 'Could not.' })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'mail', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toHaveLength(1)
    expect(r.told[0]).toMatch(/^mail stopped at step 1: .+/)
    expect(getRoutine(r.db, 'mail')?.lastResult).toBe('failed step 1')
  })
  it('finish on a routine that is not paused', async () => {
    const r = await rig({ screen })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    expect(await r.h.finishRoutine('mail')).toBe('Nothing is waiting on mail.')
    expect(r.hit).toEqual([])
  })
  it('offline: one Telegram line, next_due moves on, no catch-up', async () => {
    const r = await rig({ screen })
    saveRoutine(r.db, { name: 'mail', steps, plan: null, sourceWords: '' }, NOW)
    setSchedule(r.db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    r.ws.terminate()
    await until(() => !r.h.online())
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toEqual(['Skipped mail: laptop offline'])
    expect(getRoutine(r.db, 'mail')?.nextDue).toBe('2026-12-18T09:00:00.000Z')
    await r.h.tick('2026-12-17T09:01:30.000Z')
    expect(r.told).toHaveLength(1)
  })
})

describe('plan-list routine', () => {
  it('runs one act job per line, in order, and stops at the first line that fails', async () => {
    const lines: string[] = []
    const r = await rig({ screen: () => [{ el: 1, name: 'Go', type: 'Button' }], script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    saveRoutine(r.db, { name: 'morning', steps: null, plan: ['open Outlook', 'open Teams and set me available'], sourceWords: null }, NOW)
    expect(await r.h.runRoutine('morning', yes)).toBe('Done.')
    expect(r.modelCalls.map((p) => p.split('\n')[0])).toEqual(['open Outlook', 'open Teams and set me available'])
    expect(r.got.filter((c) => c.cmd === 'job_start')).toHaveLength(2)
    void lines
    const r2 = await rig({ screen: () => [], script: async () => { throw new Error('claude run broke') } }) // the click fails: the job ends failed
    saveRoutine(r2.db, { name: 'morning', steps: null, plan: ['a', 'b'], sourceWords: null }, NOW)
    expect(await r2.h.runRoutine('morning', yes)).toBe('I stopped at line 1.')
    expect(r2.modelCalls).toHaveLength(1)
  })
  it('a look-only line makes no action and still passes', async () => {
    const r = await rig({ screen: () => [{ el: 1, name: 'Inbox', type: 'List' }], script: async (tool) => { await tool('snapshot'); return 'You have 3 unread.' } })
    saveRoutine(r.db, { name: 'look', steps: null, plan: ['check my inbox', 'check my inbox again'], sourceWords: null }, NOW)
    expect(await r.h.runRoutine('look', yes)).toBe('Done.')
    expect(r.modelCalls).toHaveLength(2)
  })
  it('a scheduled plan line that fails sends one Telegram line', async () => {
    const r = await rig({ screen: () => [], script: async () => { throw new Error('claude run broke') } })
    saveRoutine(r.db, { name: 'morning', steps: null, plan: ['a'], sourceWords: null }, NOW)
    setSchedule(r.db, 'morning', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(r.told).toHaveLength(1)
    expect(r.told[0]).toMatch(/^morning stopped at line 1: /)
  })

  it('a written routine records the limit reason and never starts its next line', async () => {
    let r!: Awaited<ReturnType<typeof rig>>
    let accepted = 0
    const rateLimit = Object.assign(new Error('private runner failure'), { why: '429 usage limit' })
    r = await rig({
      screen: () => [{ el: 1, name: 'Available', type: 'Button' }],
      run: async () => { throw rateLimit },
      runCodex: async (_prompt, _port, token) => {
        for (let i = 0; i < 41; i++) {
          const response = await r.h.app.request('/mcp/laptop', {
            method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
            body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'point', arguments: { el: 1, label: 'target' } } }),
          })
          const result = ((await response.json()) as any).result
          if (!result.isError) accepted++
        }
        return 'Codex kept going.'
      },
    })
    saveRoutine(r.db, { name: 'morning', steps: null, plan: ['first line', 'later line'], sourceWords: null }, NOW)
    setSchedule(r.db, 'morning', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')

    await r.h.tick('2026-12-17T09:00:30.000Z')
    expect(accepted).toBe(40)
    expect(r.got.filter((c) => c.cmd === 'point')).toHaveLength(40)
    expect(r.got.filter((c) => c.cmd === 'job_start')).toHaveLength(1)
    expect(r.told).toEqual(['morning stopped at line 1: I stopped at the laptop operation limit. Check any earlier actions before trying again.'])
    expect(getRoutine(r.db, 'morning')?.lastResult).toBe('failed line 1')
    const manual = await r.h.runRoutine('morning', yes)
    expect(manual).toBe('I stopped at line 1. I stopped at the laptop operation limit. Check any earlier actions before trying again.')
    expect(r.got.filter((c) => c.cmd === 'point')).toHaveLength(80)
    expect(r.got.filter((c) => c.cmd === 'job_start')).toHaveLength(2)
  })
})
