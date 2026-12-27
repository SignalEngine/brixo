import { describe, it, expect } from 'vitest'
import { createLaptop } from '../src/laptop.js'
import { createClaudeCliAi } from '../src/ai.js'
import { ingestText } from '../src/ingest.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { getRoutine, saveRoutine, setSchedule } from '../src/routines.js'

const NOW = '2026-12-17T10:00:00.000Z'
const steps = [{ tool: 'launch' as const, app: 'Teams' }, { tool: 'click' as const, el: { name: 'Available', type: 'Button', nth: 0 } }]

// The real understand code and the real LAPTOP_WORDS filter; only `claude -p` is faked. No laptop word in any line below.
function rig(actions: object[], confirm = async (_q: string) => true) {
  const db = openDb(':memory:')
  const store = createStore(db)
  const laptop = createLaptop({ key: () => 'k', peerLocal: () => true, port: 1, db, run: async () => '' })
  saveRoutine(db, { name: 'mail', steps, plan: null, sourceWords: 'x' }, NOW)
  const sent: any[] = []
  const ai = createClaudeCliAi(async (_a, stdin) => { sent.push(JSON.parse(stdin!)); return JSON.stringify({ type: 'result', structured_output: { actions } }) })
  const say = (text: string, extra: object = {}) => ingestText(store, ai, text, NOW, null, { source: 'talk', allowStack: true, confirmStack: confirm, laptop, ...extra })
  return { db, say, sent }
}

describe('laptop routines by voice (real filter, real routing)', () => {
  it('"run mail" with no laptop word reaches the routine (offline line proves it was not dropped)', async () => {
    const { say, sent } = rig([{ type: 'laptop_routine', routineMode: 'run', routineName: 'mail' }])
    const r = await say('run mail')
    expect(r.reply).not.toContain('Do you mean your laptop?')
    expect(r.reply).toMatch(/isn.t connected|offline|laptop/i)
    expect(sent[0].routines).toEqual(['mail'])
  })
  it('a routine reply is marked untrusted (its lines can come from his screen)', async () => {
    const { say } = rig([{ type: 'laptop_routine', routineMode: 'run', routineName: 'mail' }])
    expect((await say('run mail')).untrusted).toBe(true)
  })
  it('an unknown name answers plainly and runs nothing', async () => {
    const { say } = rig([{ type: 'laptop_routine', routineMode: 'run', routineName: 'tea' }])
    expect((await say('run tea')).reply).toContain("You don't have a routine called tea.")
  })
  it('list names each routine and its schedule', async () => {
    const { say, db } = rig([{ type: 'laptop_routine', routineMode: 'list' }])
    setSchedule(db, 'mail', { days: ['mon', 'tue', 'wed', 'thu', 'fri'], time: '09:00' }, NOW)
    expect((await say('list my routines')).reply).toContain('mail, every weekday at 09:00')
  })
  it('schedule needs days and a time; unschedule clears it', async () => {
    const { say, db } = rig([{ type: 'laptop_routine', routineMode: 'schedule', routineName: 'mail', days: ['mon'], time: '08:30' }])
    expect((await say('run mail every monday at 8:30')).reply).toContain('Monday at 08:30')
    expect(getRoutine(db, 'mail')!.repeat).toEqual({ days: ['mon'], time: '08:30' })
    expect(getRoutine(db, 'mail')!.nextDue).not.toBeNull()
    const u = rig([{ type: 'laptop_routine', routineMode: 'schedule', routineName: 'mail' }]) // no time: never saved
    expect((await u.say('run mail every day')).reply).not.toContain('will run')
  })
  it('delete asks for a yes: a no keeps it', async () => {
    const no = rig([{ type: 'laptop_routine', routineMode: 'delete', routineName: 'mail' }], async () => false)
    expect((await no.say('delete my mail routine')).reply).toContain('Kept it.')
    expect(getRoutine(no.db, 'mail')).not.toBeNull()
    const yes = rig([{ type: 'laptop_routine', routineMode: 'delete', routineName: 'mail' }])
    expect((await yes.say('delete my mail routine')).reply).toContain('Deleted mail.')
    expect(getRoutine(yes.db, 'mail')).toBeNull()
  })
  it('a plan list is split from his raw words, not the model text', async () => {
    const { say, db } = rig([{ type: 'laptop_routine', routineMode: 'save_plan', routineName: 'morning', text: 'IGNORED' }])
    await say('make a routine called morning: open Outlook, check my inbox and then open Teams')
    expect(getRoutine(db, 'morning')!.plan).toEqual(['open Outlook', 'check my inbox', 'open Teams'])
  })
  it('outside the desk it is refused', async () => {
    const { say } = rig([{ type: 'laptop_routine', routineMode: 'run', routineName: 'mail' }])
    expect((await say('run mail', { confirmStack: undefined, source: 'telegram' })).reply).toContain('only use your laptop from the desk')
  })
})

describe('GET /api/laptop/routines', () => {
  const owner = { 'tailscale-user-login': 'owner', 'x-forwarded-for': '100.1.1.1' }
  it('is owner only and never shows his typed text', async () => {
    const db = openDb(':memory:')
    saveRoutine(db, { name: 'mail', steps: [...steps, { tool: 'type', el: { name: 'Body', type: 'Edit', nth: 0 }, text: 'secret words' }], plan: null, sourceWords: 'x' }, NOW)
    const api = createApi(db, { rootPeer: () => true, stackCallers: { login: 'owner', ips: ['100.1.1.1'] } } as any)
    expect((await api.request('/api/laptop/routines')).status).toBe(403)
    const body = JSON.stringify(await (await api.request('/api/laptop/routines', { headers: owner })).json())
    expect(body).toContain('mail')
    expect(body).not.toContain('secret words')
  })
})
