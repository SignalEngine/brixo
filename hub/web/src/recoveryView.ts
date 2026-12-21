import type { HealthStatus, NightSummary, Workout } from './types'

export const WAITING = "Waiting for your watch. Zepp isn't sending sleep or heart data to Health Connect yet."
export const HOW_TO_FIX = [
  '1. Open Zepp → Profile → Add accounts → Health Connect, and turn on every switch.',
  '2. Wear the watch overnight and open Zepp in the morning so it syncs.',
  '3. Hub picks it up within 30 minutes.',
]
export const STAGES_NOTE = 'Stages from the watch are a rough guide.'
export const FOOTER = 'A personal guide from your watch, not medical advice. Health worries: your doctor.'

// The sleep ring: last night plus naps from the watch, else the hand-logged sleep metric.
export const sleepHours = (night: NightSummary | null | undefined, logged: number | null | undefined, napMin = 0): number | null =>
  night ? Math.round((night.asleep_min + napMin) / 6) / 10 : logged ?? null

// No sleep session in the last 3 days (healthStatus.types carries 'sleep' when there is one).
export const isWaiting = (s: HealthStatus | undefined): boolean => !s || !s.types.includes('sleep')

export const baselineNote = (n: NightSummary): string | null => (n.building === null ? null : `Learning your usual: ${n.building} of 4 nights so far.`)

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hourCycle: 'h23', hour: '2-digit', minute: '2-digit' })

// The nap key: only on a short or rough night, and only before 13:30 London.
export function napKeyVisible(n: NightSummary | null | undefined, nowMs: number): boolean {
  if (!n || !(n.asleep_min < 360 || n.flags.length)) return false
  return clock.format(new Date(nowMs)) < '13:30'
}

export const workoutLine = (w: Workout): string => `Workout: ${w.title} ${w.min} min`

// The watch's stress today; null when it sent nothing or only zeros.
export const stressLine = (s: { avg: number | null; now: number | null } | null | undefined): string | null =>
  s && s.avg !== null ? `Stress today ${s.avg} avg${s.now !== null ? ` · ${s.now} now` : ''}` : null
