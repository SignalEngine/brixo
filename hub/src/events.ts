import type { DatabaseSync } from 'node:sqlite'
import { localDay } from './day.js'
import { SESSION_PREFIX } from './wakeName.js'

export type LilyEvent = { at: string; kind: string; text: string; untrusted: boolean }

// What Lily did or finished today. Untrusted unless the caller says `trusted`, which is only for text made of code constants, numbers, times
// and his own typed or spoken words. Anything a model or a page wrote (food descriptions, book titles, session labels, proposal labels) is untrusted.
// Never throws: a missing event must not block the action it records.
export function recordEvent(db: DatabaseSync, at: string, kind: string, text: string, o: { trusted?: boolean } = {}): void {
  try {
    const t = text.replace(/\s+/g, ' ').trim().slice(0, 200)
    if (t) db.prepare('INSERT INTO lily_events (at, kind, text, untrusted) VALUES (?, ?, ?, ?)').run(at, kind, t, o.trusted ? 0 : 1)
  } catch (e) {
    console.error('event not recorded', e instanceof Error ? e.message : 'error')
  }
}

// The events of one London day, oldest first.
export function eventsOn(db: DatabaseSync, day: string): LilyEvent[] {
  // A London day is at most 25 h of UTC: read a 2-day window and keep the ones whose London day matches.
  const from = new Date(Date.parse(`${day}T00:00:00Z`) - 86_400_000).toISOString()
  const to = new Date(Date.parse(`${day}T00:00:00Z`) + 2 * 86_400_000).toISOString()
  return (db.prepare('SELECT at, kind, text, untrusted FROM lily_events WHERE at >= ? AND at < ? ORDER BY at, id').all(from, to) as (Omit<LilyEvent, 'untrusted'> & { untrusted: number })[])
    .filter((e) => localDay(e.at) === day).map((e) => ({ ...e, untrusted: !!e.untrusted }))
}

// What `understand` may see of an untrusted event: a label chosen by code from the kind and the fixed start of the text, never the text itself.
// A session name of the form lily-N is made by code, so it may stay.
export function eventLabel(e: Pick<LilyEvent, 'kind' | 'text'>): string {
  if (e.kind === 'meal') return 'logged a meal'
  if (e.kind === 'removed') return 'removed an entry'
  if (e.kind === 'art') return / failed$/.test(e.text) ? 'a picture failed' : 'made a picture'
  if (e.kind === 'done') return 'ran a suggestion'
  if (e.kind === 'session') {
    const named = (verb: string, re: RegExp) => { const m = re.exec(e.text); return m ? `${verb} session ${m[1]}` : `${verb} a session` }
    if (e.text.startsWith('Started session ')) return named('started', new RegExp(String.raw`^Started session (${SESSION_PREFIX}\d+) in `))
    if (e.text.startsWith('Told session ')) return named('told', new RegExp(String.raw`^Told session (${SESSION_PREFIX}\d+): `))
    if (e.text.startsWith('Stopped session ')) return named('stopped', new RegExp(String.raw`^Stopped session (${SESSION_PREFIX}\d+)$`))
  }
  return 'did something'
}

// The session Lily started or told in the last `minutes` before `nowIso`, newest first, or null. Read from the code-built event text.
export function recentSessionName(db: DatabaseSync, nowIso: string, minutes = 10): string | null {
  const from = new Date(Date.parse(nowIso) - minutes * 60_000).toISOString()
  const r = db.prepare("SELECT text FROM lily_events WHERE kind = 'session' AND at >= ? AND at <= ? ORDER BY at DESC, id DESC").all(from, nowIso) as { text: string }[]
  for (const { text } of r) {
    const m = /^Told session (.+?): /.exec(text) ?? /^Started session (\S+) in /.exec(text)
    if (m) return m[1]
  }
  return null
}
