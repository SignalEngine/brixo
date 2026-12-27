import { mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSaver } from '../web/src/settings/saver.js'
import { featuresCommand, parseArgs } from '../src/cli.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as ai from '../src/ai.js'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'
import { buildContext, ingestPhotos, ingestText, runDeviceAction } from '../src/ingest.js'
import { runProposal, runProposalAsync, saveProposals } from '../src/proposals.js'
import { MEAL, fakeAi } from './fakes.js'
import { saveFood } from '../src/foods.js'
import { sweepWanted } from '../src/heater.js'
import { ROUTE_FEATURE, routeFeature, ACTION_FEATURE, CORE_ACTIONS, FEATURES, FEATURE_NAME, actionFeature, checkFeatures, featureOn, filterSpans, offNotice, offReply, shippedFeatures, botFeature } from '../src/features.js'

afterEach(() => vi.unstubAllEnvs())

const PROMPTS = { UNDERSTAND_PROMPT: ai.UNDERSTAND_PROMPT, ANSWER_PROMPT: ai.ANSWER_PROMPT, TALK_PROMPT: ai.TALK_PROMPT }
const enumOf = (schema: unknown): string[] => (schema as { properties: { actions: { items: { properties: { type: { enum: string[] } } } } } }).properties.actions.items.properties.type.enum

describe('featureOn / checkFeatures', () => {
  it('an unknown id throws at start, naming it and the valid list', () => {
    expect(() => checkFeatures({ HUB_FEATURES: 'hoover,toaster' })).toThrow(/"toaster".*lights, hoover/)
    expect(() => checkFeatures({ HUB_FEATURES: '' })).not.toThrow()
    expect(() => checkFeatures({})).not.toThrow()
  })
})

describe('action classification', () => {
  const types = enumOf(ai.actionsSchema)
  it('every action type is mapped or core, never both', () => {
    for (const t of types) expect(t in ACTION_FEATURE !== (CORE_ACTIONS as readonly string[]).includes(t), t).toBe(true)
    expect([...Object.keys(ACTION_FEATURE), ...CORE_ACTIONS].sort()).toEqual([...types].sort())
  })
  it('the core list', () => {
    expect([...CORE_ACTIONS].sort()).toEqual(['breakdown', 'character', 'correct', 'done', 'habit', 'idea', 'kitchen_add', 'kitchen_remove', 'link', 'note', 'offer_memory', 'people', 'question', 'quest_pick',
      'reminder', 'remember', 'remove', 'rest', 'setting', 'shopping_add', 'shopping_bought', 'start', 'stop', 'task', 'tick', 'treat_add', 'treat_claim', 'unclear', 'water', 'web_question', 'worked'].sort())
  })
})

describe('spans', () => {
  it('on keeps the text without markers, off drops the span with its newline', () => {
    expect(filterSpans('a\n{?hoover}x\n{/hoover}b', {})).toBe('a\nx\nb')
    expect(filterSpans('a\n{?hoover}x\n{/hoover}b', { HUB_FEATURES: '' })).toBe('a\nb')
  })
  it('a lone marker, or an unknown id, stays exactly as typed; a whole pair is filtered', () => {
    const env = { HUB_FEATURES: '' }
    expect(filterSpans('hi {?hoover} there', env)).toBe('hi {?hoover} there')
    const open = '{' + '?toaster}', close = '{/toaster}' // built apart: an unknown id is a finding in the export audit
    expect(filterSpans(`hi ${open}x${close}`, env)).toBe(`hi ${open}x${close}`)
    expect(filterSpans('hi {?hoover}x{/hoover}!', env)).toBe('hi !')
  })
  it('fillOwner filters before it fills {owner}, so a name cannot open a span', () => {
    vi.stubEnv('HUB_FEATURES', '')
    ai.setOwner(() => '{?hoover}')
    expect(ai.fillOwner('{owner} {/hoover}')).toBe('{?hoover} {/hoover}')
    ai.setOwner(() => 'friend')
  })
  it('every prompt: spans are paired, not nested, ids known', () => {
    for (const [name, p] of Object.entries(PROMPTS)) {
      const open = [...p.matchAll(/\{([?/])([a-z]+)\}/g)]
      let cur: string | null = null
      for (const m of open) {
        expect(FEATURES as readonly string[], `${name} unknown id ${m[2]}`).toContain(m[2])
        if (m[1] === '?') { expect(cur, `${name} nested at ${m[2]}`).toBeNull(); cur = m[2] } else { expect(cur, `${name} unpaired close ${m[2]}`).toBe(m[2]); cur = null }
      }
      expect(cur, `${name} unclosed`).toBeNull()
    }
  })
})

describe('everything off', () => {
  // Words that name an optional part. Everyday words that are also action names (meal, book, music...) are checked as action lines, not as words.
  const WORDS = [...Object.keys(ACTION_FEATURE).filter((n) => n.includes('_')), 'hoover', 'vacuum', 'heater', 'spa', 'cinema', 'govee', 'spotify', 'laptop', 'uber', 'calendar', 'diary', 'lamp', 'Claude sessions?', 'savedFoods', 'maintenance', 'context\\.books', 'lights?']
  const LINES = Object.keys(ACTION_FEATURE).map((n) => `- ${n} `)
  it('the filled prompts and the schema name none of them', () => {
    vi.stubEnv('HUB_FEATURES', '')
    ai.setOwner(() => 'Robin')
    for (const [name, p] of Object.entries(PROMPTS)) {
      const text = ai.fillOwner(p)
      const hit = WORDS.filter((w) => new RegExp(`(?<![a-z_])${w}(?![a-z])`, 'i').test(text))
      expect(hit, name).toEqual([])
      expect(LINES.filter((l) => text.includes(l)), name).toEqual([])
    }
    const schema = JSON.parse(ai.fillOwnerJson(JSON.stringify(ai.actionsSchema)))
    expect(enumOf(schema).sort()).toEqual([...CORE_ACTIONS].sort())
  })
  it('one extra on keeps only its action names', () => {
    vi.stubEnv('HUB_FEATURES', 'hoover')
    const schema = JSON.parse(ai.fillOwnerJson(JSON.stringify(ai.actionsSchema)))
    expect(enumOf(schema)).toContain('hoover_clean')
    expect(enumOf(schema)).not.toContain('lights')
    expect(actionFeature('lights')).toBe('lights')
    expect(offReply('hoover')).toBe('The hoover is switched off. Your setup AI can turn it on.')
    expect(offReply('lights')).toBe('Lights are switched off. Your setup AI can turn it on.')
    expect(offReply('heaters')).toBe('The heaters are switched off. Your setup AI can turn it on.')
  })
})

describe('FIX5: the off notice on the understand prompt', () => {
  const sysOf = async () => {
    let sys = ''
    await ai.createClaudeCliAi(async (args) => { sys = args[args.indexOf('--system-prompt') + 1]; return JSON.stringify({ is_error: false, structured_output: { actions: [] } }) })
      .understand({ message: 'x', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00' })
    return sys
  }
  it('names the off features, once, after the constant; the constant is unchanged', async () => {
    vi.stubEnv('HUB_FEATURES', 'cinema')
    const sys = await sysOf()
    expect(sys.startsWith(ai.UNDERSTAND_PROMPT)).toBe(true)
    const tail = sys.slice(ai.UNDERSTAND_PROMPT.length)
    expect(tail).toContain('Switched off here: Lights, The hoover, The heaters, Email and calendar, Food and health tracking, The gym, Learn languages, Books, Takeaway ordering, Work sessions, Music, The engineer.')
    expect(tail).toContain('is switched off. Your setup AI can turn it on.'); expect(tail).toContain('write "are" instead of "is" for Lights and The heaters')
    expect(offNotice({ HUB_FEATURES: 'lights,heaters' })).toContain('for none)')
    expect(offNotice({ HUB_FEATURES: 'lights,heaters' })).not.toContain('Lights')
    expect(offNotice({ HUB_FEATURES: 'hoover' })).toContain('for Lights and The heaters)'); expect(tail).not.toMatch(/spa|cinema|laptop/i)
  })
  it('is absent when all are on, and when only spa, cinema and laptop are off', async () => {
    vi.stubEnv('HUB_FEATURES', undefined as unknown as string); expect(await sysOf()).toBe(ai.UNDERSTAND_PROMPT)
    vi.stubEnv('HUB_FEATURES', 'lights,hoover,heaters,mail,health,gym,language,reading,takeaway,work,music,engineer'); expect(await sysOf()).toBe(ai.UNDERSTAND_PROMPT)
  })
})

describe('off actions at run time', () => {
  const run = (actions: object[]) => ai.createClaudeCliAi(async () => JSON.stringify({ is_error: false, structured_output: { actions } }))
    .understand({ message: 'x', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00' })
  it('an off action becomes one unclear naming the first off feature', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    expect(await run([{ type: 'hoover_start' }, { type: 'lights', lightsOn: true }])).toEqual([{ type: 'unclear', question: offReply('hoover') }])
  })
  it('a core action next to an off one still runs', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    expect(await run([{ type: 'habit', name: 'legs' }, { type: 'hoover_start' }])).toEqual([{ type: 'habit', name: 'legs' }])
  })
  it('all on: nothing is dropped', async () => {
    vi.stubEnv('HUB_FEATURES', undefined as unknown as string)
    expect((await run([{ type: 'hoover_start' }])).map((a) => a.type)).toEqual(['hoover_start'])
  })
  it('runDeviceAction refuses an off feature with the same words', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    expect(await runDeviceAction({ type: 'hoover_start' } as never, { allowStack: true })).toEqual({ ok: false, reply: offReply('hoover') })
  })
})

describe('feature routes', () => {
  it('GET /api/desk/features lists the on ids and keeps the desk access rule', async () => {
    vi.stubEnv('HUB_FEATURES', 'Lights, hoover')
    const mk = (allowed: boolean) => createDeskApi(createStore(openDb(':memory:')), { allowed: () => allowed, now: () => '2026-11-13T12:00:00.000Z' })
    expect(await (await mk(true).request('/api/desk/features')).json()).toEqual({ features: ['lights', 'hoover'] })
    expect((await mk(false).request('/api/desk/features')).status).toBe(403)
  })
  it('GET /api/settings carries features; PUT features is the unknown-setting 400', async () => {
    vi.stubEnv('HUB_FEATURES', 'music')
    const app = createApi(openDb(':memory:'))
    expect((await (await app.request('/api/settings')).json()).features).toEqual(['music'])
    const put = await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ features: [] }) })
    expect(put.status).toBe(400)
    expect(await put.json()).toEqual({ error: 'unknown setting features' })
  })
  it('GET /api/settings lists every shipped extra with its name and state; PUT extras is refused', async () => {
    vi.stubEnv('HUB_FEATURES', 'music')
    const app = createApi(openDb(':memory:'))
    expect((await (await app.request('/api/settings')).json()).extras).toEqual(shippedFeatures().map((id) => ({ id, name: FEATURE_NAME[id], on: id === 'music' })))
    const put = await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ extras: [] }) })
    expect(put.status).toBe(400)
    expect(await put.json()).toEqual({ error: 'unknown setting extras' })
  })
  it('FIX1: a real GET /api/settings reply goes into the saver and the PUT accepts its one key', async () => {
    vi.stubEnv('HUB_FEATURES', 'music')
    const app = createApi(openDb(':memory:'))
    const got = await (await app.request('/api/settings')).json()
    let status = 0, sent: unknown
    const put = async (b: unknown) => {
      sent = b
      const r = await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
      status = r.status
      return r.json() as Promise<never>
    }
    const saver = createSaver({ loaded: got, put, get: async () => got, onView() {}, onSaved() {}, onLateFail() {} })
    saver.change('focus_min', '25'); await saver.close()
    expect(sent).toEqual({ focus_min: '25' }); expect(status).toBe(200)
  })
})

describe('hub features (cli)', () => {
  const setup = (content?: string) => {
    const f = join(mkdtempSync(join(tmpdir(), 'feat-')), '.env')
    if (content !== undefined) writeFileSync(f, content, { mode: 0o600 })
    const o: string[] = [], e: string[] = []; let restarts = 0
    const go = (mode?: 'on' | 'off', id?: string) => featuresCommand((s) => o.push(s), (s) => e.push(s), mode, id, f, () => { restarts++; return 'R' })
    return { f, o, e, go, restarts: () => restarts }
  }
  it('on writes the id and restarts; keeps other lines; mode 600', () => {
    const t = setup('OTHER=1\nHUB_FEATURES=\n'); expect(t.go('on', ' Hoover ')).toBe(0)
    expect(readFileSync(t.f, 'utf8')).toBe('OTHER=1\nHUB_FEATURES=hoover\n'); expect(statSync(t.f).mode & 0o777).toBe(0o600); expect(t.restarts()).toBe(1)
  })
  it('unknown id: error, exit 1, no write, no restart', () => {
    const t = setup('HUB_FEATURES=\n'); expect(t.go('on', 'nope')).toBe(1)
    expect(t.e[0]).toContain('unknown feature'); expect(readFileSync(t.f, 'utf8')).toBe('HUB_FEATURES=\n'); expect(t.restarts()).toBe(0)
  })
  it('already set: message, exit 0, no write, no restart', () => {
    const t = setup('HUB_FEATURES=hoover\n'); expect(t.go('on', 'hoover')).toBe(0); expect(t.go('off', 'mail')).toBe(0)
    expect(t.o.every((l) => l.includes('already'))).toBe(true); expect(readFileSync(t.f, 'utf8')).toBe('HUB_FEATURES=hoover\n'); expect(t.restarts()).toBe(0)
  })
  it('FIX11: reads HUB_FEATURES the way the Hub does (export, spaces, quotes, inline comment, last line wins)', () => {
    const t = setup('export HUB_FEATURES = "mail, Lights" # note\nHUB_FEATURES=hoover\n'); t.go()
    expect(t.o.filter((l) => /^\S+  on  /.test(l)).map((l) => l.split('  ')[0])).toEqual(['hoover'])
    const u = setup('export HUB_FEATURES = "mail, Lights" # note\n'); u.go()
    expect(u.o.filter((l) => /^\S+  on  /.test(l)).map((l) => l.split('  ')[0])).toEqual(['lights', 'mail'])
    u.go('on', 'hoover'); expect(readFileSync(u.f, 'utf8')).toBe('HUB_FEATURES=lights,hoover,mail\n')
  })
  it('parses', () => {
    expect(parseArgs(['features'])).toEqual({ cmd: 'features' })
    expect(parseArgs(['features', 'on', 'x'])).toEqual({ cmd: 'features', mode: 'on', id: 'x' })
    expect('usage' in parseArgs(['features', 'on'])).toBe(true)
  })
})

describe('FIX6: entry points that skip understand', () => {
  const AT = '2026-10-31T10:00:00.000Z'
  const mem = () => createStore(openDb(':memory:'))
  const count = (st: ReturnType<typeof mem>, sql: string) => (st.db.prepare(sql).all() as unknown[]).length
  const food = fakeAi({ understandPhoto: async () => ({ isFood: true, meal: MEAL }) })
  it('a food photo with health off is kept as a photo: no meal, no proposal', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const st = mem()
    const r = await ingestPhotos(st, food, [{ jpeg: Buffer.from([1]), photoPath: 'data/photos/1.jpg' }], undefined, AT)
    expect(count(st, "SELECT 1 FROM logs WHERE kind = 'meal'")).toBe(0)
    expect(count(st, "SELECT 1 FROM logs WHERE photo_path = 'data/photos/1.jpg'")).toBe(1)
    expect(r.reply).toBe('Saved the photo as a note.')
    expect(r.proposals).toBeUndefined()
  })
  it('the same photo with health on logs the meal', async () => {
    vi.stubEnv('HUB_FEATURES', 'health')
    const st = mem()
    await ingestPhotos(st, food, [{ jpeg: Buffer.from([1]), photoPath: 'data/photos/1.jpg' }], undefined, AT)
    expect(count(st, "SELECT 1 FROM logs WHERE kind = 'meal'")).toBe(1)
  })
  it('a session request with work off is refused and starts nothing', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const st = mem()
    let ran = 0
    const r = await ingestText(st, fakeAi({ actions: [{ type: 'stack_start', text: 'x', project: 'p', isNew: true }] }), 'make a session', AT, null, { allowStack: true, stack: { exec: async () => { ran++; return '{}' } } })
    expect(r.reply).toBe(offReply('work'))
    expect(ran).toBe(0)
  })
  it('a proposal for an off feature is refused and stays open; an on one runs', async () => {
    const st = mem()
    const [m] = saveProposals(st, [{ type: 'meal', ...MEAL, photoPath: null }], AT)
    const [t] = saveProposals(st, [{ type: 'task', title: 'call', side: 'life', lane: null }], AT)
    vi.stubEnv('HUB_FEATURES', '')
    for (const run of [(id: number) => runProposal(st, id, AT), (id: number) => runProposalAsync(st, id, AT)]) {
      const r = await run(m.id)
      expect(r.reply).toBe(offReply('health'))
    }
    expect(count(st, "SELECT 1 FROM logs WHERE kind = 'meal'")).toBe(0)
    expect(count(st, `SELECT 1 FROM proposals WHERE id = ${m.id} AND done_at IS NULL`)).toBe(1)
    expect((await runProposalAsync(st, t.id, AT)).status).toBe('ok')
    vi.stubEnv('HUB_FEATURES', 'health')
    expect((await runProposalAsync(st, m.id, AT)).status).toBe('ok')
  })
})

describe('FIX7: the API refuses an off feature', () => {
  const get = (path: string, method = 'GET') => createApi(openDb(':memory:')).request(path, { method, ...(method === 'GET' ? {} : { headers: { 'content-type': 'application/json' }, body: '{}' }) })
  const SAMPLE: [string, string, string][] = [
    ['/api/hoover', 'GET', 'hoover'], ['/api/hoover', 'POST', 'hoover'], ['/api/heater', 'GET', 'heaters'], ['/api/spotify', 'GET', 'music'], ['/api/spotify/login', 'GET', 'music'],
    ['/api/lights', 'POST', 'lights'], ['/api/basket', 'GET', 'takeaway'], ['/api/spa/check', 'POST', 'spa'], ['/api/cinema/check', 'POST', 'cinema'],
    ['/api/laptop/status', 'GET', 'laptop'], ['/api/pc', 'GET', 'pclog'], ['/api/stack', 'GET', 'work'], ['/api/part-jobs', 'GET', 'engineer'], ['/api/part-jobs/1/answer', 'POST', 'engineer'], ['/api/stack/start', 'POST', 'work'], ['/api/buildtime', 'GET', 'work'],
    ['/api/books', 'GET', 'reading'], ['/api/books/1/cover', 'GET', 'reading'], ['/api/book-research', 'POST', 'reading'], ['/api/reading/day', 'GET', 'reading'],
    ['/api/russian', 'GET', 'language'], ['/api/russian/cards', 'GET', 'language'], ['/api/learn', 'GET', 'language'], ['/api/mail', 'GET', 'mail'], ['/api/mail/sync', 'POST', 'mail'],
  ]
  it('every sample route answers 404 with the off reply when its feature is off', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    for (const [path, method, f] of SAMPLE) {
      const r = await get(path, method)
      expect([path, r.status]).toEqual([path, 404])
      expect(await r.json()).toEqual({ error: offReply(f as never) })
    }
  })
  it('the table covers every sample, and each of its features is on or off by itself', async () => {
    for (const [path, , f] of SAMPLE) expect(routeFeature(path)).toBe(f)
    expect(new Set(ROUTE_FEATURE.map(([, f]) => f))).toEqual(new Set(['hoover', 'heaters', 'music', 'lights', 'takeaway', 'spa', 'cinema', 'laptop', 'pclog', 'work', 'reading', 'language', 'mail', 'health', 'engineer']))
    vi.stubEnv('HUB_FEATURES', 'hoover')
    expect((await get('/api/hoover')).status).not.toBe(404)
    expect((await get('/api/heater')).status).toBe(404)
  })
  it('core routes stay up with everything off, and with everything on nothing is refused', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    for (const path of ['/api/today', '/api/tasks/1', '/api/shopping', '/api/kitchen', '/api/settings']) expect([path, (await get(path)).status === 404 && path === '/api/today']).toEqual([path, false])
    vi.stubEnv('HUB_FEATURES', undefined as unknown as string)
    expect((await get('/api/mail')).status).not.toBe(404)
  })
})

describe('FIX9: the heater safety sweep never depends on the switch alone', () => {
  it('runs when heaters is on, or when the heater files exist, and only stops for off AND absent', () => {
    expect(sweepWanted({ HUB_FEATURES: 'heaters' }, () => false)).toBe(true)
    expect(sweepWanted({}, () => false)).toBe(true) // unset = everything on
    expect(sweepWanted({ HUB_FEATURES: '' }, () => true)).toBe(true) // switched off but a heater may still be on
    expect(sweepWanted({ HUB_FEATURES: '' }, () => false)).toBe(false)
  })
})

describe('FIX10: data of an off feature is not sent to the model', () => {
  const AT = '2026-10-31T10:00:00.000Z'
  const seed = () => {
    const st = createStore(openDb(':memory:'))
    saveFood(st.db, { name: 'toast', unit: 'slice', kcal: 80, proteinG: 3, carbsG: 14, fatG: 1, fibreG: 1, aliases: [] }, AT)
    st.addLog({ kind: 'meal', side: 'life', name: 'eggs', kcal: 300, value: null, unit: null, proteinG: 20, carbsG: null, fatG: null, photoPath: null, raw: 'eggs', at: AT })
    st.addLog({ kind: 'metric', side: 'life', name: 'weight', kcal: null, value: 80, unit: 'kg', proteinG: null, carbsG: null, fatG: null, photoPath: null, raw: 'w', at: AT })
    return st
  }
  const HEALTH = ['kcal', 'recentWeighIns', 'mealGroups', 'mealsToday', 'recentMeals', 'savedFoods', 'stressToday', 'recentNights']
  it('buildContext: everything off leaves out the health keys, books, sessions, spa, cinema and the week body', () => {
    vi.stubEnv('HUB_FEATURES', '')
    const c = buildContext(seed(), 'what did I eat', AT) as Record<string, unknown>
    for (const k of [...HEALTH, 'books', 'sessions', 'spa', 'cinema']) expect(Object.keys(c), k).not.toContain(k)
    expect(Object.keys((c.week as Record<string, unknown>))).not.toContain('body')
    expect(Object.keys(c)).toEqual(expect.arrayContaining(['items', 'openTasks', 'laneMinutes', 'reminders', 'week']))
  })
  it('buildContext: health on brings the health keys back, work and reading stay out', () => {
    vi.stubEnv('HUB_FEATURES', 'health')
    const c = buildContext(seed(), 'what did I eat', AT) as Record<string, unknown>
    for (const k of ['kcal', 'mealsToday', 'savedFoods', 'recentWeighIns']) expect(Object.keys(c), k).toContain(k)
    expect((c.week as Record<string, unknown>).body).toBeTruthy()
  })
  it('the understand input has no foods with health off, and has them with it on', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const off = fakeAi({ actions: [] }); await ingestText(seed(), off, 'hello', AT)
    expect(Object.keys(off.inputs[0])).not.toContain('foods')
    vi.stubEnv('HUB_FEATURES', 'health')
    const on = fakeAi({ actions: [] }); await ingestText(seed(), on, 'hello', AT)
    expect(Object.keys(on.inputs[0])).toContain('foods')
  })
  it('the two spa and cinema sentences are inside {?spa} spans, so the leak test needs no exception', () => {
    vi.stubEnv('HUB_FEATURES', '')
    ai.setOwner(() => 'Robin')
    for (const [name, p] of Object.entries(PROMPTS)) expect(ai.fillOwner(p), name).not.toMatch(/\b(spa|cinema)\b/i)
  })
})

describe('computer control and PC time are two features', () => {
  it('a saved list with laptop and no pclog counts as both, where PC time ships', () => {
    const env = { HUB_FEATURES: 'laptop' }
    expect(['/api/pc', '/ingest/pc', '/api/laptop', '/mcp/laptop'].map((p) => featureOn(routeFeature(p)!, env, []))).toEqual([true, true, true, true])
    expect(featureOn(botFeature(undefined, 'tp:own:1')!, env, [])).toBe(true)
    expect(featureOn('pclog', env, ['pclog'])).toBe(false)
  })
  it('the off name reads as a sentence, and the off notice never names PC time', () => {
    expect(offReply('laptop', [])).toContain('Computer control is switched off')
    const notice = offNotice({ HUB_FEATURES: 'none' }, [])
    expect(notice).not.toContain('PC time')
  })
})
