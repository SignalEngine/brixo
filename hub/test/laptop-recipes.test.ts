import { readFileSync } from 'node:fs'
import { describe, it, expect, afterEach, vi } from 'vitest'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { WebSocket } from 'ws'
import { createLaptop, LINK_PATH, type LaptopOpts } from '../src/laptop.js'
import { openDb } from '../src/db.js'
import { normWords, isQuestion, recipeKey, getRecipe, saveRecipe, recipeFailed, nearRecipe, saveRoutine, setSchedule } from '../src/routines.js'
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
    else if (c.cmd === 'snapshot') a = { ok: true, result: { window: o.win?.() ?? 'Teams', windows: [o.win?.() ?? 'Teams'], process: (o as { proc?: () => string }).proc?.() ?? 'ms-teams.exe', elements: els.map(({ flips: _f, state: _s, ...e }: El & { flips?: boolean; state?: string }) => ({ rect: [0, 0, 1, 1], password: false, ...e })) /* a real snapshot has no press state */ } }
    else if (c.cmd === 'key' && o.keyIn) a = { ok: true, result: o.keyIn }
    else if (c.cmd === 'click' || c.cmd === 'type') {
      const e = els.find((x) => x.el === c.args.el)
      if (!e) a = { ok: false, error: 'not_found' }
      else if ((o as { failClick?: (n: string) => boolean | string }).failClick?.(e.name)) { const f = (o as any).failClick(e.name); a = { ok: false, error: typeof f === 'string' ? f : 'failed' } }
      else if (o.needsConfirm?.(e.name) && !c.token) a = { ok: false, error: 'needs_confirm', element: e.name, window: o.win?.() ?? 'Teams' }
      else if (c.cmd === 'click' && 'want' in c.args && c.args.want !== ((e as { state?: string }).state ?? null)) a = { ok: false, error: 'state_changed', state: (e as { state?: string }).state ?? null } // the laptop presses nothing
      else { hit.push(`${c.cmd}:${e.name}`); a = { ok: true, result: { process: 'ms-teams.exe', window: o.win?.() ?? 'Teams', ...(c.cmd === 'click' && !(o as { oldLaptop?: boolean }).oldLaptop ? { flips: !!(e as { flips?: boolean }).flips, state: (e as { state?: string }).state ?? null } : {}) } } }
    }
    ws.send(JSON.stringify({ id: c.id, ...(c.cmd.startsWith('job_') ? { ok: true, result: c.cmd === 'job_start' && ((o as { guards?: () => boolean }).guards?.() ?? !(o as { oldLaptop?: boolean }).oldLaptop) ? { guards: ['state'] } : {} } : a) }))
  })
  await new Promise<void>((res, rej) => { ws.on('open', () => res()); ws.on('error', rej) })
  await until(() => h.online())
  cleanup.push(() => { h.close(); ws.terminate(); server.closeAllConnections(); server.close() })
  return { h, db, told, modelCalls, got, hit, ws }
}
const yes = async () => true

const AWAY: El[] = [{ el: 1, name: 'Busy', type: 'Button' }, { el: 2, name: 'Away', type: 'Button' }]
const away = async (tool: (n: string, a?: object) => Promise<any>) => { await tool('launch', { name: 'Teams' }); await tool('click', { el: 2 }); return 'Done.' }
const SAID = 'set me away in teams'
const K = (w: string) => recipeKey(w, w) // a desk job where the action words are what he said
const text = (p: string) => p.split('\n\nScreen snapshot')[0]
const jobLogs = () => vi.spyOn(console, 'log')
const logged = (spy: ReturnType<typeof jobLogs>) => spy.mock.calls.filter((c) => c[0] === 'laptop job').map((c) => JSON.parse(String(c[1])))

describe('recipes', () => {
  it('normWords strips punctuation, a leading brixo and a trailing please', () => {
    expect(normWords('Brixo, set me away in Teams please.')).toBe(SAID)
    expect(normWords('hey brixo can you set me away in teams')).toBe('can you set me away in teams') // one strip only
    expect(normWords('Please set me away in Teams')).toBe(SAID)
  })

  it('saves a fully-ok job, replays the same words with no model call, and updates uses', async () => {
    const r = await rig({ screen: () => AWAY, script: away })
    expect(await r.h.run('do', SAID, yes, SAID)).toBe('Done.')
    const rec = getRecipe(r.db, K(SAID))!
    expect(rec.steps.map((s) => s.tool)).toEqual(['launch', 'click'])
    expect(rec.steps.every((s) => !('allow' in s))).toBe(true)
    const calls = r.modelCalls.length
    const spy = jobLogs()
    r.hit.length = 0
    expect(await r.h.run('do', 'Brixo, set me away in Teams, please.', yes, 'Brixo, set me away in Teams, please.')).toBe('Done.')
    expect(r.modelCalls.length).toBe(calls)
    expect(r.hit).toEqual(['click:Away'])
    expect(getRecipe(r.db, K(SAID))!.uses).toBe(1)
    expect(logged(spy).at(-1).recipe).toBe('hit')
    spy.mockRestore()
  })

  it('logs why a job was or was not saved, by reason only', async () => {
    const reasons = (spy: ReturnType<typeof jobLogs>) => spy.mock.calls.filter((c) => c[0] === 'laptop recipe').map((c) => JSON.parse(String(c[1])))
    const spy = jobLogs()
    const r = await rig({ screen: () => AWAY, script: away })
    await r.h.run('do', SAID, yes, SAID)
    await r.h.run('do', SAID, yes, SAID)
    const sw = await rig({ screen: () => [{ el: 2, name: 'Away', type: 'Button', flips: true } as El], script: away })
    await sw.h.run('do', SAID, yes, SAID)
    const old = await rig({ screen: () => AWAY, script: away, oldLaptop: true } as Parameters<typeof rig>[0])
    await old.h.run('do', SAID, yes, SAID)
    const told = await rig({ screen: () => AWAY, script: async (tool) => { await away(tool); return 'You are now away.' } })
    await told.h.run('do', SAID, yes, SAID)
    expect(reasons(spy)).toEqual([{ saved: true }, { skip: 'replayed' }, { skip: 'switch' }, { skip: 'old_laptop' }, { skip: 'not_done_line' }])
    expect(JSON.stringify(spy.mock.calls.filter((c) => c[0] === 'laptop recipe'))).not.toMatch(/teams|away/i) // never his words
    spy.mockRestore()
  })

  it('a menu button saves with its state; a replay presses it only from that state, else the AI heals', async () => {
    let state = 'expand:0'
    const screen = (): El[] => [{ el: 1, name: 'Status', type: 'MenuItem', flips: true, state } as El, { el: 2, name: 'Away', type: 'Button' }]
    const script = async (tool: (n: string, a?: object) => Promise<any>) => { await tool('launch', { name: 'Teams' }); await tool('click', { el: 1 }); await tool('click', { el: 2 }); return 'Done.' }
    const r = await rig({ screen, script })
    await r.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r.db, K(SAID))!.steps.find((x) => x.tool === 'click')!.state).toBe('expand:0')
    const calls = r.modelCalls.length
    r.hit.length = 0; r.got.length = 0
    expect(await r.h.run('do', SAID, yes, SAID)).toBe('Done.')
    expect(r.modelCalls.length).toBe(calls) // no AI
    expect(r.got.filter((c) => c.cmd === 'click').map((c) => c.args.want)).toEqual(['expand:0', null]) // null: the Away button must still be a plain button
    expect(r.hit).toEqual(['click:Status', 'click:Away'])
    state = 'expand:1' // the menu is already open
    r.hit.length = 0
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1) // the AI healed
    expect(r.modelCalls.at(-1)).toContain('was closed when this job was saved and read as open a moment ago')
    expect(r.modelCalls.at(-1)).not.toContain('A similar job worked before') // no step hint: it would invite the press that undoes it
    expect(r.hit[0]).toBe('click:Status') // the AI's own press; the replay pressed nothing
    expect(r.hit.filter((h) => h === 'click:Status')).toHaveLength(1)
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(0) // a menu already open is not a broken recipe
    const sw = await rig({ screen: () => [{ el: 1, name: 'Status', type: 'MenuItem', flips: true } as El, { el: 2, name: 'Away', type: 'Button' }], script })
    await sw.h.run('do', SAID, yes, SAID)
    expect(getRecipe(sw.db, K(SAID))).toBeNull() // a menu with no state from the laptop never saves
  })

  it('the AI never sees the before-press state, and a toggle request never saves a stateful press', async () => {
    const seen: string[] = []
    let runs = 0
    const screen = (): El[] => [{ el: 1, name: 'Dark mode', type: 'Button', flips: true, state: 'toggle:0' } as El]
    const r = await rig({ screen, script: async (tool) => { runs++; seen.push(JSON.stringify(runs === 3 ? await tool('do', { steps: [{ tool: 'click', args: { el: 1 } }] }) : await tool('click', { el: 1 }))); return 'Done.' } })
    await r.h.run('do', 'toggle dark mode', yes, 'toggle dark mode')
    expect(seen.join(' ')).not.toMatch(/toggle:0|flips/)
    expect(getRecipe(r.db, K('toggle dark mode'))).toBeNull()
    await r.h.run('do', 'turn on dark mode', yes, 'turn on dark mode')
    expect(getRecipe(r.db, K('turn on dark mode'))).not.toBeNull() // a named target state: fine to save
    await r.h.run('do', 'dark mode please', yes, 'dark mode please')
    expect(seen).toHaveLength(3)
    expect(seen.join(' ')).not.toMatch(/toggle:0|flips/)
  })

  it('a laptop that does not check want never replays a recipe: the AI runs', async () => {
    let guards = true
    const r = await rig({ screen: () => AWAY, script: away, guards: () => guards } as Parameters<typeof rig>[0])
    await r.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r.db, K(SAID))).not.toBeNull()
    const calls = r.modelCalls.length
    guards = false // an older laptop program connected
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1)
    expect(r.got.filter((c) => c.cmd === 'click' && 'want' in c.args)).toEqual([])
  })

  it('saves nothing for a failed step, a no, a question, AI-typed text, a recipe run or a read', async () => {
    const bad = await rig({ screen: () => AWAY, script: async (tool) => { await tool('click', { el: 2 }); await tool('click', { el: 99 }); return 'Done.' } })
    await bad.h.run('do', SAID, yes, SAID)
    expect(getRecipe(bad.db, K(SAID))).toBeNull()
    const no = await rig({ screen: () => [{ el: 1, name: 'Send', type: 'Button' }], needsConfirm: () => true, script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    await no.h.run('do', 'send it', async () => false, 'send it')
    expect(getRecipe(no.db, K('send it'))).toBeNull()
    const q = await rig({ screen: () => AWAY, script: async (tool) => { await tool('click', { el: 2 }); return 'Done.' } })
    await q.h.run('do', "what's my next meeting", yes, "what's my next meeting")
    expect(getRecipe(q.db, K('whats my next meeting'))).toBeNull()
    const typed = await rig({ screen: () => [{ el: 1, name: 'Box', type: 'Edit' }], script: async (tool) => { await tool('type', { el: 1, text: 'my own AI words' }); return 'Done.' } })
    await typed.h.run('do', 'fill the box', yes, 'fill the box')
    expect(getRecipe(typed.db, K('fill the box'))).toBeNull()
    const ok = await rig({ screen: () => [{ el: 1, name: 'Box', type: 'Edit' }], script: async (tool) => { await tool('type', { el: 1, text: 'hello there' }); return 'Done.' } })
    await ok.h.run('do', 'type hello there in the box', yes, 'type hello there in the box')
    expect(getRecipe(ok.db, K('type hello there in the box'))).toBeNull() // no typing in recipes at all (r1: the key drops punctuation and case)
    const read = await rig({ screen: () => AWAY, script: async (tool) => { await tool('screenshot'); await tool('click', { el: 2 }); return 'Done.' } })
    await read.h.run('do', 'set me away now', yes, 'set me away now')
    expect(getRecipe(read.db, K('set me away now'))).toBeNull()
  })

  it('10 near-miss phrases never replay', async () => {
    let model = true
    const r = await rig({ screen: () => AWAY, script: async (tool) => (model ? away(tool) : 'Nothing.') })
    await r.h.run('do', SAID, yes, SAID)
    model = false
    const phrases = ['set me available in teams', 'set me busy in teams', 'set me away in slack', 'set me away', 'set me away in teams tomorrow', 'set me offline in teams', 'set me away in outlook', 'clear my status in teams', 'set status away in teams', 'set you away in teams']
    for (const p of phrases) {
      const before = r.modelCalls.length
      r.hit.length = 0
      await r.h.run('do', p, yes, p)
      expect(r.modelCalls.length, p).toBe(before + 1) // the model ran, so no replay
      expect(r.hit, p).toEqual([])
    }
    expect(getRecipe(r.db, K(SAID))!.uses).toBe(0)
  })

  it('a Send step in a recipe still asks; a no presses nothing and keeps the recipe', async () => {
    const r = await rig({ screen: () => [{ el: 1, name: 'Send', type: 'Button' }], needsConfirm: () => true, script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    expect(await r.h.run('do', 'send the note', yes, 'send the note')).toBe('Done.')
    expect(getRecipe(r.db, K('send the note'))).not.toBeNull()
    r.hit.length = 0
    const calls = r.modelCalls.length
    const asked: string[] = []
    await r.h.run('do', 'send the note', async (q) => { asked.push(q); return false }, 'send the note')
    expect(asked.length).toBe(1)
    expect(r.hit).toEqual([])
    expect(r.modelCalls.length).toBe(calls)
    expect(getRecipe(r.db, K('send the note'))!.fails).toBe(0)
  })

  it('a step that no longer resolves: one model call with the hint; a heal that acted drops the old recipe and the next clean run saves afresh', async () => {
    let screen: El[] = AWAY
    let heal = false
    const r = await rig({ screen: () => screen, win: () => 'Secret Window', script: async (tool) => heal ? (await tool('click', { el: 5 }), 'Done.') : away(tool) })
    await r.h.run('do', SAID, yes, SAID)
    screen = [{ el: 5, name: 'Away now', type: 'Button' }]
    heal = true
    const spy = jobLogs()
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1)
    const task = text(r.modelCalls.at(-1)!)
    expect(task).toContain('clicking Away')
    expect(task).toContain('Steps 1 to 1 already ran')
    expect(task).not.toContain('Secret Window')
    expect(logged(spy).at(-1).recipe).toBe('healed')
    expect(getRecipe(r.db, K(SAID))).toBeNull() // a heal recording can hold steps twice
    await r.h.run('do', SAID, yes, SAID)
    expect(JSON.stringify(getRecipe(r.db, K(SAID))!.steps)).toContain('Away now')
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(0)
    spy.mockRestore()
  })

  it('a heal where the AI pressed nothing keeps the old recipe (fails = 1), never a cut-short one', async () => {
    let screen: El[] = AWAY
    let heal = false
    const r = await rig({ screen: () => screen, win: () => 'W', script: async (tool) => heal ? 'Done.' : away(tool) })
    await r.h.run('do', SAID, yes, SAID)
    const before = JSON.stringify(getRecipe(r.db, K(SAID))!.steps)
    screen = [{ el: 5, name: 'Away now', type: 'Button' }]
    heal = true
    await r.h.run('do', SAID, yes, SAID)
    expect(JSON.stringify(getRecipe(r.db, K(SAID))!.steps)).toBe(before)
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(1)
  })

  it('a near match gives the model the steps, with no window title', async () => {
    const r = await rig({ screen: () => AWAY, win: () => 'Secret Window', script: away })
    await r.h.run('do', SAID, yes, SAID)
    await r.h.run('do', 'set me away in teams tomorrow', yes, 'set me away in teams tomorrow')
    const task = text(r.modelCalls.at(-1)!)
    expect(task).toContain('A similar job worked before')
    expect(task).toContain('clicking Away')
    expect(task).not.toContain('Secret Window')
  })

  it('a do step can name an element that appears after a retry; a missing name stops the do', async () => {
    let looks = 0
    const screen = (): El[] => { looks++; return looks >= 3 ? [{ el: 1, name: 'Menu', type: 'Button' }, { el: 4, name: 'Away', type: 'MenuItem' }] : [{ el: 1, name: 'Menu', type: 'Button' }] }
    let out: any
    const r = await rig({ screen, script: async (tool) => { out = await tool('do', { steps: [{ tool: 'click', args: { el: 1 } }, { tool: 'click', args: { name: 'Away', type: 'MenuItem' } }] }); return 'Done.' } })
    await r.h.run('do', 'open the menu', yes, 'open the menu')
    expect(r.hit).toEqual(['click:Menu', 'click:Away'])
    const miss = await rig({ screen: () => [{ el: 1, name: 'Menu', type: 'Button' }], script: async (tool) => { out = JSON.parse((await tool('do', { steps: [{ tool: 'click', args: { name: 'Nope', type: 'MenuItem' } }, { tool: 'click', args: { el: 1 } }] })).content[0].text); return 'Done.' } })
    await miss.h.run('do', 'open the menu', yes, 'open the menu')
    expect(out.steps).toHaveLength(1)
    expect(out.steps[0].ok).toBe(false)
    expect(miss.hit).toEqual([])
  })

  it('two failures in a row delete a recipe; one keeps it with fails = 1', async () => {
    const r = await rig({ screen: () => AWAY, script: away })
    await r.h.run('do', SAID, yes, SAID)
    recipeFailed(r.db, K(SAID))
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(1)
    recipeFailed(r.db, K(SAID))
    expect(getRecipe(r.db, K(SAID))).toBeNull()
  })

  it('a routine wins and nearRecipe never returns the exact words', async () => {
    const r = await rig({ screen: () => AWAY, script: away })
    saveRecipe(r.db, K(SAID), [{ tool: 'launch', app: 'Teams' }], NOW)
    expect(nearRecipe(r.db, K(SAID))).toBeNull()
    saveRoutine(r.db, { name: SAID, steps: [{ tool: 'launch', app: 'Teams' }], plan: null, sourceWords: null }, NOW)
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1) // a routine with exactly those words wins: no replay
  })

  it('r1: a replay step that reached the laptop and failed is never retried by the AI', async () => {
    let fail = false
    const r = await rig({ screen: () => AWAY, script: away, failClick: () => fail } as any)
    await r.h.run('do', SAID, yes, SAID)
    fail = true
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls) // it may have run: no heal
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(1)
  })

  it('a definite menu refusal stops recipe replay without healing or retrying', async () => {
    let refuse = false
    const r = await rig({ screen: () => AWAY, script: away, failClick: () => refuse ? 'menu_not_pressed' : false } as any)
    expect(await r.h.run('do', SAID, yes, SAID)).toBe('Done.')
    const calls = r.modelCalls.length
    refuse = true
    const refusal = "I left the menu alone because I couldn't verify its state."
    expect(await r.h.run('do', SAID, yes, SAID)).toBe(refusal)
    expect(r.modelCalls.length).toBe(calls)
    expect(r.hit).toEqual(['click:Away'])
    expect(getRecipe(r.db, K(SAID))!.fails).toBe(0)
  })

  it('a scheduled written routine stops at the refusal and reports the failed line reason', async () => {
    const r = await rig({ screen: () => [{ el: 1, name: 'Status', type: 'MenuItem' }], script: async (tool: (n: string, a?: object) => Promise<any>) => { await tool('click', { el: 1 }); return 'The menu is open.' }, failClick: () => 'menu_not_pressed' } as any)
    saveRoutine(r.db, { name: 'morning', steps: null, plan: ['open status menu', 'set status away'], sourceWords: null }, NOW)
    setSchedule(r.db, 'morning', { days: ['thu'], time: '09:00' }, '2026-12-17T08:00:00.000Z')
    await r.h.tick('2026-12-17T09:00:30.000Z')
    const refusal = "I left the menu alone because I couldn't verify its state."
    expect(r.told).toEqual([`morning stopped at line 1: ${refusal}`])
    expect(r.modelCalls).toHaveLength(1)
    expect(r.got.filter((c) => c.cmd === 'click')).toHaveLength(1)
  })

  it('r1: two actions from one sentence get their own recipes', async () => {
    const r = await rig({ screen: () => AWAY, script: async (tool) => { await tool('launch', { name: 'Teams' }); return 'Done.' } })
    await r.h.run('do', 'open teams', yes, 'open teams and outlook')
    const calls = r.modelCalls.length
    await r.h.run('do', 'open outlook', yes, 'open teams and outlook')
    expect(r.modelCalls.length).toBe(calls + 1) // not a replay of the Teams action
  })

  it('r1: after a named do step, a numbered el is refused', async () => {
    const r = await rig({ screen: () => AWAY, script: async (tool) => { await tool('do', { steps: [{ tool: 'click', args: { name: 'Busy', type: 'Button' } }, { tool: 'click', args: { el: 2 } }] }); return 'Done.' } })
    await r.h.run('do', 'x y z', yes, 'x y z')
    expect(r.hit).toEqual(['click:Busy'])
    expect(getRecipe(r.db, K('x y z'))).toBeNull() // a tool error means it did not fully work
  })

  it('r2: a recipe never acts when another app is in front; the AI heals from a fresh look', async () => {
    let proc = 'ms-teams.exe'
    const r = await rig({ screen: () => AWAY, script: away, proc: () => proc } as any)
    await r.h.run('do', SAID, yes, SAID)
    proc = 'slack.exe'
    r.hit.length = 0
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1) // healed by the AI, not replayed
  })

  it('r2: a named do step must match the role too', async () => {
    const r = await rig({ screen: () => AWAY, script: async (tool) => { await tool('do', { steps: [{ tool: 'click', args: { name: 'Away', type: 'MenuItem' } }] }); return 'Done.' } })
    await r.h.run('do', 'a b c', yes, 'a b c')
    expect(r.hit).toEqual([])
  })

  it('r3: same app, different window (another browser site): no replay, the AI looks', async () => {
    let win = 'Teams'
    const r = await rig({ screen: () => AWAY, script: away, win: () => win })
    await r.h.run('do', SAID, yes, SAID)
    win = 'Client invoices'
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1)
  })

  it('r3: symbols stay in the key (C# and C++ differ)', () => {
    expect(recipeKey('click the C# folder', 'click the C# folder')).not.toBe(recipeKey('click the C++ folder', 'click the C++ folder'))
    expect(recipeKey('Set me away.', 'set me away')).toBe(recipeKey('set me away', 'set me away'))
  })

  it('r3: actions switched off twice never deletes the recipe', async () => {
    let off = false
    const r = await rig({ screen: () => AWAY, script: away, failClick: () => off ? 'actions_off' : false } as any)
    await r.h.run('do', SAID, yes, SAID)
    off = true
    await r.h.run('do', SAID, yes, SAID)
    await r.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r.db, K(SAID))?.fails).toBe(0)
  })

  it('r3: a definite not_found heals with the AI and does not count as may-have-run', async () => {
    let gone = false
    const r = await rig({ screen: () => AWAY, script: away, failClick: () => gone ? 'not_found' : false } as any)
    await r.h.run('do', SAID, yes, SAID)
    gone = true
    const calls = r.modelCalls.length
    await r.h.run('do', SAID, yes, SAID)
    expect(r.modelCalls.length).toBe(calls + 1)
  })

  it('r4: the key keeps symbols that name the target; questions with contractions stay questions', () => {
    const n = normWords
    expect(n('Set me away.')).toBe('set me away')
    expect(n('"Hello," she said!')).toBe('hello she said')
    expect(n('open report (1)')).not.toBe(n('open report 1'))
    expect(n('click the ? button')).not.toBe(n('click the ! button'))
    expect(n('click the C# folder')).not.toBe(n('click the C++ folder'))
    for (const q of ["what's my next meeting", 'what’s my next meeting', "who's online"]) expect(isQuestion(n(q))).toBe(true)
  })

  it("r4: a question with a contraction is never saved", async () => {
    const r = await rig({ screen: () => AWAY, script: away })
    await r.h.run('do', "what's my next meeting", yes, "what's my next meeting")
    expect(getRecipe(r.db, K("what's my next meeting"))).toBeNull()
  })

  it('r5: no recipe when the AI says it could not finish, for one of several same-name rows, or for a switch', async () => {
    const r1 = await rig({ screen: () => AWAY, script: async (tool) => { await tool('click', { el: 2 }); return "I couldn't find the status menu." } })
    await r1.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r1.db, K(SAID))).toBeNull()
    const rows: El[] = [{ el: 1, name: 'Open', type: 'Button' }, { el: 2, name: 'Open', type: 'Button' }]
    const r2 = await rig({ screen: () => rows, script: async (tool) => { await tool('click', { el: 2 }); return 'Done.' } })
    await r2.h.run('do', 'open the second file', yes, 'open the second file')
    expect(getRecipe(r2.db, K('open the second file'))).toBeNull()
    const sw: El[] = [{ el: 1, name: 'Dark mode', type: 'CheckBox' }]
    const r3 = await rig({ screen: () => sw, script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    await r3.h.run('do', 'turn on dark mode', yes, 'turn on dark mode')
    expect(getRecipe(r3.db, K('turn on dark mode'))).toBeNull()
  })

  it('r6: only an exact "Done." is saved; relative targets and switches never are', async () => {
    const r1 = await rig({ screen: () => AWAY, script: async (tool) => { await tool('click', { el: 2 }); return 'The invoice is open. Robin, you need to press Pay yourself.' } })
    await r1.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r1.db, K(SAID))).toBeNull()
    const r2 = await rig({ screen: () => AWAY, script: away })
    await r2.h.run('do', 'open my newest email', yes, 'open my newest email')
    expect(getRecipe(r2.db, K('open my newest email'))).toBeNull()
    const bold: El[] = [{ el: 1, name: 'Bold', type: 'Button', flips: true } as El]
    const r3 = await rig({ screen: () => bold, script: async (tool) => { await tool('click', { el: 1 }); return 'Done.' } })
    await r3.h.run('do', 'make it bold', yes, 'make it bold')
    expect(getRecipe(r3.db, K('make it bold'))).toBeNull()
    const r4 = await rig({ screen: () => AWAY, script: away })
    await r4.h.run('do', SAID, yes, SAID)
    expect(getRecipe(r4.db, K(SAID))).not.toBeNull() // the control: a clean Done job is saved
  })

  it('r6: a named step with several matches and no nth is refused, not the first guessed', async () => {
    const rows: El[] = [{ el: 1, name: 'Open', type: 'Button' }, { el: 2, name: 'Open', type: 'Button' }]
    const r = await rig({ screen: () => rows, script: async (tool) => { await tool('do', { steps: [{ tool: 'click', args: { name: 'Open', type: 'Button' } }] }); return 'Done.' } })
    await r.h.run('do', 'a b c', yes, 'a b c')
    expect(r.hit).toEqual([])
  })

  it('r6: the key separator is not a shared word in a near match', async () => {
    const r = await rig({ screen: () => AWAY, script: away })
    saveRecipe(r.db, K('open outlook calendar'), [{ tool: 'launch', app: 'Outlook' }], NOW)
    expect(nearRecipe(r.db, K('open teams calendar'))).toBeNull()
  })

  it('r7: more relative words are never saved; a named nth that is not there never clicks another', async () => {
    for (const w of ['open that email', 'open my oldest email', "open tomorrow's meeting", 'open the second email']) {
      const r = await rig({ screen: () => AWAY, script: away })
      await r.h.run('do', w, yes, w)
      expect(getRecipe(r.db, K(w))).toBeNull()
    }
    const one: El[] = [{ el: 1, name: 'Open', type: 'Button' }]
    const r = await rig({ screen: () => one, script: async (tool) => { await tool('do', { steps: [{ tool: 'click', args: { name: 'Open', type: 'Button', nth: 1 } }] }); return 'Done.' } })
    await r.h.run('do', 'a b c', yes, 'a b c')
    expect(r.hit).toEqual([])
  })
})
