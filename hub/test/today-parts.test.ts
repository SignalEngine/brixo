import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { localDay } from '../src/day.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { kcalToday, todayTasks } from '../src/todayParts.js'

const blank = { proteinG: null, carbsG: null, fatG: null, photoPath: null }

describe('kcalToday', () => {
  it('sums the day\'s meal logs', () => {
    const store = createStore(openDb(':memory:'))
    const meal = (kcal: number | null, at: string) => store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'Meal', value: null, unit: null, raw: 'meal', kcal, at })
    meal(450, '2026-11-18T08:00:00.000Z')
    meal(730, '2026-11-18T13:00:00.000Z')
    meal(null, '2026-11-18T14:00:00.000Z')
    meal(900, '2026-11-17T13:00:00.000Z')
    expect(kcalToday(store, '2026-11-18')).toBe(1180)
  })
})

describe('todayTasks', () => {
  it('is the same array as /api/today tasks on the same db', async () => {
    const db = openDb(':memory:')
    const store = createStore(db)
    const parent = store.addTask({ title: 'Tidy flat', side: 'life', lane: 'own', estMinutes: 30, firstStep: null })
    store.addTask({ title: 'Bins', side: 'life', lane: 'own', estMinutes: 5, firstStep: null, parentId: parent.id })
    store.addTask({ title: 'Post parcel', side: 'life', lane: 'own', estMinutes: 10, firstStep: null })
    store.addTask({ title: 'Quote', side: 'work', lane: 'client', estMinutes: 15, firstStep: null })
    const body = await (await createApi(db).request('/api/today?side=life')).json() as { tasks: { title: string; parentTitle: string | null }[] }
    const mine = todayTasks(store, 'life', localDay(new Date().toISOString()))
    expect(mine.map((t) => t.title).sort()).toEqual(['Bins', 'Post parcel']) // a parent with an open sub-task is not listed
    expect(JSON.parse(JSON.stringify(mine))).toEqual(body.tasks)
    expect(mine.find((t) => t.title === 'Bins')?.parentTitle).toBe('Tidy flat')
  })
})
