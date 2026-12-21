import type { HeaterResult, HeaterRow } from './types'

export const TEMP_MIN = 5, TEMP_MAX = 40
export const clampTemp = (n: number): number => Math.max(TEMP_MIN, Math.min(TEMP_MAX, Math.round(n)))

// The tile's subline: which heaters are on, or that all are off.
export function heatersText(rows: HeaterRow[]): string {
  const on = rows.filter((h) => h.on)
  return on.length ? on.map((h) => h.name).join(', ') : 'all off'
}

// The POST result carries the readback of the heater(s) it touched: when the status refresh failed, show that instead of a stale row.
export function applyResult(rows: HeaterRow[], r: HeaterResult): HeaterRow[] {
  const hits = r.all ?? [r]
  return rows.map((row) => {
    const h = hits.find((x) => x.name === row.name)
    return h ? { ...row, on: h.on ?? row.on, set: h.set ?? row.set, room: h.room ?? row.room, mode: h.mode ?? row.mode } : row
  })
}
