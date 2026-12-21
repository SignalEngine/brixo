// Not part of this copy: the laptop extra is left out. Same names; the laptop is never connected, so every job ends on OFFLINE_LINE.
import type { DatabaseSync } from 'node:sqlite'
import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'
import { Hono, type Context } from 'hono'
import { stripSpoken, normalizeSpoken, type RunClaude } from './ai.js'
import { NAME } from './wakeName.js'

export const LINK_PATH = '/ws/laptop'
export const OFFLINE_LINE = "Your laptop isn't connected."
export const DESK_ONLY_LINE = 'I can only use your laptop from the desk.'
export const BUSY_LINE = "Your laptop is busy with another job. Ask me again when it's done."
export const PARTIAL_LINE = 'I did part of it on your laptop, then got stuck. Have a look before asking again.'
export const MONEY_LINE = /That's a payment or send step on .*?, so I've stopped there\. You press it\./
export const LAPTOP_TOOLS: string[] = []
export type LaptopRecent = { words: string; actionsOff: boolean }
export type LaptopMode = 'explain' | 'do'
export type RoutinePort = {
  runRoutine: (name: string, confirm: (q: string) => Promise<boolean | 'allow'>, nameAsk?: (q: string) => Promise<string | null>) => Promise<string>
  finishRoutine: (name: string) => Promise<string>
  tick: (nowIso: string) => Promise<void>
}
export type LaptopPort = Partial<RoutinePort> & {
  online: () => boolean
  run: (mode: LaptopMode, words: string, confirm: (q: string) => Promise<boolean | 'allow'>, said?: string, nameAsk?: (q: string) => Promise<string | null>) => Promise<string>
  recent: () => LaptopRecent | null
  halt?: () => void
  spoke: (words: string) => void
  ready: () => boolean
  quick: (cmd: 'launch' | 'window', args: { name?: string; action?: string }) => Promise<{ ok: boolean; reply: string; needsYes?: true }>
}
export type LaptopOpts = {
  key: () => string | undefined
  peerRoot: (c: Context) => boolean
  port: number
  run?: RunClaude
  runCodex?: (prompt: string, port: number, token: string, timeoutMs: number) => Promise<string>
  capMs?: number
  cmdMs?: number
  settleMs?: number
  waitMs?: number
  now?: () => number
  db?: DatabaseSync
  tell?: (text: string, keys?: { text: string; data: string }[]) => void
}

export function endWithStop(text: string, stop: string): string {
  const line = stripSpoken(stop)
  const rest = stripSpoken(text).split(line).join(' ')
  return [normalizeSpoken(rest, 299 - line.length), line].filter(Boolean).join(' ')
}
export const laptopLine = (words: string) => `His laptop job in the last 3 minutes: ${words.replace(/\s+/g, ' ').slice(0, 300)}`
const DONE_LINE = new RegExp(String.raw`^\W*(?:(?:hey\W+)?${NAME}\W+)?(?:i['’]?ve done that|done|it['’]?s on)\W*$`, 'i')
export const laptopDone = (text: string): boolean => DONE_LINE.test(text.replace(/^[\s\S]*\(then he said: ([\s\S]*)\)$/, '$1'))

export type LastSaid = { said(line: string): void; actionsOff(): boolean }
export const createLastSaid = (_now: () => number = Date.now): LastSaid => ({ said: () => {}, actionsOff: () => false })

export function createLaptop(_o: LaptopOpts) {
  const port: LaptopPort & RoutinePort = {
    online: () => false,
    recent: () => null,
    halt: () => {},
    spoke: () => {},
    ready: () => false,
    run: async () => OFFLINE_LINE,
    quick: async () => ({ ok: false, reply: OFFLINE_LINE }),
    runRoutine: async () => OFFLINE_LINE,
    finishRoutine: async () => OFFLINE_LINE,
    tick: async () => {},
  }
  const attach = (_server: { on(ev: 'upgrade', fn: (req: IncomingMessage, sock: Duplex, head: Buffer) => void): unknown }) => {}
  return { ...port, attach, app: new Hono(), close: () => {} }
}

export const laptopSetupScript = (_key: string, _hub: string): string => ''
