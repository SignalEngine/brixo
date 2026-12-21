import type { Store } from './store.js'

const KEY = 'asides_sent'
const WEEK_MS = 7 * 24 * 3_600_000
type Sent = { at: string; text: string }
const norm = (t: string) => t.trim().toLowerCase()

const recent = (store: Store, at: string): Sent[] => {
  try {
    const l = JSON.parse(store.getSetting(KEY, '[]')) as Sent[]
    return l.filter((s) => Date.parse(at) - Date.parse(s.at) < WEEK_MS)
  } catch { return [] }
}

// An aside is shown only if none of her last 3 replies had one (plain differs from text) and the same words weren't sent in the last 7 days.
// Records it when it says yes, so call it only when the aside will be shown.
export function takeAside(store: Store, aside: string, at: string): boolean {
  const last = store.db.prepare("SELECT text, plain FROM lily_turns WHERE who = 'lily' ORDER BY id DESC LIMIT 3").all() as { text: string; plain: string | null }[]
  if (last.some((t) => t.plain != null && t.plain !== t.text)) return false
  const sent = recent(store, at)
  if (sent.some((s) => norm(s.text) === norm(aside))) return false
  store.setSetting(KEY, JSON.stringify([...sent, { at, text: aside }]))
  return true
}
