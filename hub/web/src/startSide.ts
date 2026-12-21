import { isoDay, londonMinutes } from './time'
import type { Side } from './types'

// side + the ISO time Robin last switched by hand (null = never).
export interface SavedSide { side: Side; at: string | null }

export const EVENING_FROM = 18 * 60
export const EVENING_UNTIL = 5 * 60

const inEvening = (iso: string): boolean => { const m = londonMinutes(iso); return m >= EVENING_FROM || m < EVENING_UNTIL }
// The London day an evening window (18:00 D .. 04:59 D+1) belongs to: shifting back 5 h puts 00:00-04:59 on D.
const windowDay = (iso: string): string => isoDay(new Date(Date.parse(iso) - 5 * 3600_000).toISOString())

// A hand switch counts only in the evening window it was made in, or (by day) if made today after 05:00.
const honoured = (nowIso: string, at: string): boolean =>
  inEvening(nowIso)
    ? inEvening(at) && windowDay(at) === windowDay(nowIso)
    : isoDay(at) === isoDay(nowIso) && londonMinutes(at) >= EVENING_UNTIL

const isWeekend = (iso: string): boolean => [0, 6].includes(new Date(`${isoDay(iso)}T12:00:00Z`).getUTCDay())

// Which side the app opens on: a current hand switch, else Life at the weekend and 18:00-04:59 London, else Work.
export function startSide(nowIso: string, saved: SavedSide | null): Side {
  if (saved?.at && honoured(nowIso, saved.at)) return saved.side
  return inEvening(nowIso) || isWeekend(nowIso) ? 'life' : 'work'
}

// On resume: the side to move to, or null to stay put.
export const resumeSide = (nowIso: string, saved: SavedSide | null, current: Side): Side | null => {
  const s = startSide(nowIso, saved)
  return s === current ? null : s
}
