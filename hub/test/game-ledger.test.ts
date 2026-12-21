import { describe, it, expect } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDb } from '../src/db.js'
import { award, markSeen, unseenGains, gold, statXp } from '../src/game/ledger.js'
import { rankOf, statLevel, CLASSES, STATS } from '../src/game/rules.js'

const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT * FROM xp_events ORDER BY id').all() as any[]

describe('award()', () => {
  it('same key twice → 1 row', () => {
    const db = openDb(':memory:')
    expect(award(db, { key: 'k1', stat: 'FOCUS', xp: 10, at: '2026-11-08T10:00:00Z' })).toHaveLength(1)
    expect(award(db, { key: 'k1', stat: 'FOCUS', xp: 10, at: '2026-11-08T10:00:00Z' })).toEqual([])
    expect(rows(db)).toHaveLength(1)
  })
  it('cap 10 with 7 paid → pays 3, then 0', () => {
    const db = openDb(':memory:')
    db.prepare("UPDATE settings SET value = '2027-01-01T00:00:00Z' WHERE key = 'game_start'").run() // no season buff before the game starts
    const at = '2026-11-08T10:00:00Z'
    award(db, { key: 'int:a:1', stat: 'INT', xp: 7, at, capKey: 'int:', cap: 10 })
    expect(award(db, { key: 'int:a:2', stat: 'INT', xp: 5, at, capKey: 'int:', cap: 10 })[0].xp).toBe(3)
    expect(award(db, { key: 'int:a:3', stat: 'INT', xp: 5, at, capKey: 'int:', cap: 10 })).toEqual([])
    expect(rows(db)).toHaveLength(2)
    // next London day pays again
    expect(award(db, { key: 'int:a:4', stat: 'INT', xp: 5, at: '2026-11-09T10:00:00Z', capKey: 'int:', cap: 10 })[0].xp).toBe(5)
  })
  it('combo 1→2 inside 10 min, back to 1 after 11', () => {
    const db = openDb(':memory:')
    expect(award(db, { key: 'a', stat: 'STR', xp: 1, at: '2026-11-08T10:00:00Z' })[0].combo).toBe(1)
    expect(award(db, { key: 'b', stat: 'VIT', xp: 1, at: '2026-11-08T10:05:00Z' })[0].combo).toBe(2)
    expect(award(db, { key: 'c', stat: 'VIT', xp: 1, at: '2026-11-08T10:16:01Z' })[0].combo).toBe(1)
  })
  it('crossing level 1→2 inserts level:2 with 50 gold and levelUp in unseenGains', () => {
    const db = openDb(':memory:')
    const g = award(db, { key: 'big', stat: 'FOCUS', xp: 50, at: '2026-11-08T10:00:00Z' })
    expect(g.map((x) => x.reason)).toEqual(['big', 'level:2'])
    expect(rows(db).find((r) => r.reason === 'level:2')).toMatchObject({ gold: 50, points: 0, stat: null })
    expect(unseenGains(db).find((x) => x.reason === 'level:2')?.levelUp).toBe(2)
    expect(gold(db)).toBe(50)
  })
  it('stat rank-up goes into meta of the award row', () => {
    const db = openDb(':memory:')
    const g = award(db, { key: 'x', stat: 'STR', xp: 80 * 5, at: '2026-11-08T10:00:00Z' }) // 400 xp → stat level 5 → D
    expect(g[0].rankUp).toEqual({ stat: 'STR', rank: 'D' })
  })
  it('backfill maps old rows (incl. undo:meal) to their stat on reopen', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'gl-')), 'h.db')
    const db = openDb(f)
    db.exec("INSERT INTO xp_events (reason, points, at) VALUES ('undo:meal', -2, 'x'), ('meal', 2, 'x'), ('undo:daily:3:2026-10-01', -5, 'x'), ('task:4', 10, 'x'), ('habit', 3, 'x')")
    db.close()
    const r = openDb(f).prepare('SELECT reason, stat, seen FROM xp_events ORDER BY id').all() as any[]
    expect(r.map((x) => x.stat)).toEqual(['VIT', 'VIT', 'SPIRIT', 'FOCUS', 'SPIRIT'])
    expect(r.every((x) => x.seen === 1)).toBe(true)
  })
  it('markSeen hides gains; old rows count as seen', () => {
    const db = openDb(':memory:')
    const g = award(db, { key: 'a', stat: 'STR', xp: 1, at: '2026-11-08T10:00:00Z' })
    expect(unseenGains(db)).toHaveLength(1)
    markSeen(db, g.map((x) => x.id))
    expect(unseenGains(db)).toEqual([])
  })
  it('statXp sums by stat; rules', () => {
    const db = openDb(':memory:')
    award(db, { key: 'a', stat: 'STR', xp: 5, at: '2026-11-08T10:00:00Z' })
    expect(statXp(db).STR).toBe(5)
    expect(statLevel(0)).toBe(1); expect(statLevel(20)).toBe(2)
    expect([1, 5, 10, 15, 20, 30].map(rankOf)).toEqual(['E', 'D', 'C', 'B', 'A', 'S'])
    expect(Object.keys(CLASSES)).toHaveLength(15)
    for (const k of Object.keys(CLASSES)) { const [a, b] = k.split('+'); expect(STATS.indexOf(a as any)).toBeLessThan(STATS.indexOf(b as any)) }
  })
})
