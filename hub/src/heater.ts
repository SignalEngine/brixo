import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { REPO_ROOT } from './paths.js'
import { featureOn } from './features.js'
import { safeErr, type Exec } from './stack.js'
import { heaterPython, pythonFound, runnable } from './python.js'

export const HEATER_PYTHON_PATH = heaterPython()
// The 3-hour sweep is a safety action: switching the feature off must not leave a heater running. It stops only when the feature is off AND no heater setup exists on this box.
export const sweepWanted = (env: NodeJS.ProcessEnv = process.env, ok: (p: string) => boolean = runnable): boolean => featureOn('heaters', env) || pythonFound(heaterPython(env), ok, env.PATH)
export const HEATER_SCRIPT = join(REPO_ROOT, 'hoover/heater.py')
const TIMEOUT_MS = 30_000 // a set reads back up to 3 x 3 s per heater, so 30 s covers one heater
const ALL_TIMEOUT_MS = 60_000 // all off sends to every heater, then one shared readback

export type HeaterRow = { name: string; on: boolean; set: number; room: number; mode: string; fault: number }
export type HeaterSet = { name?: string; on?: boolean; temp?: number; mode?: 'High' | 'Low' }
export type HeaterResult = { ok: boolean; reason?: string; name?: string; on?: boolean; set?: number; room?: number; mode?: string; all?: HeaterResult[] }
export type Heater = {
  status(): Promise<HeaterRow[]>
  set(a: HeaterSet): Promise<HeaterResult>
}

// No shell and no HERDR_SOCKET_PATH: arguments are a heater name and fixed flags.
export const heaterExec: Exec = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    // heater.py prints {ok:false,reason} and exits 1 on a refusal: keep that stdout instead of failing
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout) => (err && !stdout ? reject(err) : resolve(stdout)))
  })

export function createHeater(exec: Exec = heaterExec): Heater {
  const run = async (args: string[], timeoutMs = TIMEOUT_MS) => {
    try {
      return await exec(HEATER_PYTHON_PATH, [HEATER_SCRIPT, ...args], timeoutMs)
    } catch (e) {
      console.error('heater failed', safeErr(e))
      throw new Error('heater unavailable')
    }
  }
  const json = (raw: string): unknown => {
    try { return JSON.parse(raw) } catch { console.error('heater failed', 'bad json'); throw new Error('heater unavailable') }
  }
  return {
    async status() {
      const j = json(await run(['status']))
      if (!Array.isArray(j)) throw new Error('heater unavailable')
      return j.map((r) => ({ name: String(r.name), on: !!r.on, set: Number(r.set), room: Number(r.room), mode: String(r.mode), fault: Number(r.fault) || 0 }))
    },
    async set(a) {
      const args = ['set', a.name ?? 'all']
      if (a.on === true) args.push('--on')
      else if (a.on === false) args.push('--off')
      if (a.temp !== undefined) args.push('--temp', String(Math.round(a.temp)))
      if (a.mode) args.push('--mode', a.mode)
      const j = json(await run(args, (a.name ?? 'all') === 'all' ? ALL_TIMEOUT_MS : TIMEOUT_MS)) as HeaterResult
      if (typeof j !== 'object' || j === null || typeof j.ok !== 'boolean') throw new Error('heater unavailable')
      return j
    },
  }
}

// One short reply line from a readback. An ok=false result says what did not stick.
export function heaterReply(r: HeaterResult): string {
  if (r.all) return r.ok ? 'All heaters off.' : `Not all heaters switched off: ${r.all.filter((x) => !x.ok).map((x) => `${x.name} (${x.reason})`).join('; ')}.`
  const name = r.name ? r.name[0].toUpperCase() + r.name.slice(1) : 'Heater'
  if (!r.ok && /all only works/.test(r.reason ?? '')) return 'Which heater? Say the room.' // 11-20: "all only works with --off" was read out
  if (!r.ok) return r.name ? `${name}: ${r.reason ?? 'did not work'}.` : `${r.reason ?? "Couldn't do that"}.`
  return r.on ? `${name} on, set ${r.set}°, room ${r.room}°.` : `${name} off.`
}

export const MAX_ON_MS = 3 * 3_600_000

// Safety sweep: a heater seen ON for more than 3 h is switched off and he is told. Run every 10 min.
// shortcut: first-seen-on times live in memory and reset on restart; the device-side Timer (180 min) is the backstop. Upgrade if the Timer proves unreliable.
export function createSweep(heater: Heater, push: (t: string) => unknown, now: () => number = Date.now, maxMs = MAX_ON_MS) {
  const since = new Map<string, number>()
  return async function tick(): Promise<void> {
    let rows: HeaterRow[]
    try { rows = await heater.status() } catch { return } // unreachable: try again next tick
    const t = now()
    for (const h of rows) {
      if (!h.on) { since.delete(h.name); continue }
      const first = since.get(h.name) ?? t
      since.set(h.name, first)
      if (t - first <= maxMs) continue
      try {
        const r = await heater.set({ name: h.name, on: false })
        if (r.ok) since.delete(h.name)
        await push(r.ok ? `${h.name} had been on for over 3 hours, so I switched it off.` : `${h.name} has been on for over 3 hours and would not switch off (${r.reason ?? 'unknown'}).`)
      } catch { /* retried next tick */ }
    }
  }
}
