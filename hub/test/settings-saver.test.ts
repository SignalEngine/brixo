// The Settings save queue against the real Hub API in memory: one key per request, only keys he changed, every failure said.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createSaver, type SaveView } from '../web/src/settings/saver.js'
import type { Settings } from '../web/src/types.js'

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] }) })
afterEach(() => { vi.useRealTimers(); vi.unstubAllEnvs() })
const settle = async () => { for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r)) }
const wait = async (ms: number) => { await vi.advanceTimersByTimeAsync(ms); await settle() }

type Fault = 'lost' | 'landed' | '500' // lost: never reached the Hub; landed: written, but the answer was lost
const mk = async () => {
  const api = createApi(createStore(openDb(':memory:')).db, {})
  const call = async (init?: RequestInit) => {
    const res = await api.request('/api/settings', init)
    const json = await res.json()
    if (!res.ok) throw Object.assign(new Error('refused'), { status: res.status, detail: (json as { error?: string }).error ?? null })
    return json as Settings
  }
  const write = (body: unknown) => call({ method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const sent: Record<string, string>[] = []
  const inits: (RequestInit | undefined)[] = []
  const net = { put: [] as Fault[], getDown: false, getHeld: false, held: false, release: [] as (() => void)[] }
  const put = async (body: Partial<Settings>, init: RequestInit) => {
    sent.push(body as Record<string, string>); inits.push(init)
    if (net.held) await new Promise<void>((r) => net.release.push(r))
    const fault = net.put.shift()
    if (fault === 'lost') throw new TypeError('network')
    if (fault === '500') throw Object.assign(new Error('boom'), { status: 500, detail: null })
    const reply = await write(body)
    if (fault === 'landed') throw new TypeError('network')
    return reply
  }
  const get = async (init: RequestInit) => {
    inits.push(init)
    if (net.getDown) throw new TypeError('network')
    const reply = await call()
    if (net.getHeld) await new Promise<void>((r) => net.release.push(r)) // read now, delivered late
    return reply
  }
  const views: SaveView[] = []
  const saved: Settings[] = []
  const late: string[] = []
  const loaded = await call()
  const saver = createSaver({ loaded, put, get, onView: (v) => views.push(v), onSaved: (s) => saved.push(s), onLateFail: (t) => late.push(t) })
  const view = () => saver.view()
  const open = () => { net.held = net.getHeld = false; net.release.splice(0).forEach((r) => r()) }
  return { saver, sent, inits, net, views, saved, late, loaded, view, open, write, hub: () => call() }
}

describe('one key at a time', () => {
  it('shows the value at once and sends one request at a time, each with one key; a newer value replaces an unsent one', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('focus_min', '25')
    expect(r.view().settings.focus_min).toBe('25')
    r.saver.change('break_min', '6'); r.saver.change('break_min', '7')
    await settle()
    expect(r.sent).toEqual([{ focus_min: '25' }])
    r.open(); await settle()
    expect(r.sent).toEqual([{ focus_min: '25' }, { break_min: '7' }])
    expect((await r.hub()).break_min).toBe('7')
  })
  it('health off: change one thing, then turn health on: the water nudge default follows health', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = await mk()
    expect(r.loaded.water_nudge).toBe('off')
    r.saver.change('focus_min', '25'); await settle()
    expect(r.sent).toEqual([{ focus_min: '25' }])
    vi.stubEnv('HUB_FEATURES', 'work,health')
    const after = await r.hub()
    expect(after.focus_min).toBe('25'); expect(after.water_nudge).toBe('on')
  })
  it('sending the whole loaded copy would pin the default (why only changed keys go up)', async () => {
    vi.stubEnv('HUB_FEATURES', 'work')
    const r = await mk()
    await r.write({ water_nudge: r.loaded.water_nudge })
    vi.stubEnv('HUB_FEATURES', 'work,health')
    expect((await r.hub()).water_nudge).toBe('off')
  })
  it('off then on, both tapped before the first reply, sends both and the Hub ends on "on"', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('bubbles', 'off'); r.saver.change('bubbles', 'on')
    r.open(); await settle()
    expect(r.sent).toEqual([{ bubbles: 'off' }, { bubbles: 'on' }])
    expect((await r.hub()).bubbles).toBe('on')
  })
  it('a value equal to the saved one, or to the one already out, is not sent', async () => {
    const r = await mk()
    r.saver.change('focus_min', '20'); await settle()
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('focus_min', '25')
    r.open(); await settle()
    expect(r.sent).toEqual([{ focus_min: '25' }])
  })
  it('a delayed value waits 600 ms after the last change; flush sends it now', async () => {
    const r = await mk()
    r.saver.change('water_goal_ml', '2100', 600); await wait(400)
    r.saver.change('water_goal_ml', '2200', 600); await wait(599)
    expect(r.sent).toEqual([])
    await wait(1)
    expect(r.sent).toEqual([{ water_goal_ml: '2200' }])
    r.saver.change('water_goal_ml', '2300', 600); r.saver.flush(); await settle()
    expect(r.sent).toHaveLength(2)
  })
  it('a voice pick goes up', async () => {
    const r = await mk()
    r.saver.change('voice_id', 'abcdefghij0123456789'); await settle()
    expect((await r.hub()).voice_id).toBe('abcdefghij0123456789')
  })
  it('its requests give up after a time limit, and a write survives the page closing', async () => {
    const r = await mk()
    r.net.put = ['lost']
    r.saver.change('focus_min', '25'); await settle()
    expect(r.inits[0]!.keepalive).toBe(true)
    expect(r.inits.map((i) => i!.signal instanceof AbortSignal)).toEqual([true, true])
  })
})

describe('row states', () => {
  it('"saving" turns slow after 1 second; "saved" comes after the reply and goes after 2.2 s', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('focus_min', '25')
    expect(r.view().rows.focus_min).toEqual({ state: 'saving', slow: false })
    await wait(1000)
    expect(r.view().rows.focus_min).toEqual({ state: 'saving', slow: true })
    r.open(); await settle()
    expect(r.view().rows.focus_min).toEqual({ state: 'saved' })
    await wait(2200)
    expect(r.view().rows.focus_min).toBeUndefined()
  })
  it('a second value that waited behind the first shows slow too', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('water_nudge', 'off')
    r.saver.change('water_nudge', 'on')
    r.net.release.shift()!(); await settle()
    expect(r.view().rows.water_nudge).toEqual({ state: 'saving', slow: false })
    await wait(1000)
    expect(r.view().rows.water_nudge).toEqual({ state: 'saving', slow: true })
  })
  it('no "saved" while a newer value for the key still waits', async () => {
    const r = await mk()
    r.saver.change('water_goal_ml', '2100')
    r.saver.change('water_goal_ml', '2200', 600); await settle()
    expect(r.view().rows.water_goal_ml?.state).not.toBe('saved')
    expect(r.view().settings.water_goal_ml).toBe('2200')
  })
  it('the reply keeps features and extras, brings in another device\'s change, and reaches onSaved', async () => {
    const r = await mk()
    await r.write({ break_min: '9' }) // another device
    r.saver.change('focus_min', '25'); await settle()
    expect(r.view().settings.break_min).toBe('9')
    expect(r.view().settings.extras).toEqual(r.loaded.extras)
    expect(r.view().settings.features).toEqual(r.loaded.features)
    expect(r.saved.at(-1)).toMatchObject({ focus_min: '25', break_min: '9', extras: r.loaded.extras })
  })
})

describe('refused', () => {
  const failed = (text: string) => ({ state: 'failed', text, retry: false })
  it('the old value returns with the reason, and there is no Try again', async () => {
    const r = await mk()
    await r.write({ client_min: '0' })
    r.saver.change('own_min', '0'); await settle()
    expect(r.view().settings.own_min).toBe('120')
    expect(r.view().rows.own_min).toEqual(failed("Not saved, so it is back at 120 min. Client work and own projects can't both be 0."))
    r.saver.change('assistant_name', '1234'); await settle()
    expect(r.view().rows.assistant_name).toEqual(failed('Not saved, so it is back at Brixo. Use 1 to 12 letters, and not your own name.'))
    r.saver.change('water_goal_ml', '10'); await settle()
    expect(r.view().rows.water_goal_ml).toEqual(failed('Not saved, so it is back at 2000 ml. water_goal_ml must be a whole number of ml, 500-6000'))
    expect(r.view().offline).toBe(false)
  })
  it('a new change to the row clears the failure', async () => {
    const r = await mk()
    r.saver.change('water_goal_ml', '10'); await settle()
    r.saver.change('water_goal_ml', '2100')
    expect(r.view().rows.water_goal_ml?.state).toBe('saving')
  })
})

describe('no answer', () => {
  it('the write landed anyway: saved', async () => {
    const r = await mk()
    r.net.put = ['landed']
    r.saver.change('water_goal_ml', '2100'); await settle()
    expect(r.view().rows.water_goal_ml).toEqual({ state: 'saved' })
    expect(r.view().settings.water_goal_ml).toBe('2100')
  })
  it('the Hub has another value: it returns, with Try again, which re-sends what he wanted; the queue carries on', async () => {
    const r = await mk()
    r.net.put = ['500']
    r.saver.change('water_goal_ml', '2100'); r.saver.change('focus_min', '25'); await settle()
    expect(r.view().rows.water_goal_ml).toEqual({ state: 'failed', text: 'Not saved, so it is back at 2000 ml.', retry: true })
    expect((await r.hub()).focus_min).toBe('25')
    expect(r.view().offline).toBe(false)
    r.saver.retry('water_goal_ml'); await settle()
    expect((await r.hub()).water_goal_ml).toBe('2100')
  })
  it('the check fails too: offline, the saved value, and nothing else is sent', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('water_goal_ml', '2100'); r.saver.change('focus_min', '25'); r.saver.change('break_min', '8', 600); await settle()
    await wait(600)
    const lost = { state: 'failed', text: 'Your computer did not answer.', retry: true }
    expect(r.sent).toEqual([{ water_goal_ml: '2100' }])
    expect(r.view().rows).toMatchObject({ water_goal_ml: lost, focus_min: lost, break_min: lost })
    expect(r.view().settings).toMatchObject({ water_goal_ml: '2000', focus_min: '20', break_min: '5' })
    expect(r.view().offline).toBe(true)
  })
  it('reload re-sends what the Hub still has unchanged, and drops what another device changed', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('water_goal_ml', '2100'); r.saver.change('focus_min', '25'); await settle()
    await r.saver.reload(); await settle()
    expect(r.view().offline).toBe(true)
    r.net.getDown = false
    await r.write({ focus_min: '30' }) // another device
    await r.saver.reload(); await settle()
    expect(r.view().offline).toBe(false)
    expect(await r.hub()).toMatchObject({ water_goal_ml: '2100', focus_min: '30' })
    expect(r.view().rows.focus_min).toBeUndefined()
    expect(r.view().settings.focus_min).toBe('30')
  })
  it('an answered request clears offline', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('focus_min', '25'); await settle()
    r.net.getDown = false
    r.saver.change('break_min', '6'); await settle()
    expect(r.view().offline).toBe(false)
  })
})

describe('closed early', () => {
  it('close sends what waits, stops drawing, and resolves when the queue is empty', async () => {
    const r = await mk()
    r.saver.change('water_goal_ml', '2100', 600)
    let done = false
    const closed = r.saver.close().then(() => { done = true })
    const drawn = r.views.length
    await settle(); await closed
    expect(done).toBe(true); expect(r.views).toHaveLength(drawn)
    expect((await r.hub()).water_goal_ml).toBe('2100'); expect(r.saved).toHaveLength(1)
    expect(r.late).toEqual([])
  })
  it('a failure after close says so, with the value that is still there', async () => {
    const r = await mk()
    r.net.put = ['lost']
    r.saver.change('water_goal_ml', '2100', 600); await r.saver.close()
    expect(r.late).toEqual(['Water goal was not saved. It is still 2000 ml.'])
  })
  it('and says "may not" when the check got no answer', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('water_goal_ml', '2100', 600); await r.saver.close()
    expect(r.late).toEqual(['Water goal may not be saved. Your computer did not answer.'])
  })
  it('names every lost change, not only the last', async () => {
    const r = await mk()
    r.net.put = ['500', '500']
    r.saver.change('focus_min', '25', 600); r.saver.change('break_min', '8', 600); await r.saver.close()
    expect(r.late.at(-1)).toBe('Focus block was not saved. It is still 20 min. Break was not saved. It is still 5 min.')
  })
  it('close waits for a reload and what it re-sends', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('focus_min', '25'); await settle()
    r.net.getDown = false; r.net.getHeld = true
    void r.saver.reload(); await settle()
    let done = false
    const closed = r.saver.close().then(() => { done = true })
    await settle(); expect(done).toBe(false)
    r.open(); await closed
    expect((await r.hub()).focus_min).toBe('25')
  })
  it('hide puts every waiting change on the wire at once, while the first is still out', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('break_min', '8', 600); r.saver.change('water_goal_ml', '2100', 600)
    r.saver.hide()
    expect(r.sent).toEqual([{ focus_min: '25' }, { break_min: '8' }, { water_goal_ml: '2100' }])
    expect(r.inits.every((i) => i!.keepalive)).toBe(true)
    r.open(); await settle()
    expect(await r.hub()).toMatchObject({ focus_min: '25', break_min: '8', water_goal_ml: '2100' })
    expect(r.view().rows).toMatchObject({ focus_min: { state: 'saved' }, break_min: { state: 'saved' } })
  })
})

describe('orders that used to lose a change', () => {
  it('moving minutes from one work lane to the other goes up as one pair, so neither is refused', async () => {
    const r = await mk()
    await r.write({ client_min: '15', own_min: '0' }); r.saver.reload(); await settle()
    r.saver.change('client_min', '0', 600); r.saver.change('own_min', '15', 900)
    await wait(600); await wait(300)
    expect(r.sent[0]).toEqual({ client_min: '0', own_min: '15' })
    expect(await r.hub()).toMatchObject({ client_min: '0', own_min: '15' })
    expect(r.view().rows).toMatchObject({ client_min: { state: 'saved' }, own_min: { state: 'saved' } })
  })
  it('a newer value waits for one that hide() sent, so the old one cannot land last', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('break_min', '8')
    r.saver.hide()
    r.saver.change('break_min', '10')
    r.net.held = false; r.net.release.shift()!(); await settle() // focus_min is done; the break 8 still hangs
    expect(r.sent.map((b) => b.break_min).filter(Boolean)).toEqual(['8'])
    r.open(); await settle()
    expect((await r.hub()).break_min).toBe('10')
    expect(r.view().rows.break_min).toEqual({ state: 'saved' })
  })
  it('a tap back to the saved value is sent when hide() already put another value on the wire', async () => {
    const r = await mk()
    const was = String(r.loaded.break_min)
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('break_min', '8'); r.saver.hide()
    r.saver.change('break_min', was)
    r.open(); await settle()
    expect((await r.hub()).break_min).toBe(was)
    expect(r.view().settings.break_min).toBe(was)
  })
  it('a lane tapped back while the other lane carries its new value is sent, and waits for both lanes of a stray', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('client_min', '255', 600); r.saver.change('own_min', '135', 800); await wait(600)
    expect(r.sent[0]).toEqual({ client_min: '255', own_min: '135' })
    r.saver.change('own_min', String(r.loaded.own_min)); r.open(); await settle()
    expect((await r.hub()).own_min).toBe(String(r.loaded.own_min))

    const q = await mk()
    q.net.held = true
    q.saver.change('focus_min', '25'); q.saver.change('own_min', '135'); q.saver.change('client_min', '255'); q.saver.hide()
    q.saver.change('own_min', '150')
    q.net.held = false; q.net.release.splice(0, 2).forEach((f) => f()); await settle() // client_min's stray, which also holds own_min 135, still hangs
    q.open(); await settle()
    expect((await q.hub()).own_min).toBe('150')
  })
  it('a tap back is sent even when the copy sent by hide() already landed', async () => {
    const r = await mk()
    const was = String(r.loaded.break_min)
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('break_min', '8'); r.saver.hide()
    r.net.held = false; r.net.release.splice(-1).forEach((f) => f()); await settle()
    r.saver.change('break_min', was); r.open(); await settle()
    expect((await r.hub()).break_min).toBe(was)
  })
  it('Try again on one work lane takes the other failed lane with it', async () => {
    const r = await mk()
    await r.write({ client_min: '15', own_min: '0' }); r.saver.reload(); await settle()
    r.net.put = ['lost', 'lost']; r.net.getDown = true
    r.saver.change('client_min', '0', 600); r.saver.change('own_min', '15', 600); r.saver.flush(); await settle()
    expect(r.view().rows.client_min?.state).toBe('failed'); expect(r.view().rows.own_min?.state).toBe('failed')
    r.net.put = []; r.net.getDown = false
    r.saver.retry('client_min'); await settle()
    const hub = await r.hub()
    expect([hub.client_min, hub.own_min]).toEqual(['0', '15'])
  })
  it("the banner's Try again, then Close while the computer is still off, says what was lost", async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('focus_min', '25'); await settle()
    void r.saver.reload(); await r.saver.close()
    expect(r.late.join()).toContain('may not be saved')
  })
  it('leaving the app right after closing Settings still puts every change on the wire', async () => {
    const r = await mk()
    r.net.held = true
    r.saver.change('focus_min', '25'); r.saver.change('break_min', '8'); r.saver.change('water_goal_ml', '2100')
    void r.saver.close(); r.saver.hide()
    expect(r.sent).toEqual([{ focus_min: '25' }, { break_min: '8' }, { water_goal_ml: '2100' }])
    r.open(); await settle()
  })
})

describe('no stale or raw values', () => {
  it('a slow reload answer does not undo a save made while it was out', async () => {
    const r = await mk()
    r.net.put = ['lost']; r.net.getDown = true
    r.saver.change('focus_min', '25'); await settle()
    r.net.getDown = false; r.net.getHeld = true
    const again = r.saver.reload(); await settle()
    r.saver.change('focus_min', '30'); await settle()
    r.open(); await again; await settle()
    expect((await r.hub()).focus_min).toBe('30')
    expect(r.view().settings.focus_min).toBe('30'); expect(r.saved.at(-1)!.focus_min).toBe('30')
  })
  it('after no answer, choosing the old value again is sent, because the lost one may have landed', async () => {
    const r = await mk()
    r.net.put = ['landed']; r.net.getDown = true
    r.saver.change('focus_min', '25'); await settle()
    r.net.getDown = false
    r.saver.change('focus_min', '20'); await settle()
    expect((await r.hub()).focus_min).toBe('20')
  })
  it('a voice that was not saved never shows its id', async () => {
    const r = await mk()
    r.net.put = ['500', '500']
    r.saver.change('voice_id', 'abcdefghij0123456789'); await settle()
    expect(r.view().rows.voice_id).toMatchObject({ text: 'Not saved, so the old one is still in use.' })
    r.saver.change('voice_id', 'abcdefghij0123456780', 600); await r.saver.close()
    expect(r.late).toEqual(['His voice was not saved. The old one is still in use.'])
  })
})
