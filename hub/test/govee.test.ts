import { describe, it, expect } from 'vitest'
import { COLOURS, createGovee, matchLamps, NOT_CONFIGURED } from '../src/govee.js'

const wait = async () => {} // no real 550 ms pauses; the pacing has its own test with a fake clock

const cap = (type: string, instance: string) => ({ type: `devices.capabilities.${type}`, instance })
const FULL = [cap('on_off', 'powerSwitch'), cap('range', 'brightness'), cap('color_setting', 'colorRgb'), cap('color_setting', 'colorTemperatureK')]
// Robin's real lamps (names and models from the plan).
const DEVICES = [
  { sku: 'H6076', device: 'AA:01', deviceName: 'Floor Lamp', capabilities: FULL },
  { sku: 'H6009', device: 'AA:02', deviceName: 'bedroom lamp', capabilities: FULL },
  { sku: 'H6062', device: 'AA:03', deviceName: 'Wall light', capabilities: FULL },
  { sku: 'H61D5', device: 'AA:04', deviceName: 'Rope Light', capabilities: FULL },
  { sku: 'H6099', device: 'AA:05', deviceName: 'TV Backlight 3', capabilities: FULL },
]
const stateOf = (d: { sku: string; device: string }, on = 1) => ({ requestId: 'x', msg: 'success', code: 200, payload: { sku: d.sku, device: d.device, capabilities: [
  { ...cap('online', 'online'), state: { value: true } }, { ...cap('on_off', 'powerSwitch'), state: { value: on } }, { ...cap('range', 'brightness'), state: { value: 60 } },
  { ...cap('color_setting', 'colorRgb'), state: { value: 255 } }, { ...cap('color_setting', 'colorTemperatureK'), state: { value: 0 } },
] } })

type Call = { path: string; method: string; headers: Record<string, string>; body: any; at: number }
const fake = (o: { devices?: unknown[]; failControl?: string[]; devicesStatus?: number; slowMs?: number } = {}) => {
  const calls: Call[] = []
  let active = 0, maxActive = 0
  const f = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input))
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ path: u.origin + u.pathname, method: init?.method ?? 'GET', headers: init?.headers as Record<string, string>, body, at: Date.now() })
    active++; maxActive = Math.max(maxActive, active)
    await new Promise((r) => setTimeout(r, o.slowMs ?? 0))
    active--
    if (u.pathname.endsWith('/user/devices')) return new Response(JSON.stringify({ code: 200, message: 'success', data: o.devices ?? DEVICES }), { status: o.devicesStatus ?? 200 })
    if (u.pathname.endsWith('/device/state')) return new Response(JSON.stringify(stateOf(body.payload, body.payload.device === 'AA:02' ? 0 : 1)))
    if (u.pathname.endsWith('/device/control')) return o.failControl?.includes(body.payload.device) ? new Response('{}', { status: 429 }) : new Response(JSON.stringify({ code: 200, msg: 'success' }))
    throw new Error(`unexpected ${u.pathname}`)
  }) as typeof fetch
  return { f, calls, max: () => maxActive }
}
const controls = (calls: Call[]) => calls.filter((c) => c.path.endsWith('/device/control'))

describe('govee', () => {
  it('not configured: the one-line reply, no call', async () => {
    const { f, calls } = fake()
    const g = createGovee({ apiKey: undefined, fetch: f })
    expect(g.configured).toBe(false)
    expect(await g.set({ on: false })).toMatchObject({ ok: false, reply: NOT_CONFIGURED })
    expect(NOT_CONFIGURED).toBe("Govee isn't connected yet.")
    expect(calls).toHaveLength(0)
  })
  it('control body shape: requestId uuid, sku, device, one capability; key in the header', async () => {
    const { f, calls } = fake()
    const r = await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ name: 'bedroom lamp', on: false })
    expect(r).toMatchObject({ ok: true, reply: 'Bedroom lamp off.' })
    const [c] = controls(calls)
    expect(c.path).toBe('https://openapi.api.govee.com/router/api/v1/device/control')
    expect(c.method).toBe('POST')
    expect(c.headers['Govee-API-Key']).toBe('KEY')
    expect(c.body.requestId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/)
    expect(c.body.payload).toEqual({ sku: 'H6009', device: 'AA:02', capability: { type: 'devices.capabilities.on_off', instance: 'powerSwitch', value: 0 } })
    expect(controls(calls)).toHaveLength(1)
  })
  it('on, brightness, colour, warm and cool map to the documented capabilities', async () => {
    const { f, calls } = fake()
    const g = createGovee({ apiKey: 'KEY', fetch: f, wait })
    await g.set({ name: 'floor lamp', on: true, brightness: 140, colour: 'Blue' })
    await g.set({ name: 'floor lamp', colour: 'warm' })
    await g.set({ name: 'floor lamp', colour: 'cool' })
    const ON = { type: 'devices.capabilities.on_off', instance: 'powerSwitch', value: 1 }
    expect(controls(calls).map((c) => c.body.payload.capability)).toEqual([
      ON,
      { type: 'devices.capabilities.range', instance: 'brightness', value: 100 },
      { type: 'devices.capabilities.color_setting', instance: 'colorRgb', value: 0x0000ff },
      ON, // a colour alone still sends the power-on first
      { type: 'devices.capabilities.color_setting', instance: 'colorTemperatureK', value: 2700 },
      ON,
      { type: 'devices.capabilities.color_setting', instance: 'colorTemperatureK', value: 6500 },
    ])
  })
  it('off with a colour or brightness is refused, nothing sent', async () => {
    const { f, calls } = fake()
    const g = createGovee({ apiKey: 'KEY', fetch: f, wait })
    for (const a of [{ brightness: 50 }, { colour: 'red' }, { colour: 'warm' }, { brightness: 50, colour: 'red' }]) {
      expect(await g.set({ name: 'floor lamp', on: false, ...a })).toEqual({ ok: false, reply: "Can't set brightness or colour while switching off." })
      expect(await g.set({ on: false, ...a })).toMatchObject({ ok: false })
    }
    expect(calls).toHaveLength(0)
  })
  it('twelve colour names', () => expect(Object.keys(COLOURS)).toHaveLength(12))
  it('a capability the lamp does not list is refused, nothing sent', async () => {
    const { f, calls } = fake({ devices: [{ sku: 'H5080', device: 'BB:01', deviceName: 'Plug', capabilities: [cap('on_off', 'powerSwitch')] }] })
    const r = await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ name: 'plug', colour: 'red' })
    expect(r).toMatchObject({ ok: false, reply: "Plug can't change colour." })
    expect(controls(calls)).toHaveLength(0)
    expect((await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ name: 'plug', brightness: 50 })).reply).toBe("Plug can't change brightness.")
  })
  it('an unknown colour or lamp name is refused, nothing sent', async () => {
    const { f, calls } = fake()
    const g = createGovee({ apiKey: 'KEY', fetch: f, wait })
    expect((await g.set({ name: 'floor lamp', colour: 'beige' })).reply).toBe("I don't know the colour beige.")
    expect((await g.set({ name: 'garage', on: true })).reply).toBe("I don't know a lamp called garage.")
    expect(controls(calls)).toHaveLength(0)
  })
  it('no name = all lights, the lamps side by side; the device list is fetched once (10 min cache)', async () => {
    const { f, calls, max } = fake({ slowMs: 5 })
    const g = createGovee({ apiKey: 'KEY', fetch: f, wait })
    expect(await g.set({ on: false })).toMatchObject({ ok: true, reply: 'All lights off.' })
    await g.set({ on: true })
    expect(controls(calls)).toHaveLength(10)
    expect(max()).toBe(5)
    expect(calls.filter((c) => c.path.endsWith('/user/devices'))).toHaveLength(1)
  })
  it('the device list is fetched again after 10 minutes', async () => {
    let t = 0
    const { f, calls } = fake()
    const g = createGovee({ apiKey: 'KEY', fetch: f, now: () => t, wait })
    await g.set({ on: false }); t = 10 * 60_000 + 1; await g.set({ on: false })
    expect(calls.filter((c) => c.path.endsWith('/user/devices'))).toHaveLength(2)
  })
  it('partial all off names the lamp that did not answer', async () => {
    const { f } = fake({ failControl: ['AA:04'] })
    const r = await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ on: false })
    expect(r).toMatchObject({ ok: false, reply: "4 of 5 off. Rope Light didn't answer.", failed: ['Rope Light'] })
  })
  it('one lamp that does not answer', async () => {
    const { f } = fake({ failControl: ['AA:04'] })
    expect(await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ name: 'rope light', on: true })).toMatchObject({ ok: false, reply: "Rope Light didn't answer." })
  })
  it('a vague name asks which lamp', async () => {
    const { f, calls } = fake()
    expect((await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ name: 'lamp', on: true })).reply).toBe('Which one: Floor Lamp or bedroom lamp?')
    expect(controls(calls)).toHaveLength(0)
  })
  it('the cloud being down is one plain line', async () => {
    const { f } = fake({ devicesStatus: 401 })
    expect(await createGovee({ apiKey: 'KEY', fetch: f, wait }).set({ on: false })).toMatchObject({ ok: false, reply: "Couldn't reach the lights. Try again in a minute." })
  })
  it('lamps(): one state call per lamp, one at a time, read into rows', async () => {
    const { f, calls, max } = fake({ slowMs: 2 })
    const rows = await createGovee({ apiKey: 'KEY', fetch: f, wait }).lamps()
    expect(calls.filter((c) => c.path.endsWith('/device/state'))).toHaveLength(5)
    expect(max()).toBe(1)
    expect(rows[0]).toEqual({ device: 'AA:01', name: 'Floor Lamp', online: true, on: true, brightness: 60, rgb: 255, kelvin: null, can: { brightness: true, colour: true, white: true } })
    expect(rows[1].on).toBe(false)
    expect(calls.find((c) => c.path.endsWith('/device/state'))!.body.payload).toEqual({ sku: 'H6076', device: 'AA:01' })
  })
})

// A lamp cloud that remembers what it was told, on a fake clock, refusing a third control to one lamp inside a second (429).
const house = (o: { limit?: boolean; startOn?: number } = {}) => {
  let t = 0
  const lamps = new Map(DEVICES.map((d) => [d.device, { on: o.startOn ?? 0, brightness: 60, rgb: 0xff0000, kelvin: 0 }]))
  const seen = new Map<string, number[]>()
  const count = { state: 0, control: 0, refused: 0 }
  const f = (async (input: string | URL, init?: RequestInit) => {
    const u = new URL(String(input)), p = init?.body ? JSON.parse(String(init.body)).payload : null
    if (u.pathname.endsWith('/user/devices')) return new Response(JSON.stringify({ code: 200, data: DEVICES }))
    const l = lamps.get(p.device)!
    if (u.pathname.endsWith('/device/state')) {
      count.state++
      await new Promise((r) => setTimeout(r, 2))
      return new Response(JSON.stringify({ code: 200, payload: { capabilities: [{ ...cap('online', 'online'), state: { value: true } }, { ...cap('on_off', 'powerSwitch'), state: { value: l.on } }, { ...cap('range', 'brightness'), state: { value: l.brightness } }, { ...cap('color_setting', 'colorRgb'), state: { value: l.rgb } }, { ...cap('color_setting', 'colorTemperatureK'), state: { value: l.kelvin } }] } }))
    }
    count.control++
    const recent = (seen.get(p.device) ?? []).filter((at) => t - at < 1000)
    if (o.limit && recent.length >= 2) { count.refused++; return new Response('{}', { status: 429 }) }
    seen.set(p.device, [...recent, t])
    const { instance, value } = p.capability
    if (instance === 'powerSwitch') l.on = value
    else if (instance === 'brightness') l.brightness = value
    else if (instance === 'colorRgb') { l.rgb = value; l.kelvin = 0 }
    else { l.kelvin = value }
    return new Response(JSON.stringify({ code: 200 }))
  }) as typeof fetch
  const waits: number[] = []
  const g = createGovee({ apiKey: 'KEY', fetch: f, now: () => t, wait: async (ms) => { waits.push(ms); t += ms } })
  return { g, count, waits, lamp: async (name: string) => (await g.lamps()).find((l) => l.name === name)! }
}

describe('govee end state', () => {
  it('colour on an off lamp: it ends on and blue', async () => {
    const h = house()
    expect((await h.lamp('bedroom lamp')).on).toBe(false)
    expect(await h.g.set({ name: 'bedroom lamp', colour: 'blue' })).toMatchObject({ ok: true, reply: 'Bedroom lamp set.' })
    expect(await h.lamp('bedroom lamp')).toMatchObject({ on: true, rgb: 0x0000ff, kelvin: null })
    expect((await h.lamp('Floor Lamp')).on).toBe(false)
  })
  it('brightness, warm and cool on an off lamp: each ends on with the setting', async () => {
    const h = house()
    await h.g.set({ device: 'AA:01', brightness: 30 })
    expect(await h.lamp('Floor Lamp')).toMatchObject({ on: true, brightness: 30 })
    await h.g.set({ device: 'AA:03', colour: 'warm' })
    expect(await h.lamp('Wall light')).toMatchObject({ on: true, kelvin: 2700 })
    await h.g.set({ device: 'AA:04', colour: 'cool' })
    expect(await h.lamp('Rope Light')).toMatchObject({ on: true, kelvin: 6500 })
  })
  it('all lights to a colour: every lamp ends on and that colour', async () => {
    const h = house({ limit: true })
    expect(await h.g.set({ colour: 'green' })).toMatchObject({ ok: true, reply: 'All lights set.' })
    expect((await h.g.lamps()).map((l) => [l.on, l.rgb])).toEqual(DEVICES.map(() => [true, 0x00c832]))
    expect(h.count.refused).toBe(0)
  })
})

describe('govee pacing', () => {
  it('on + brightness + colour to one lamp all succeed under a 2-a-second limit', async () => {
    const h = house({ limit: true })
    expect(await h.g.set({ name: 'bedroom lamp', on: true, brightness: 50, colour: 'blue' })).toMatchObject({ ok: true })
    expect(await h.lamp('bedroom lamp')).toMatchObject({ on: true, brightness: 50, rgb: 0x0000ff })
    expect(h.count).toMatchObject({ control: 3, refused: 0 })
    expect(h.waits).toEqual([550, 550])
  })
  it('two commands to one lamp at once still go through its one queue', async () => {
    const h = house({ limit: true })
    const rs = await Promise.all([h.g.set({ device: 'AA:02', brightness: 20 }), h.g.set({ device: 'AA:02', colour: 'red' })])
    expect(rs.map((r) => r.ok)).toEqual([true, true])
    expect(h.count).toMatchObject({ control: 4, refused: 0 })
    expect(await h.lamp('bedroom lamp')).toMatchObject({ on: true, brightness: 20, rgb: 0xff0000 })
  })
  it('a failed control does not block the lamp queue', async () => {
    const { f } = fake({ failControl: ['AA:04'] })
    const g = createGovee({ apiKey: 'KEY', fetch: f, wait })
    expect((await g.set({ device: 'AA:04', on: true })).ok).toBe(false)
    expect((await g.set({ device: 'AA:01', on: true })).ok).toBe(true)
    expect((await g.set({ device: 'AA:04', on: true })).reply).toBe("Rope Light didn't answer.")
  })
  it('overlapping reads share one state request per lamp', async () => {
    const h = house()
    const [a, b] = await Promise.all([h.g.lamps(), h.g.lamps()])
    expect(a).toEqual(b)
    expect(a).toHaveLength(5)
    expect(h.count.state).toBeLessThan(10)
    await h.g.lamps()
    expect(h.count.state).toBeGreaterThan(5) // not a cache: a later read asks again
  })
})

describe('matchLamps', () => {
  const L = DEVICES.map((d) => ({ name: d.deviceName }))
  it('exact wins, else every token must sit in the name', () => {
    expect(matchLamps(L, 'Floor Lamp').map((l) => l.name)).toEqual(['Floor Lamp'])
    expect(matchLamps(L, 'bedroom').map((l) => l.name)).toEqual(['bedroom lamp'])
    expect(matchLamps(L, 'tv backlight').map((l) => l.name)).toEqual(['TV Backlight 3'])
    expect(matchLamps(L, 'lamp')).toHaveLength(2)
    expect(matchLamps(L, 'garage')).toEqual([])
  })
})
