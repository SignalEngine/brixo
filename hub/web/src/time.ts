// Seconds left in a block. Derived only from startedAt, so a reload never changes it. Never negative.
export function remaining(startedAt: string, plannedMin: number, now: number): number {
  return Math.max(0, Math.ceil((Date.parse(startedAt) + plannedMin * 60_000 - now) / 1000))
}

export const mmss = (secs: number): string => `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hour12: false })
// The spa checker runs every ~10 min; no reading for 30 min means the number is old.
export const spaStale = (checkedAt: string, now: number): boolean => now - Date.parse(checkedAt) > 30 * 60_000

const day = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', weekday: 'short' })
export const hhmm = (iso: string): string => clock.format(new Date(iso))
export const dayHhmm = (iso: string): string => `${day.format(new Date(iso))} ${hhmm(iso)}`

const wall = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
const londonParts = (ms: number) => Object.fromEntries(wall.formatToParts(new Date(ms)).map((x) => [x.type, x.value]))
const londonOffset = (ms: number) => { const p = londonParts(ms); return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000 }

// The same London day as `iso`, at London clock time `time` (HH:MM), as an ISO UTC instant.
export function withLondonTime(iso: string, time: string): string {
  const p = londonParts(Date.parse(iso))
  const asUtc = Date.parse(`${p.year}-${p.month}-${p.day}T${time}:00Z`)
  return new Date(asUtc - londonOffset(asUtc - londonOffset(asUtc))).toISOString()
}

const ymd = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' })
// "2026-10-29" (London)
export const isoDay = (iso: string): string => ymd.format(new Date(iso))

const h23 = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })
// London minutes since midnight.
export const londonMinutes = (iso: string): number => {
  const p = Object.fromEntries(h23.formatToParts(new Date(iso)).map((x) => [x.type, x.value]))
  return Number(p.hour) * 60 + Number(p.minute)
}
