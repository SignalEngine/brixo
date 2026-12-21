import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { reviewMetrics, FAILED_PHRASES } from '../src/reviewMetrics.js'

const SINCE = '2026-11-11T00:00:00.000Z', UNTIL = '2026-11-12T00:00:00.000Z'
const at = (hm: string) => `2026-11-11T${hm}:00.000Z`
const turn = (db: ReturnType<typeof openDb>, a: string, who: string, text: string, source = 'app') =>
  Number(db.prepare('INSERT INTO lily_turns (at, source, who, text) VALUES (?, ?, ?, ?)').run(a, source, who, text).lastInsertRowid)
const reasons = (m: ReturnType<typeof reviewMetrics>) => m.flagged.map((f) => `${f.id}:${f.reason}`)

describe('reviewMetrics', () => {
  it('flags one turn per reason', () => {
    const db = openDb(':memory:')
    const ok = turn(db, at('08:00'), 'james', 'log a banana'); turn(db, at('08:00'), 'lily', 'Logged.')
    const corr = turn(db, at('09:00'), 'james', "that's not what I asked"); turn(db, at('09:00'), 'lily', 'Sorry.')
    const rep1 = turn(db, at('10:00'), 'james', 'what is on my calendar today please'); turn(db, at('10:00'), 'lily', 'Nothing.')
    const rep2 = turn(db, at('10:03'), 'james', 'what is on my calendar today please'); turn(db, at('10:03'), 'lily', 'Nothing.')
    const nor = turn(db, at('11:00'), 'james', 'remind me about the bins')
    const jf = turn(db, at('12:00'), 'james', 'add a treat'); turn(db, at('12:00'), 'lily', "Couldn't add that treat. Nothing changed.")
    const m = reviewMetrics(db, SINCE, UNTIL)
    expect(reasons(m).sort()).toEqual([`${corr}:correction`, `${rep2}:repeat`, `${nor}:no_reply`, `${jf}:failed`].sort())
    expect(m.flagged.find((f) => f.id === jf)).toMatchObject({ james: "add a treat", lily: "Couldn't add that treat. Nothing changed." })
    expect(ok + rep1 + jf).toBeGreaterThan(0)
    expect(m.turns.bySource).toEqual({ app: 11 })
    expect(m.timing).toBeNull()
  })
  it('every Hub failure phrase is detected', () => {
    expect(FAILED_PHRASES.length).toBeGreaterThan(5)
    for (const p of FAILED_PHRASES) {
      const db = openDb(':memory:'); turn(db, at('08:00'), 'james', 'x'); turn(db, at('08:00'), 'lily', p)
      expect(reasons(reviewMetrics(db, SINCE, UNTIL)).some((r) => r.endsWith(':failed'))).toBe(true)
    }
  })
  it('flags "what do you mean" / "you just" pushback, a Lily apology, and not two photos in a row', () => {
    const db = openDb(':memory:')
    const a = turn(db, at('08:00'), 'james', 'check larkspur lifts'); turn(db, at('08:00'), 'lily', 'Which session?')
    const b = turn(db, at('08:01'), 'james', 'What do you mean reddit?'); turn(db, at('08:01'), 'lily', 'Sorry, that was me getting it wrong.')
    const c = turn(db, at('09:00'), 'james', 'You just changed it ...page 82'); turn(db, at('09:00'), 'lily', 'Done.')
    turn(db, at('10:00'), 'james', '[sent a photo]'); turn(db, at('10:00'), 'lily', 'Book saved.')
    turn(db, at('10:03'), 'james', '[sent a photo]'); turn(db, at('10:03'), 'lily', 'Book saved.')
    expect(reasons(reviewMetrics(db, SINCE, UNTIL)).sort()).toEqual([`${b}:correction`, `${c}:correction`].sort())
    expect(a).toBeGreaterThan(0)
  })
  it('zero turns gives empty arrays', () => {
    const m = reviewMetrics(openDb(':memory:'), SINCE, UNTIL)
    expect(m.flagged).toEqual([]); expect(m.turns.bySource).toEqual({}); expect(m.usage.pcTop).toEqual([]); expect(m.usage.sessionFolders).toEqual([])
  })
  it('uses turn_timing when present and flags the slow turn by its time span', () => {
    const db = openDb(':memory:')
    const ids: number[] = []
    for (let i = 0; i < 20; i++) {
      const t = `2026-11-11T08:${String(i * 2).padStart(2, '0')}:00.000Z`, total = i === 19 ? 30000 : 1000
      ids.push(turn(db, t, 'james', `q${i}`)); turn(db, t, 'lily', 'a')
      db.prepare("INSERT INTO turn_timing VALUES (?, 'random-key', 'app', 'total', ?)").run(new Date(Date.parse(t) + total).toISOString(), total)
    }
    const m = reviewMetrics(db, SINCE, UNTIL)
    expect(m.timing).toMatchObject({ n: 20, p50: 1000 })
    expect(reasons(m)).toEqual([`${ids[19]}:slow`])
  })
  it('does not flag ordinary wording, photo batches or pushes; flags a turn Robin had to send again', () => {
    const db = openDb(':memory:')
    turn(db, at('08:00'), 'james', 'can you just remind me at 5'); turn(db, at('08:00'), 'lily', 'Reminder set.')
    turn(db, at('08:30'), 'james', 'is it wrong to eat late'); turn(db, at('08:30'), 'lily', 'No.')
    turn(db, at('09:00'), 'james', '[sent 2 photos]'); turn(db, at('09:00'), 'lily', 'Logged.')
    turn(db, at('09:03'), 'james', '[sent 2 photos]'); turn(db, at('09:03'), 'lily', 'Logged.')
    turn(db, at('09:10'), 'lily', 'Hoover stuck. Try again in a minute?', 'push')
    const first = turn(db, at('10:00'), 'james', 'first question'); turn(db, at('10:01'), 'james', 'second question'); turn(db, at('10:02'), 'lily', 'answer')
    expect(reasons(reviewMetrics(db, SINCE, UNTIL))).toEqual([`${first}:no_reply`])
  })
  it('sums PC minutes by key and counts Claude work blocks by folder, without labels', () => {
    const db = openDb(':memory:')
    const t = (s: string, e: string, src: string, key: string) => db.prepare("INSERT INTO tracked (start, end, source, key, created_at, label) VALUES (?, ?, ?, ?, ?, 'SECRET TITLE')").run(s, e, src, key, s)
    t(at('08:00'), at('08:30'), 'pc', 'Chrome'); t(at('09:00'), at('09:10'), 'pc', 'Chrome'); t(at('10:00'), at('10:05'), 'claude', 'brixo')
    const m = reviewMetrics(db, SINCE, UNTIL)
    expect(m.usage.pcTop).toEqual([{ key: 'Chrome', min: 40 }])
    expect(m.usage.sessionFolders).toEqual([{ folder: 'brixo', blocks: 1 }])
    expect(JSON.stringify(m)).not.toContain('SECRET')
  })
  it('a browser key that is not a site is title text: it is folded into <browser>:other', () => {
    const db = openDb(':memory:')
    const t = (s: string, e: string, key: string) => db.prepare("INSERT INTO tracked (start, end, source, key, created_at, label) VALUES (?, ?, 'pc', ?, ?, 'x')").run(s, e, key, s)
    t(at('08:00'), at('08:10'), 'opera:secret page | name'); t(at('09:00'), at('09:05'), 'opera:private.pdf notes'); t(at('09:10'), at('09:11'), 'opera:other'); t(at('10:00'), at('10:03'), 'chrome:search.google.com')
    expect(reviewMetrics(db, SINCE, UNTIL).usage.pcTop).toEqual([{ key: 'opera:other', min: 16 }, { key: 'chrome:search.google.com', min: 3 }])
  })
})
