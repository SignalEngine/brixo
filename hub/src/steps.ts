import type { DatabaseSync } from 'node:sqlite'
import { addDays, localDay } from './day.js'
import { ingestHealth } from './night.js'

export const FIRST_PULL_DAYS = 15
export const PULL_DAYS = 2
export const PULL_TYPES = ['steps', 'sleep', 'heart_rate', 'heart_rate_variability', 'resting_heart_rate', 'oxygen_saturation', 'respiratory_rate', 'skin_temperature', 'exercise']

/** Each record type the Hub asks the phone for, in plain words. privacy.html and the setup questions must name every one (a copy test reads this map). */
export const HEALTH_PLAIN: Record<(typeof PULL_TYPES)[number], string> = {
  steps: 'steps', sleep: 'sleep', heart_rate: 'heart rate', heart_rate_variability: 'heart-rate variability', resting_heart_rate: 'resting heart rate',
  oxygen_saturation: 'oxygen saturation', respiratory_rate: 'respiratory rate', skin_temperature: 'skin temperature', exercise: 'exercise',
}

// Partial totals only grow, so a late or stale reading never lowers a day.
export function upsertSteps(db: DatabaseSync, day: string, count: number, at: string): void {
  db.prepare('INSERT INTO steps (day, count, at) VALUES (?, ?, ?) ON CONFLICT(day) DO UPDATE SET count = excluded.count, at = excluded.at WHERE excluded.count > steps.count').run(day, count, at)
}

// {count, start_time} records -> London day -> summed count. Skips anything malformed.
export function sumDays(records: unknown): Map<string, number> {
  const out = new Map<string, number>()
  if (!Array.isArray(records)) return out
  for (const r of records as { count?: unknown; start_time?: unknown }[]) {
    if (typeof r?.count !== 'number' || typeof r.start_time !== 'string' || Number.isNaN(Date.parse(r.start_time))) continue
    const d = localDay(r.start_time)
    out.set(d, (out.get(d) ?? 0) + r.count)
  }
  return out
}

// The MCP reply: result.content[0].text is itself a JSON string holding {steps: [...]}.
export function parseMcpReply(reply: unknown): Record<string, unknown> {
  const text = (reply as { result?: { content?: { text?: string }[] } })?.result?.content?.[0]?.text
  if (typeof text !== 'string') throw new Error('unexpected MCP reply')
  const out = JSON.parse(text)
  if (!out || typeof out !== 'object') throw new Error('unexpected MCP reply')
  return out as Record<string, unknown>
}

export const parseMcpSteps = (reply: unknown): Map<string, number> => sumDays(parseMcpReply(reply).steps)

type Call = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>

// days = how far back to ask: FIRST_PULL_DAYS on the process's first pull, PULL_DAYS after.
export async function pullHealth(db: DatabaseSync, nowIso: string, call: Call, env: Record<string, string | undefined> = process.env, days = PULL_DAYS): Promise<void> {
  const token = env.HC_MCP_TOKEN, url = env.HC_MCP_URL
  if (!token || !url) return // no token or no address = steps not set up
  const start = `${addDays(localDay(nowIso), -days)}T00:00:00Z`
  const fetchTypes = async (types: string[]) => {
    const res = await call(url, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'get_health_data', arguments: { types, start, end: nowIso } } }),
    })
    if (!res.ok) throw new Error(`health MCP ${res.status}`)
    return parseMcpReply(await res.json())
  }
  // Steps are their own call so a failure in the heavier vitals call can't stop them.
  const errs: unknown[] = []
  try { for (const [day, n] of sumDays((await fetchTypes(['steps'])).steps)) upsertSteps(db, day, n, nowIso) } catch (e) { errs.push(e) }
  try { ingestHealth(db, await fetchTypes(PULL_TYPES.slice(1))) } catch (e) { errs.push(e) }
  if (errs.length) throw errs[0]
}
