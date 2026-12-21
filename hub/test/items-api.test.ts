import { describe, it, expect } from 'vitest'
import { createApi } from '../src/api.js'
import { addItem, getItem, latest } from '../src/brain.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

function setup(deps: Parameters<typeof createApi>[1] = {}) {
  const db = openDb(':memory:')
  const bg: Promise<unknown>[] = []
  const app = createApi(db, { ai: fakeAi({ summarize: async (t) => `sum ${t}` }), onBackground: (p) => bg.push(p), ...deps })
  const json = { 'content-type': 'application/json' }
  const send = (method: string, path: string, body?: unknown, headers: Record<string, string> = json) =>
    app.request(path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  return { db, app, store: createStore(db), bg, send, get: (p: string) => app.request(p) }
}
const NOW = new Date().toISOString()
const logs = (db: ReturnType<typeof openDb>) => db.prepare('SELECT * FROM logs ORDER BY id').all() as any[]

describe('GET /api/items', () => {
  it('empty q -> latest 20 newest first; q -> search matches', async () => {
    const { db, get } = setup()
    for (let i = 0; i < 25; i++) addItem(db, { kind: 'idea', side: 'work', text: `idea ${i} lifters` }, `2026-10-${String(1 + (i % 28)).padStart(2, '0')}T00:00:00.000Z`)
    addItem(db, { kind: 'note', side: 'life', text: 'bread recipe' }, NOW)
    const all = await (await get('/api/items')).json()
    expect(all).toHaveLength(20)
    expect(all[0].text).toBe('bread recipe')
    const q = await (await get('/api/items?q=bread')).json()
    expect(q.map((i: any) => i.text)).toEqual(['bread recipe'])
    expect(await (await get('/api/items?q=%22*(')).json()).toEqual([])
  })
})

describe('POST /api/items', () => {
  it('idea / note: 201, an item AND a mirrored note log carrying the side', async () => {
    const { send, db } = setup()
    const r = await send('POST', '/api/items', { kind: 'idea', side: 'work', text: ' gym tracker ' })
    expect(r.status).toBe(201)
    const it = await r.json()
    expect(it).toMatchObject({ kind: 'idea', side: 'work', text: 'gym tracker' })
    expect(logs(db)).toEqual([expect.objectContaining({ kind: 'note', side: 'work', name: 'gym tracker' })])
    expect(it.logId).toBe(logs(db)[0].id)
    expect((await send('POST', '/api/items', { kind: 'note', side: 'life', text: 'x' })).status).toBe(201)
  })

  it('link: 201 at once, summary filled in the background; bad url 400', async () => {
    const { send, db, bg } = setup({ fetchPage: async () => ({ title: 'Bread', text: 'bake' }) })
    const r = await send('POST', '/api/items', { kind: 'link', side: 'life', url: 'https://a.test/b' })
    expect(r.status).toBe(201)
    expect(await r.json()).toMatchObject({ kind: 'link', side: 'life', url: 'https://a.test/b', summary: null })
    await Promise.all(bg)
    expect(latest(db)[0]).toMatchObject({ title: 'Bread', summary: 'sum Bread' })
    expect(logs(db)).toEqual([])
    for (const url of ['javascript:alert(1)', 'ftp://a.test', 'nope', undefined, 5]) expect((await send('POST', '/api/items', { kind: 'link', side: 'life', url })).status).toBe(400)
  })

  it('validation: kind, side, text', async () => {
    const { send, db } = setup()
    for (const b of [{ kind: 'meal', side: 'work', text: 'x' }, { kind: 'idea', side: 'mars', text: 'x' }, { kind: 'idea', side: 'work', text: '  ' }, { kind: 'idea', side: 'work' }, {}])
      expect((await send('POST', '/api/items', b)).status).toBe(400)
    expect(latest(db)).toEqual([])
  })

  it('403 without a JSON content-type, for every write', async () => {
    const { send, db } = setup()
    const item = addItem(db, { kind: 'idea', side: 'work', text: 'x' }, NOW)
    const form = { 'content-type': 'application/x-www-form-urlencoded' }
    expect((await send('POST', '/api/items', { kind: 'idea', side: 'work', text: 'x' }, form)).status).toBe(403)
    expect((await send('PATCH', `/api/items/${item.id}`, { text: 'y' }, form)).status).toBe(403)
    expect((await send('DELETE', `/api/items/${item.id}`, undefined, {})).status).toBe(403)
    expect(getItem(db, item.id)?.text).toBe('x')
  })
})

describe('PATCH / DELETE /api/items/:id', () => {
  const mirrored = async (s: ReturnType<typeof setup>) => (await (await s.send('POST', '/api/items', { kind: 'idea', side: 'work', text: 'old idea' })).json()) as { id: number; logId: number }

  it('PATCH updates the item (searchable) and the mirrored log\'s name', async () => {
    const s = setup()
    const it = await mirrored(s)
    const r = await s.send('PATCH', `/api/items/${it.id}`, { text: 'new idea' })
    expect(r.status).toBe(200)
    expect(await r.json()).toMatchObject({ id: it.id, text: 'new idea' })
    expect(logs(s.db)[0].name).toBe('new idea')
    expect(await (await s.get('/api/items?q=new')).json()).toHaveLength(1)
    expect(await (await s.get('/api/items?q=old')).json()).toHaveLength(0)
  })

  it('PATCH on a titled link: the edited text replaces the fetched title', async () => {
    const s = setup()
    const it = addItem(s.db, { kind: 'link', side: 'work', text: 'https://a.example', url: 'https://a.example', title: 'Page Title', summary: 'sum' }, NOW)
    const r = await s.send('PATCH', `/api/items/${it.id}`, { text: 'My edited label' })
    expect(await r.json()).toMatchObject({ text: 'My edited label', title: null, summary: 'sum' })
  })

  it('removing a logged meal keeps it as a note that Find can see', async () => {
    const s = setup()
    const blank = { value: null, unit: null, kcal: 300, proteinG: null, carbsG: null, fatG: null, photoPath: null }
    const meal = s.store.addLog({ ...blank, kind: 'meal', side: 'life', name: 'yogurt', raw: 'had a yogurt', at: NOW })
    expect((await s.send('POST', `/api/logs/${meal.id}/remove`, {})).status).toBe(200)
    expect(await (await s.get('/api/items?q=yogurt')).json()).toHaveLength(1)
  })

  it('PATCH: empty text 400, unknown id 404', async () => {
    const s = setup()
    const it = await mirrored(s)
    expect((await s.send('PATCH', `/api/items/${it.id}`, { text: ' ' })).status).toBe(400)
    expect((await s.send('PATCH', '/api/items/999', { text: 'x' })).status).toBe(404)
  })

  it('DELETE removes the item AND its mirrored log; unknown id 404', async () => {
    const s = setup()
    const it = await mirrored(s)
    expect(logs(s.db)).toHaveLength(1)
    const r = await s.send('DELETE', `/api/items/${it.id}`, undefined)
    expect(r.status).toBe(200)
    expect(logs(s.db)).toEqual([])
    expect(getItem(s.db, it.id)).toBeUndefined()
    expect((await s.send('DELETE', `/api/items/${it.id}`, undefined)).status).toBe(404)
  })

  it('DELETE of a link (no log) removes just the item', async () => {
    const s = setup({ fetchPage: async () => { throw new Error('x') } })
    const l = await (await s.send('POST', '/api/items', { kind: 'link', side: 'life', url: 'https://a.test' })).json()
    await Promise.all(s.bg)
    expect((await s.send('DELETE', `/api/items/${l.id}`, undefined)).status).toBe(200)
    expect(latest(s.db)).toEqual([])
  })
})

describe('the app\'s existing Note chip (POST /api/logs kind note)', () => {
  it('also lands in the brain, linked to its log, and removing the log removes the item', async () => {
    const { send, get, db } = setup()
    const log = await (await send('POST', '/api/logs', { kind: 'note', name: 'sourdough starter feeding times' })).json()
    const found = await (await get('/api/items?q=sourdough')).json()
    expect(found).toEqual([expect.objectContaining({ kind: 'note', side: 'life', logId: log.id })])
    await send('POST', `/api/logs/${log.id}/remove`, {})
    expect(await (await get('/api/items?q=sourdough')).json()).toEqual([])
    expect(db.prepare('SELECT COUNT(*) AS n FROM items').get()).toEqual({ n: 0 })
  })
})
