import { describe, expect, it } from 'vitest'
import { addDays, localDay } from '../src/day.js'
import { openDb } from '../src/db.js'
import { buildContext } from '../src/ingest.js'
import { ingestHealth, nightSummary } from '../src/night.js'
import { createStore } from '../src/store.js'

describe('buildContext recentNights', () => {
  it('is the same as nightSummary with no cache, night by night', () => {
    const db = openDb(':memory:')
    const now = '2026-10-29T12:00:00.000Z'
    const day = localDay(now)
    for (let i = 0; i < 10; i++) {
      const d = addDays(day, -i)
      ingestHealth(db, {
        sleep: [{ session_end_time: `${d}T07:00:00Z`, duration_seconds: (420 + i * 5) * 60, stages: [] }],
        resting_heart_rate: [{ time: `${d}T08:00:00Z`, bpm: 50 + i }],
        heart_rate_variability: [{ time: `${d}T03:00:00Z`, rmssd_millis: 40 + (i % 3) * 5 }],
      })
    }
    const nights = buildContext(createStore(db), 'how did I sleep', now).recentNights
    expect(nights).toHaveLength(7)
    expect(nights.map(({ nap_min: _n, ...n }) => n)).toEqual(Array.from({ length: 7 }, (_, i) => nightSummary(db, addDays(day, -i))))
  })
})
