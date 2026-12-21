import { describe, it, expect } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { createApi } from '../src/api.js'
import { ACHIEVEMENTS } from '../src/game/achievements.js'
import { chosenTitle, equip, equipped, GEAR_SLOT, ownedGear, ownedTitles } from '../src/game/gear.js'
import { insertRow } from '../src/game/ledger.js'
import { gameSheet } from '../src/game/sheet.js'

const AT = '2026-11-08T10:00:00.000Z'
const earn = (db: ReturnType<typeof openDb>, id: string, meta: object) => insertRow(db, { reason: `ach:${id}`, points: 25, gold: 15, at: AT, stat: null, meta })
const rig = () => { const db = openDb(':memory:'); return { db, store: createStore(db) } }

describe('gear and titles', () => {
  it('every gear item an achievement can give has a slot', () => {
    for (const a of ACHIEVEMENTS) if (a.gear) expect(GEAR_SLOT[a.gear], `${a.gear} (${a.id}) has no slot`).toBeTruthy()
  })
  it('newly earned gear auto-equips into an empty slot; "None" stays none', () => {
    const { db, store } = rig()
    expect(gameSheet(db, AT).gear.every((g) => g.item === null)).toBe(true)
    earn(db, 'level_5', { gear: "Traveller's Cloak" })
    expect(gameSheet(db, AT).gear.find((g) => g.slot === 'back')).toMatchObject({ item: "Traveller's Cloak", owned: ["Traveller's Cloak"] })
    expect(equip(db, store, 'back', null)).toBe(true)
    expect(gameSheet(db, AT).gear.find((g) => g.slot === 'back')!.item).toBeNull()
    expect(equipped(store)).toEqual({})
  })
  it('an unowned item, or an item for the wrong slot, is refused and changes nothing', () => {
    const { db, store } = rig()
    expect(equip(db, store, 'hand', 'Iron Bracers')).toBe(false)
    earn(db, 'iron_week', { gear: 'Iron Bracers' })
    expect(equip(db, store, 'head', 'Iron Bracers')).toBe(false)
    expect(equip(db, store, 'hand', 'Iron Bracers')).toBe(true)
    expect(equipped(store)).toEqual({ hand: 'Iron Bracers' }); expect(ownedGear(db)).toEqual(['Iron Bracers'])
  })
  it('titles: class first, then achievement and season-award titles (not the running season name); the choice falls back to the class', () => {
    const { db, store } = rig()
    earn(db, 'bookworm_3', { title: 'Bookworm' })
    expect(ownedTitles(db, 'Bard')).toEqual(['Bard', 'Bookworm'])
    insertRow(db, { reason: 'seasontitle:0', points: 0, gold: 50, at: AT, stat: null, meta: { title: 'Season of the Long Night Veteran' } })
    expect(ownedTitles(db, 'Bard')).toEqual(['Bard', 'Bookworm', 'Season of the Long Night Veteran'])
    expect(gameSheet(db, AT).titles).not.toContain('Season of the Long Night')
    store.setSetting('game_title', 'Bookworm'); expect(chosenTitle(store, ['Bard', 'Bookworm'])).toBe('Bookworm')
    expect(chosenTitle(store, ['Bard'])).toBe('Bard')
  })
  it('POST /api/game/gear and /title: 403 for a stranger, 400 for anything not owned, setting unchanged', async () => {
    const { db, store } = rig(); const app = createApi(db, { rootPeer: () => true, stackCallers: { login: 'me@github', ips: ['100.1.1.1'] } } as never)
    const OWNER = { 'tailscale-user-login': 'me@github', 'x-forwarded-for': '100.1.1.1' }
    const post = (path: string, b: unknown, who: Record<string, string> = OWNER) => app.request(path, { method: 'POST', headers: { 'content-type': 'application/json', ...who }, body: JSON.stringify(b) })
    earn(db, 'level_5', { gear: "Traveller's Cloak" })
    expect((await post('/api/game/gear', { slot: 'back', item: null }, {})).status).toBe(403)
    expect((await post('/api/game/title', { title: 'Bard' }, { 'tailscale-user-login': 'tv@github', 'x-forwarded-for': '100.9.9.9' })).status).toBe(403)
    expect((await post('/api/game/gear', { slot: 'hand', item: 'Iron Bracers' })).status).toBe(400)
    expect((await post('/api/game/gear', { slot: 'neck', item: null })).status).toBe(400)
    expect((await post('/api/game/title', { title: 'Veteran' })).status).toBe(400)
    expect((await post('/api/game/title', { title: 5 })).status).toBe(400)
    expect(store.getSetting('game_gear_hand', '')).toBe(''); expect(store.getSetting('game_title', '')).toBe('')
    earn(db, 'iron_week', { gear: 'Iron Bracers' }); earn(db, 'level_20', { title: 'Veteran' })
    expect((await post('/api/game/gear', { slot: 'hand', item: 'Iron Bracers' })).status).toBe(200)
    expect((await post('/api/game/title', { title: 'Veteran' })).status).toBe(200)
    const s = await (await app.request('/api/game')).json()
    expect(s.title).toBe('Veteran'); expect(s.titles).toContain('Veteran'); expect(s.gear.find((g: any) => g.slot === 'hand').item).toBe('Iron Bracers')
  })
})
