import type { DatabaseSync } from 'node:sqlite'
import { listBooks } from './books.js'
import { dailiesToday } from './dailies.js'
import { addDays, laneMinutes, localDay, londonMinuteOfDay } from './day.js'
import { DAYS, isTime, type Day } from './reminders.js'
import { dueOn } from './focus.js'
import { gymTomorrow, readGym, toldNote, trainedOn, weekTight } from './gym.js'
import { featureOn } from './features.js'
import { kcalTarget, readBody } from './kcal.js'
import { fmtMin, readingTotals } from './reading.js'
import type { Store } from './store.js'

export const EVENING_DEFAULTS = { bedtime: '23:00', evening_time: '18:00', protein_g_per_kg: '1.8' }
const EVENING_FROM = 17 * 60 // the note does not exist before 17:00 London
const num = new Intl.NumberFormat('en-GB')

const setting = (db: DatabaseSync, key: keyof typeof EVENING_DEFAULTS): string => {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return r ? r.value : EVENING_DEFAULTS[key]
}
const timeSetting = (db: DatabaseSync, key: 'bedtime' | 'evening_time'): string => { const v = setting(db, key); return isTime(v) ? v : EVENING_DEFAULTS[key] }

// A rest day asks 0.2 g/kg less (gym 1.8 / rest 1.6): the week's average is what keeps muscle.
const REST_LESS_G_PER_KG = 0.2
// A gym day is a day a lift was logged in Larkspur Lifts. No fixed weekdays: the plan is a few days a week with a rest day between.
export const gymDay = (db: DatabaseSync, day: string): boolean => { const g = readGym(db); return !!g && trainedOn(g, day) }

// Grams of protein for the day: weight × grams per kg, less on a rest day. null without a weight on file.
export function proteinTarget(db: DatabaseSync, day: string = localDay(new Date().toISOString())): number | null {
  const p = readBody(db) // weight only: a missing sex does not hide the protein target
  const set = Number(setting(db, 'protein_g_per_kg'))
  if (!p || !Number.isFinite(set) || set <= 0) return null
  return Math.round(p.kg * (gymDay(db, day) ? set : Math.max(0.5, set - REST_LESS_G_PER_KG)))
}

export function proteinToday(db: DatabaseSync, day: string): number {
  const rows = db.prepare("SELECT protein_g, at FROM logs WHERE kind = 'meal' AND protein_g IS NOT NULL").all() as { protein_g: number; at: string }[]
  return Math.round(rows.filter((r) => localDay(r.at) === day).reduce((n, r) => n + r.protein_g, 0))
}

export const eatenToday = (db: DatabaseSync, day: string): number => {
  const rows = db.prepare('SELECT kcal, at FROM logs WHERE kcal IS NOT NULL').all() as { kcal: number; at: string }[]
  return Math.round(rows.filter((r) => localDay(r.at) === day).reduce((n, r) => n + r.kcal, 0))
}

// What is left today, as a sentence: "2,010 kcal and 131 g protein left today." Over goal, the maintenance rule from the old Today line:
// "50 kcal over your goal, 380 under maintenance." Same sums as the evening note. null with no profile yet.
function leftSentenceBase(db: DatabaseSync, nowIso: string): string | null {
  const day = localDay(nowIso), kt = kcalTarget(db, nowIso), pt = proteinTarget(db, day)
  const pLeft = pt !== null ? pt - proteinToday(db, day) : null
  const protein = pLeft === null ? null : pLeft > 0 ? `${pLeft} g protein left` : 'protein target hit'
  if (kt) {
    const eaten = eatenToday(db, day), left = kt.target - eaten
    if (left >= 0) return protein === null ? `${num.format(left)} kcal left today.` : pLeft! > 0 ? `${num.format(left)} kcal and ${protein} today.` : `${num.format(left)} kcal left today, protein target hit.`
    const m = kt.tdee + kt.stepsBonus - eaten // maintenance = the target with no weight-loss deficit, same steps bonus
    const maint = m > 0 ? `${num.format(m)} under maintenance` : m < 0 ? `${num.format(-m)} over maintenance` : 'at maintenance'
    return `${num.format(-left)} kcal over your goal, ${maint}${protein === null ? '' : `, ${protein}`}.`
  }
  return protein === null ? null : `${protein} today.`
}

const withSyncWarn = (db: DatabaseSync, nowIso: string, line: string | null): string | null => { if (line === null) return null; const w = toldNote(db, nowIso, { onlyWarn: true }); return w ? `${line} ${w}` : line }
export const leftSentence = (db: DatabaseSync, nowIso: string): string | null => withSyncWarn(db, nowIso, leftSentenceBase(db, nowIso))
export const leftToday = (db: DatabaseSync, nowIso: string): string | null => withSyncWarn(db, nowIso, leftTodayBase(db, nowIso))

// The reply under a logged food or drink: one sentence with what he had, then what is left.
export function loggedLine(db: DatabaseSync, m: { description: string; kcal: number; proteinG: number }, nowIso: string): string {
  const left = leftSentence(db, nowIso)
  return `Logged ${m.description}: ${m.kcal} kcal, ${m.proteinG} g protein.${left ? ` ${left}` : ''}`
}

// The line under every logged food or drink in the add sheet. Same sums as the evening note. null with no profile yet.
function leftTodayBase(db: DatabaseSync, nowIso: string): string | null {
  const day = localDay(nowIso), kt = kcalTarget(db, nowIso), pt = proteinTarget(db, day)
  const parts: string[] = []
  if (kt) {
    const eaten = eatenToday(db, day), left = kt.target - eaten
    if (left >= 0) parts.push(`${num.format(left)} kcal left`)
    else {
      const m = kt.tdee + kt.stepsBonus - eaten // maintenance = the target with no weight-loss deficit, same steps bonus
      parts.push(`${num.format(-left)} kcal over goal`, m > 0 ? `${num.format(m)} under maintenance` : m < 0 ? `${num.format(-m)} over maintenance` : 'at maintenance')
    }
  }
  if (pt !== null) {
    const left = pt - proteinToday(db, day)
    parts.push(left > 0 ? `${left} g protein left` : 'protein target hit')
  }
  return parts.length ? `Today: ${parts.join(', ')}.` : null
}

// The after-work note: sentences built by code from today's data. null before 17:00 London.
export function eveningNote(db: DatabaseSync, nowIso: string): { lines: string[] } | null {
  if (londonMinuteOfDay(nowIso) < EVENING_FROM) return null
  const day = localDay(nowIso)
  const lines: string[] = []

  const m = laneMinutes(db, day)
  const work = m.client + m.own
  if (work === 0) { /* no line: the 22:30 untimed prompt covers it, and no work is not a rest day */ }
  else if (work < 30) lines.push(`Light work day: ${work} min logged.`)
  else lines.push(`Well done: ${fmtMin(work)} of work today (${[m.client && `client ${fmtMin(m.client)}`, m.own && `own ${fmtMin(m.own)}`].filter(Boolean).join(', ')}).`)

  const kt = featureOn('health') ? kcalTarget(db, nowIso) : null
  if (kt) {
    const eaten = eatenToday(db, day)
    lines.push(eaten > kt.target
      ? `You're ${num.format(eaten - kt.target)} kcal over today's target.`
      : `${num.format(eaten)} of ${num.format(kt.target)} kcal so far — ${num.format(kt.target - eaten)} left before bed at ${timeSetting(db, 'bedtime')}.`)
  }

  const pt = featureOn('health') ? proteinTarget(db, day) : null
  if (pt !== null) {
    const got = proteinToday(db, day)
    const g = featureOn('gym') ? readGym(db) : null
    const gym = !!g && gymTomorrow(g, day)
    // Only said when the week is tight: sessions still owed >= days left counting tomorrow. Otherwise it is just a nag.
    const tight = !!g && weekTight(g, addDays(day, 1), day)
    const why = !tight ? '' : g && trainedOn(g, day) ? ' You trained today, so get it in tonight.' : gym ? ' Tomorrow is a gym day, so get it in tonight.' : ''
    lines.push(got >= pt ? `Protein ${got} of ${pt} g — target hit.` : `Protein ${got} of ${pt} g — ${pt - got} g to go.${why}`)
  }

  const left = dailiesToday(db, nowIso).filter((d) => !d.done)
  if (left.length) lines.push(`${left.length} ${left.length === 1 ? 'daily' : 'dailies'} left: ${left.map((d) => d.title).join(', ')}.`)

  const books = featureOn('reading') ? listBooks(db) : []
  const reading = books.find((b) => b.status === 'reading')
  const want = books.find((b) => b.status === 'want')
  const readToday = featureOn('reading') ? readingTotals(db, day).today : 0
  if (!featureOn('reading') && !lines.length) return null // every part is off: nothing to say
  if (reading && readToday >= 30) lines.push('Nice reading today. Time to relax.')
  else if (reading) lines.push(`Time to relax: 30 min of ${reading.title}?`)
  else if (want) lines.push(`Time to relax: start ${want.title}?`)
  else lines.push('Time to relax.')

  return { lines }
}

const ALL_DAYS: Day[] = [...DAYS]

// Sends the evening note once per day at evening_time. Before 17:00 there is no note, so nothing is sent and the day is not spent.
export async function sendEvening(store: Store, nowIso: string, send: (text: string) => Promise<unknown>): Promise<void> {
  const day = localDay(nowIso)
  const due = dueOn(day, timeSetting(store.db, 'evening_time'), ALL_DAYS)
  if (!due || due > nowIso || store.getSetting('evening_sent', '') === day) return
  const note = eveningNote(store.db, nowIso)
  if (!note?.lines.length) return
  await send(['Evening update', ...note.lines].join('\n'))
  store.setSetting('evening_sent', day)
}
