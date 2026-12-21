import { describe, expect, it } from 'vitest'
import { BUBBLE_PROPOSAL_TTL_MS, bubbleKeyStates, bubbleTick, declineBubble, runBubble } from '../src/bubbles.js'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { chatTurns } from '../src/turns.js'

const NOW = '2026-12-01T12:00:00.000Z'
const ahead = (m: number) => new Date(Date.parse(NOW) + m * 60_000).toISOString()
async function made() {
  const store = createStore(openDb(':memory:'))
  store.setSetting('water_goal_ml', '2500'); store.setSetting('desk_last_seen', NOW)
  await bubbleTick(store, NOW, { events: async () => [], talkOpen: () => false })
  const turn = chatTurns(store.db).at(-1)!, key = turn.keys![0]
  const pid = Number(key.data.slice(2))
  const bubbleId = (store.db.prepare('SELECT id FROM bubbles WHERE proposal_id = ?').get(pid) as { id: number }).id
  return { store, turn, key, pid, bubbleId }
}

describe('app button state (fix 14)', () => {
  it('a fresh bubble button has no state', async () => {
    const m = await made()
    expect(bubbleKeyStates(m.store.db, [m.key], ahead(1))).toEqual([{ ...m.key, bubble: true }])
  })
  it('after a desk or voice yes the button reads Done; after a no, Not now; both stay in the turn', async () => {
    const a = await made()
    runBubble(a.store, a.pid, 'water', ahead(1))
    expect(bubbleKeyStates(a.store.db, [a.key], ahead(2))[0]).toMatchObject({ state: 'done' })
    const b = await made()
    declineBubble(b.store, b.bubbleId, ahead(1))
    expect(bubbleKeyStates(b.store.db, [b.key], ahead(2))[0]).toMatchObject({ state: 'no' })
  })
  it('after 30 min (the app window) an unanswered button reads Expired; at 29 min it is still live', async () => {
    const m = await made()
    expect(bubbleKeyStates(m.store.db, [m.key], ahead(29))[0].state).toBeUndefined()
    expect(bubbleKeyStates(m.store.db, [m.key], new Date(Date.parse(NOW) + BUBBLE_PROPOSAL_TTL_MS + 1000).toISOString())[0]).toMatchObject({ state: 'expired' })
  })
  it('a key that is not a bubble proposal is left alone', async () => {
    const m = await made()
    const other = { text: 'Done', data: 'f-:1' }
    expect(bubbleKeyStates(m.store.db, [other], ahead(1))).toEqual([other])
  })
  it('GET /api/chat carries the state on the key', async () => {
    const m = await made()
    runBubble(m.store, m.pid, 'water', ahead(1))
    const app = createApi(m.store.db, {})
    const turns = (await (await app.request('/api/chat')).json()) as { keys: { data: string; state?: string }[] | null }[]
    expect(turns.at(-1)!.keys![0]).toMatchObject({ data: m.key.data, state: 'done' })
  })
})

describe('terminal outcomes show a disabled label (review round 1, item 6)', () => {
  it('replaced and expired read Expired, answered yes reads Done, no reads Not now', async () => {
    for (const [outcome, state] of [['replaced', 'expired'], ['expired', 'expired'], ['yes', 'done'], ['no', 'no']] as const) {
      const m = await made()
      m.store.db.prepare('UPDATE bubbles SET outcome = ? WHERE id = ?').run(outcome, m.bubbleId)
      expect(bubbleKeyStates(m.store.db, [m.key], ahead(1))[0]).toMatchObject({ state })
    }
  })
})

