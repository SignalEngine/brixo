import { brixoDay } from './day.js'
import type { NtfyPush } from './ntfy.js'
import type { Store } from './store.js'

// The desk reports about every 31 s while he is seen.
export const DESK_SEEN_MS = 90_000
// He is at the desk and Brixo may put something on his face there.
export function atDesk(store: Store, nowIso: string): boolean {
  const seen = store.getSetting('desk_last_seen', '')
  return !!seen && Date.parse(nowIso) - Date.parse(seen) <= DESK_SEEN_MS && store.getSetting('bubbles', 'on') !== 'off'
}

export const BUBBLE_TTL_MS = 10 * 60_000
// Hidden from a stranger (deskApi hideBubbles): no answer and cut short of its 10 min. He did not have it.
export const HIDDEN_SQL = `(answered_at IS NULL AND expires_at < strftime('%Y-%m-%dT%H:%M:%fZ', created_at, '+${BUBBLE_TTL_MS / 1000} seconds'))`

// The phone ping leaves a pop-up this long to appear while he is at the desk.
export const POPUP_WAIT_MS = 20 * 60_000
// 'had': drawn for its full time in the last 2 h, or "Not now" today. The phone stays quiet. A pop-up cut short by a meeting or a stranger does not count.
// 'live': on his face now. Too early to say: it may still be cut short.
export function popUpHadIt(store: Store, kind: 'water' | 'wind_down', nowIso: string): 'had' | 'live' | null {
  const drawn = store.db.prepare(`SELECT MAX(outcome IS NULL AND answered_at IS NULL AND expires_at > ?) AS live FROM bubbles
    WHERE kind = ? AND shown_at >= ? AND outcome IS NOT 'replaced' AND NOT ${HIDDEN_SQL}`).get(nowIso, kind, new Date(Date.parse(nowIso) - 2 * 3_600_000).toISOString()) as { live: number | null }
  if (drawn.live !== null) return drawn.live ? 'live' : 'had'
  const no = store.db.prepare("SELECT answered_at FROM bubbles WHERE kind = ? AND outcome = 'no' ORDER BY answered_at DESC LIMIT 1").get(kind) as { answered_at: string } | undefined
  return no && brixoDay(no.answered_at) === brixoDay(nowIso) ? 'had' : null
}

const UNDRAWN_MS = 2 * 60_000, DRAWN_MS = 60_000, RETRY_MS = 60_000, GIVE_UP_MS = 3_600_000
type Phone = { push(p: NtfyPush): Promise<void> }

// One place at a time: while he is at the desk, a text alert waits on the face as a 'note' bubble instead of ringing the phone.
// deskFirstTick sends it on to the phone if it was not seen. Spoken clips go straight through.
export function createDeskFirst(o: { store: Store; ntfy: Phone; bubblesOn: () => boolean }): Phone {
  return {
    async push(p) {
      const now = new Date().toISOString()
      if (p.audio || !o.bubblesOn() || !atDesk(o.store, now)) return o.ntfy.push(p)
      const { audio: _, ...kept } = p
      o.store.db.prepare("INSERT INTO bubbles (kind, text, push, created_at, expires_at) VALUES ('note', ?, ?, ?, ?)").run(p.message, JSON.stringify(kept), now, new Date(Date.parse(now) + BUBBLE_TTL_MS).toISOString())
    },
  }
}

// Per store: one tick at a time, and when each note was last tried (memory only: a restart may retry at once).
const state = new WeakMap<Store, { busy: boolean; tried: Map<number, number> }>()

export async function deskFirstTick(store: Store, now: string, ntfy: Phone): Promise<void> {
  const s = state.get(store) ?? { busy: false, tried: new Map<number, number>() }
  state.set(store, s)
  if (s.busy) return
  s.busy = true
  try {
    const nowMs = Date.parse(now)
    const notes = store.db.prepare("SELECT id, push, created_at, shown_at, expires_at FROM bubbles WHERE kind = 'note' AND outcome IS NULL ORDER BY id").all() as { id: number; push: string; created_at: string; shown_at: string | null; expires_at: string }[]
    const done = (id: number, outcome: 'seen' | 'phone' | 'expired') => { store.db.prepare('UPDATE bubbles SET outcome = ? WHERE id = ? AND outcome IS NULL').run(outcome, id); s.tried.delete(id) }
    for (const n of notes) {
      const seen = store.getSetting('desk_last_seen', '')
      // A report after the note left the face (expired, or hidden from a stranger) proves nothing.
      if (n.shown_at !== null && seen >= n.shown_at && seen <= n.expires_at) { done(n.id, 'seen'); continue }
      const age = nowMs - Date.parse(n.created_at)
      if (age > GIVE_UP_MS) { done(n.id, 'expired'); continue }
      const due = n.shown_at !== null ? nowMs - Date.parse(n.shown_at) >= DRAWN_MS : !seen || age >= UNDRAWN_MS
      if (!due || nowMs - (s.tried.get(n.id) ?? -Infinity) < RETRY_MS) continue
      s.tried.set(n.id, nowMs)
      try {
        await ntfy.push(JSON.parse(n.push) as NtfyPush)
        done(n.id, 'phone')
      } catch (e) {
        if (e instanceof Error && e.message === 'ntfy 429') done(n.id, 'phone') // rate limited: the chat has it (as bot.push does)
        else console.error('desk note push failed', e instanceof Error ? e.message : 'error')
      }
    }
  } finally { s.busy = false }
}
