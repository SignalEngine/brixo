import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

const mk = () => createStore(openDb(':memory:'))

describe('store', () => {
  it('addTask then listTasks(work, open) returns it', () => {
    const s = mk()
    const t = s.addTask({ title: 'Email Acme', side: 'work', lane: 'client', estMinutes: 10, firstStep: null })
    expect(s.listTasks('work', 'open')).toEqual([t])
    expect(s.listTasks('life', 'open')).toEqual([])
  })

  it('completeTask sets status done and doneAt', () => {
    const s = mk()
    const t = s.addTask({ title: 'x', side: 'life', lane: null, estMinutes: null, firstStep: null })
    const d = s.completeTask(t.id)
    expect(d.status).toBe('done')
    expect(d.doneAt).toMatch(/^\d{4}-\d\d-\d\dT.*Z$/)
    expect(s.listTasks(undefined, 'open')).toEqual([])
  })

  it('addLog meal keeps kcal and raw', () => {
    const s = mk()
    const l = s.addLog({
      kind: 'meal', side: 'life', name: 'chicken rice', value: null, unit: null,
      kcal: 650, proteinG: 45, carbsG: 70, fatG: 12, photoPath: null,
      raw: 'chicken and rice', at: '2026-10-29T12:00:00.000Z',
    })
    expect(l.id).toBeGreaterThan(0)
    expect(l.kcal).toBe(650)
    expect(l.raw).toBe('chicken and rice')
    expect(s.logsOn('2026-10-29')).toEqual([l])
  })

  it('getSetting returns fallback then stored value', () => {
    const s = mk()
    expect(s.getSetting('focus_min', '20')).toBe('20')
    s.setSetting('focus_min', '25')
    expect(s.getSetting('focus_min', '20')).toBe('25')
  })

  it('stores mood lines, rates known ids, and returns mood-specific extras inside the last hour', () => {
    const s = mk()
    const now = '2026-12-02T18:00:00.000Z'
    const at = (minutesAgo: number) => new Date(Date.parse(now) - minutesAgo * 60_000).toISOString()
    const recent = s.addMoodLine('rude', 'recent rude', at(59))
    const old = s.addMoodLine('rude', 'old rude', at(61))
    const grumpy = s.addMoodLine('grumpy', 'grumpy like', at(5))
    const down = s.addMoodLine('rude', 'rude dislike', at(4))
    expect(s.rateMoodLine(recent.id, 'up')).toBe(true)
    expect(s.rateMoodLine(grumpy.id, 'up')).toBe(true)
    expect(s.rateMoodLine(down.id, 'down')).toBe(true)
    expect(s.rateMoodLine(999, 'up')).toBe(false)
    expect(s.moodLines(3).map((x) => x.id)).toEqual([down.id, grumpy.id, recent.id])
    expect(s.moodExtras('rude', now)).toEqual({ liked: ['recent rude'], banned: ['rude dislike'], recent: ['rude dislike', 'recent rude'] })
    expect(s.moodExtras('grumpy', now)).toEqual({ liked: ['grumpy like'], banned: [], recent: ['grumpy like'] })
    expect(s.rateMoodLine(down.id, null)).toBe(true)
    expect(s.moodLines(10).find((x) => x.id === down.id)?.rating).toBeNull()
  })
})
