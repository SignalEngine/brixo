import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { hooverPython } from './python.js'
import { REPO_ROOT } from './paths.js'
import { safeErr, type Exec } from './stack.js'

export const HOOVER_PYTHON_PATH = hooverPython()
export const HOOVER_SCRIPT = join(REPO_ROOT, 'hoover/hoover.py')
const TIMEOUT_MS = 30_000

export type Room = { id: number; name: string }
export type HooverState = { status: string; battery: number; rooms: Room[]; active: number[] }
export type Hoover = {
  state(): Promise<HooverState>
  clean(ids: number[]): Promise<void>
  start(): Promise<void>
  dock(): Promise<void>
  pause(): Promise<void>
}

// No shell and no HERDR_SOCKET_PATH: arguments are only room ids and fixed words.
export const hooverExec: Exec = (cmd, args, timeoutMs) =>
  new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: timeoutMs, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
      if (!err) return resolve(stdout)
      if (!(err as { stderr?: string }).stderr) (err as { stderr?: string }).stderr = stderr
      reject(err)
    })
  })

export const HOOVER_TRIAL = 'Your free Tuya cloud trial has ended. Extend it at iot.tuya.com, under Cloud, then IoT Core.'
/** The Tuya cloud trial has lapsed: the one failure with a known fix. */
export class HooverTrial extends Error {
  constructor() { super('hoover trial expired') }
}

export function createHoover(exec: Exec = hooverExec): Hoover {
  const run = async (args: string[]) => {
    try {
      return await exec(HOOVER_PYTHON_PATH, [HOOVER_SCRIPT, ...args], TIMEOUT_MS)
    } catch (e) {
      console.error('hoover failed', safeErr(e))
      if (String((e as { stderr?: unknown }).stderr ?? '').includes('tuya trial expired')) throw new HooverTrial()
      throw new Error('hoover unavailable')
    }
  }
  return {
    async state() {
      const raw = await run(['json'])
      try {
        const j = JSON.parse(raw) as HooverState
        return { status: String(j.status), battery: Number(j.battery), active: Array.isArray(j.active) ? j.active.map(Number) : [], rooms: j.rooms.map((r) => ({ id: Number(r.id), name: String(r.name) })) }
      } catch {
        console.error('hoover failed', 'bad json')
        throw new Error('hoover unavailable')
      }
    },
    async clean(ids) { await run(['clean', ...ids.map((i) => String(i))]) },
    async start() { await run(['start']) },
    async dock() { await run(['dock']) },
    async pause() { await run(['pause']) },
  }
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '')

// Each word he said must name one room: an exact name wins, else every token of the word must sit inside the room name (spaces ignored).
export function matchRooms(rooms: Room[], words: string[]): { ids: number[] } | { ambiguous: Room[]; ids: number[] } | { unknown: string } {
  const ids: number[] = []
  let ambiguous: Room[] | null = null
  for (const word of words) {
    const exact = rooms.filter((r) => r.name.toLowerCase() === word.trim().toLowerCase())
    const tokens = word.toLowerCase().split(/\s+/).filter(Boolean)
    const hits = exact.length ? exact : tokens.length ? rooms.filter((r) => tokens.every((t) => squash(r.name).includes(t))) : []
    if (!hits.length) return { unknown: word }
    if (hits.length > 1) {
      if (ambiguous) return { unknown: word } // two vague words: one key tap can't settle both, so he names them
      ambiguous = hits
    } else if (!ids.includes(hits[0].id)) ids.push(hits[0].id)
  }
  return ambiguous ? { ambiguous, ids } : { ids }
}
