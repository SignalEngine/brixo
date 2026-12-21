import { randomUUID } from 'node:crypto'

// Govee lamps over the cloud OpenAPI router (the VPS cannot reach the home LAN). Plain fetch, key in a header.
const BASE = 'https://openapi.api.govee.com/router/api/v1'
const LIST_MS = 10 * 60_000
const GAP_MS = 550 // Govee allows 2 controls a second per device
const T = 'devices.capabilities.'

export const NOT_CONFIGURED = "Govee isn't connected yet."
export const OFF_WITH_SETTING = "Can't set brightness or colour while switching off."
const DOWN = "Couldn't reach the lights. Try again in a minute."
export const WARM_K = 2700, COOL_K = 6500
// The voice names and the app's 12 swatches, in swatch order.
export const COLOURS: Record<string, number> = {
  red: 0xff0000, orange: 0xff7a00, yellow: 0xffd400, lime: 0x9dff00, green: 0x00c832, teal: 0x00b3a4,
  cyan: 0x00d5ff, blue: 0x0000ff, purple: 0x8000ff, magenta: 0xff00c8, pink: 0xff6fa5, white: 0xffffff,
}

type Cap = { type: string; instance: string; state?: { value?: unknown } }
type Device = { sku: string; device: string; name: string; caps: Cap[] }
export type Lamp = { device: string; name: string; online: boolean; on: boolean; brightness: number | null; rgb: number | null; kelvin: number | null; can: { brightness: boolean; colour: boolean; white: boolean } }
export type LightsSet = { name?: string; device?: string; on?: boolean; brightness?: number; colour?: string }
export type LightsResult = { ok: boolean; reply: string; failed?: string[] }
export type Govee = { configured: boolean; lamps(): Promise<Lamp[]>; set(a: LightsSet): Promise<LightsResult> }

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')
// Like the hoover's rooms: an exact name wins, else every token he said must sit inside the lamp name (spaces ignored).
export function matchLamps<L extends { name: string }>(lamps: L[], word: string): L[] {
  const exact = lamps.filter((l) => l.name.toLowerCase() === word.trim().toLowerCase())
  if (exact.length) return exact
  const tokens = word.toLowerCase().split(/\s+/).filter(Boolean)
  return tokens.length ? lamps.filter((l) => tokens.every((t) => squash(l.name).includes(t))) : []
}

const has = (d: Device, type: string, instance: string) => d.caps.some((c) => c.type === T + type && c.instance === instance)
const cap1 = (s: string) => s[0].toUpperCase() + s.slice(1)
/** A named lamp's success line. Saved clips (clips.ts deviceLines) are built from this, so the two never drift. */
export const lampLine = (name: string, word: 'on' | 'off' | 'set') => `${cap1(name)} ${word}.`

export function createGovee(o: { apiKey?: string; fetch?: typeof fetch; now?: () => number; wait?: (ms: number) => Promise<void> } = {}): Govee {
  const key = 'apiKey' in o ? o.apiKey : process.env.GOVEE_API_KEY
  const f = o.fetch ?? fetch, now = o.now ?? Date.now
  const wait = o.wait ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)))
  let list: { at: number; devices: Device[] } | null = null

  const call = async (method: 'GET' | 'POST', route: string, payload?: unknown): Promise<any> => {
    const res = await f(`${BASE}${route}`, { method, headers: { 'Govee-API-Key': key!, 'Content-Type': 'application/json' }, ...(payload === undefined ? {} : { body: JSON.stringify({ requestId: randomUUID(), payload }) }) })
    const j = (await res.json().catch(() => null)) as { code?: number } | null
    if (!res.ok || (j?.code !== undefined && j.code !== 200)) throw new Error(`govee ${res.status}`)
    return j
  }
  const devices = async (): Promise<Device[]> => {
    if (list && now() - list.at <= LIST_MS) return list.devices
    const j = await call('GET', '/user/devices')
    const all: Device[] = (Array.isArray(j?.data) ? j.data : []).map((d: any) => ({ sku: String(d.sku), device: String(d.device), name: String(d.deviceName ?? d.sku), caps: Array.isArray(d.capabilities) ? d.capabilities : [] }))
    list = { at: now(), devices: all.filter((d) => has(d, 'on_off', 'powerSwitch')) }
    return list.devices
  }
  // One queue per device: a control starts at least GAP_MS after the last one to that device was answered. Other devices are not held up.
  const tails = new Map<string, Promise<unknown>>(), answered = new Map<string, number>()
  const control = (d: Device, type: string, instance: string, value: number): Promise<unknown> => {
    const run = async () => {
      const gap = (answered.get(d.device) ?? -Infinity) + GAP_MS - now()
      if (gap > 0) await wait(gap)
      try { return await call('POST', '/device/control', { sku: d.sku, device: d.device, capability: { type: T + type, instance, value } }) } finally { answered.set(d.device, now()) }
    }
    const mine = (tails.get(d.device) ?? Promise.resolve()).then(run, run)
    tails.set(d.device, mine.catch(() => {}))
    return mine
  }
  // Overlapping reads of one lamp share one request.
  const reading = new Map<string, Promise<Cap[]>>()
  const state = (d: Device): Promise<Cap[]> => {
    let p = reading.get(d.device)
    if (!p) {
      p = call('POST', '/device/state', { sku: d.sku, device: d.device }).then((j) => (j?.payload?.capabilities ?? []) as Cap[]).finally(() => reading.delete(d.device))
      reading.set(d.device, p)
    }
    return p
  }

  return {
    configured: !!key,
    async lamps() {
      if (!key) return []
      const out: Lamp[] = []
      for (const d of await devices()) { // one at a time: the state limit is per device, but the account shares one budget
        const can = { brightness: has(d, 'range', 'brightness'), colour: has(d, 'color_setting', 'colorRgb'), white: has(d, 'color_setting', 'colorTemperatureK') }
        try {
          const caps = await state(d)
          const v = (type: string, instance: string) => caps.find((c) => c.type === T + type && c.instance === instance)?.state?.value
          const num = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : null)
          const kelvin = num(v('color_setting', 'colorTemperatureK'))
          out.push({ device: d.device, name: d.name, online: v('online', 'online') !== false, on: v('on_off', 'powerSwitch') === 1, brightness: num(v('range', 'brightness')), rgb: num(v('color_setting', 'colorRgb')), kelvin: kelvin || null, can })
        } catch {
          out.push({ device: d.device, name: d.name, online: false, on: false, brightness: null, rgb: null, kelvin: null, can })
        }
      }
      return out
    },
    async set(a) {
      if (!key) return { ok: false, reply: NOT_CONFIGURED }
      const setting = a.brightness !== undefined || !!a.colour?.trim()
      if (a.on === false && setting) return { ok: false, reply: OFF_WITH_SETTING }
      const colour = a.colour?.trim().toLowerCase()
      const kelvin = colour === 'warm' ? WARM_K : colour === 'cool' ? COOL_K : null
      const rgb = colour && kelvin === null ? COLOURS[colour] : undefined
      if (colour && kelvin === null && rgb === undefined) return { ok: false, reply: `I don't know the colour ${colour}.` }
      let targets: Device[]
      try {
        const all = await devices()
        if (a.device) targets = all.filter((d) => d.device === a.device)
        else if (a.name?.trim()) targets = matchLamps(all, a.name)
        else targets = all
        if ((a.device || a.name?.trim()) && !targets.length) return { ok: false, reply: `I don't know a lamp called ${a.name?.trim() ?? a.device}.` }
        if (a.name?.trim() && !a.device && targets.length > 1) return { ok: false, reply: `Which one: ${targets.map((d) => d.name).join(' or ')}?` }
      } catch (e) {
        console.error('govee failed', e instanceof Error ? e.message : 'error')
        return { ok: false, reply: DOWN }
      }
      if (!targets.length) return { ok: false, reply: 'No lamps found in Govee.' }
      const one = targets.length === 1 && !!(a.device || a.name?.trim())
      // Only send what the lamp lists. A named lamp that can't is refused; in "all lights" it is skipped.
      const cant = (d: Device) =>
        a.brightness !== undefined && !has(d, 'range', 'brightness') ? 'brightness'
        : rgb !== undefined && !has(d, 'color_setting', 'colorRgb') ? 'colour'
        : kelvin !== null && !has(d, 'color_setting', 'colorTemperatureK') ? 'colour'
        : null
      if (one && cant(targets[0])) return { ok: false, reply: `${cap1(targets[0].name)} can't change ${cant(targets[0])}.` }
      const able = targets.filter((d) => !cant(d))
      if (!able.length) return { ok: false, reply: `These lamps can't change ${cant(targets[0])}.` }
      // Lamps run side by side; one lamp's calls go one at a time through its queue. Power first: a colour or brightness also switches the lamp on.
      const failed = (await Promise.all(able.map(async (d) => {
        try {
          await control(d, 'on_off', 'powerSwitch', a.on === false ? 0 : 1)
          if (a.brightness !== undefined) await control(d, 'range', 'brightness', Math.max(1, Math.min(100, Math.round(a.brightness))))
          if (rgb !== undefined) await control(d, 'color_setting', 'colorRgb', rgb)
          if (kelvin !== null) await control(d, 'color_setting', 'colorTemperatureK', kelvin)
          return null
        } catch (e) {
          console.error('govee failed', e instanceof Error ? e.message : 'error')
          return d.name
        }
      }))).filter((n): n is string => n !== null)
      const word = a.on === false ? 'off' : a.on === true && a.brightness === undefined && !colour ? 'on' : 'set'
      if (one) return failed.length ? { ok: false, reply: `${cap1(targets[0].name)} didn't answer.`, failed } : { ok: true, reply: lampLine(targets[0].name, word) }
      if (failed.length) return { ok: false, reply: `${able.length - failed.length} of ${able.length} ${word}. ${failed.join(', ')} didn't answer.`, failed }
      return { ok: true, reply: `All lights ${word}.` }
    },
  }
}
