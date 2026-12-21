// The chat screen's logic as pure functions. No DOM, so it can be tested.
import { SOURCE_TAG } from '../talk/talkView'

export type ChatMedia = { kind: 'photo' | 'video' | 'doc'; name: string; url: string }
export type BubblePage = 'life:spa' | 'life:food' | 'life:today' | 'work:tasks'
export type ChatKey = { text: string; data: string; state?: 'done' | 'no' | 'expired'; page?: BubblePage; bubble?: true } // state: a desk bubble's button after it was answered or ran out
// A digest Open key carries its URL as data: it opens in a new tab and never calls the key API.
export const isLinkKey = (k: ChatKey) => k.data.startsWith('https://mail.google.com/')
export type ChatTurn = {
  id: number; at: string; source: 'telegram' | 'app' | 'talk' | 'say' | 'push'
  who: 'james' | 'lily'; text: string; media: ChatMedia[] | null; keys: ChatKey[] | null; undoable: boolean
  replyTo?: Quote | null // his turn only: the Lily message he swiped to reply to (text clipped to 80); absent once that turn is pruned
}
export type Quote = { id: number; text: string }

// New turns and changed ones (a used key, a spent undo) replace what we have by id; the result is oldest first.
export function mergeTurns(have: ChatTurn[], incoming: ChatTurn[]): ChatTurn[] {
  const byId = new Map<number, ChatTurn>()
  for (const t of have) byId.set(t.id, t)
  for (const t of incoming) byId.set(t.id, t)
  return [...byId.values()].sort((a, b) => a.id - b.id)
}

// "on Telegram", "from a session": only what didn't start here; the app itself, a push (her own message), a voice turn and anything unknown get none.
export const sourceTag = (source: string): string | null => SOURCE_TAG[source] ?? null

// Turns that may play the arrival motion: new since the last load, never the first load, never his own message whose outgoing row already played it.
export const arrivedIds = (before: Set<number>, merged: ChatTurn[], firstLoad: boolean, sent: Set<number>): number[] =>
  firstLoad ? [] : merged.filter((t) => !before.has(t.id) && !sent.has(t.id)).map((t) => t.id)

export const TIME_GAP_MS = 10 * 60_000
// A time line shows above a row when it is the first or more than 10 minutes after the one before.
export const showTime = (prevAt: string | null, at: string): boolean => prevAt === null || Date.parse(at) - Date.parse(prevAt) > TIME_GAP_MS

// Only https:// becomes a link. The match stops at spaces and brackets and drops trailing punctuation; nothing else is parsed.
export type TextPart = { text: string; href?: string }
export function linkParts(text: string): TextPart[] {
  const parts: TextPart[] = []
  let last = 0
  for (const m of text.matchAll(/https:\/\/[^\s<>"']+/g)) {
    let url = m[0].replace(/[.,;:!?]+$/, '')
    while (/[)\]]$/.test(url) && (url.split(url.endsWith(')') ? ')' : ']').length > url.split(url.endsWith(')') ? '(' : '[').length)) url = url.slice(0, -1).replace(/[.,;:!?]+$/, '') // a closing bracket belongs to the link only when it has its opener
    if (url.length <= 'https://'.length) continue
    let href: string
    try { const u = new URL(url); if (u.protocol !== 'https:') continue; href = u.href } catch { continue }
    if (m.index! > last) parts.push({ text: text.slice(last, m.index) })
    parts.push({ text: url, href })
    last = m.index! + url.length
  }
  if (last < text.length) parts.push({ text: text.slice(last) })
  return parts
}

// ---- attachments ----
export const MAX_ATTACH = 5
export const DOC_EXTS = ['pdf', 'txt', 'md', 'csv', 'json', 'docx']
export const DOC_MAX = 20 * 1024 * 1024
export const WRONG_TYPE = 'Only PDF, Word and text files can be read'
export type Picked = { name: string; type: string; size: number }
export type Attachment<F = Picked> = { id: number; kind: 'image' | 'doc'; name: string; file: F }

export function classify(f: Picked): 'image' | 'doc' | { error: string } {
  if (f.type.startsWith('image/')) return 'image'
  const ext = f.name.toLowerCase().split('.').pop() ?? ''
  if (!DOC_EXTS.includes(ext) || !f.name.includes('.')) return { error: `${f.name}: ${WRONG_TYPE}` }
  return f.size > DOC_MAX ? { error: `${f.name}: over 20 MB` } : 'doc'
}

// Adds what fits (up to 5 in all); a wrong type or a file that doesn't fit is named in `errors` and the rest stay.
export function addAttachments<F extends Picked>(have: Attachment<F>[], picked: F[], nextId: number): { list: Attachment<F>[]; errors: string[] } {
  const list = [...have]
  const errors: string[] = []
  for (const f of picked) {
    const k = classify(f)
    if (typeof k === 'object') errors.push(k.error)
    else if (list.length >= MAX_ATTACH) errors.push(`${f.name}: only ${MAX_ATTACH} at a time`)
    else list.push({ id: nextId + list.length + errors.length, kind: k, name: f.name, file: f })
  }
  return { list, errors }
}

export const canSend = (text: string, atts: unknown[]) => text.trim().length > 0 || atts.length > 0
// With photos and a document both queued, the text goes with the photos.
export const mixedNote = (atts: Attachment<unknown>[]) => atts.some((a) => a.kind === 'image') && atts.some((a) => a.kind === 'doc') ? 'Your message goes with the photos.' : null

export type Group<F = Picked> = { kind: 'text' | 'photos' | 'doc'; text: string | undefined; files: Attachment<F>[] }
// One request per group: the photos together first, then each document alone. The text rides with the first group.
export function sendGroups<F>(text: string, atts: Attachment<F>[]): Group<F>[] {
  const t = text.trim() || undefined
  const photos = atts.filter((a) => a.kind === 'image')
  const docs = atts.filter((a) => a.kind === 'doc')
  const groups: Group<F>[] = [
    ...(photos.length ? [{ kind: 'photos' as const, text: undefined, files: photos }] : []),
    ...docs.map((d) => ({ kind: 'doc' as const, text: undefined, files: [d] })),
  ]
  if (!groups.length) return [{ kind: 'text', text: t, files: [] }]
  groups[0].text = t
  return groups
}

// ---- optimistic rows ----
export type RowState = 'sending' | 'sent' | 'failed'
export type OutRow<F = Picked> = { key: number; group: Group<F>; state: RowState; turnId: number | null; error?: string; replyTo?: Quote }
// A reply is text only (the server refuses it with files), so only a text group carries the quote; Retry keeps it because the row does.
export const startRow = <F>(key: number, group: Group<F>, replyTo?: Quote | null): OutRow<F> => ({ key, group, state: 'sending', turnId: null, ...(replyTo && group.kind === 'text' ? { replyTo } : {}) })
export const sentRow = <F>(r: OutRow<F>, turnId: number): OutRow<F> => ({ ...r, state: 'sent', turnId })
// A failed row keeps its text and files, so Retry sends exactly the same thing.
export const failedRow = <F>(r: OutRow<F>, error?: string): OutRow<F> => ({ ...r, state: 'failed', error })
export const retryRow = <F>(r: OutRow<F>): OutRow<F> => ({ ...r, state: 'sending', error: undefined })
// A sent row is dropped once the server's own copy of that turn is in the log.
export const visibleRows = <F>(rows: OutRow<F>[], turns: ChatTurn[]): OutRow<F>[] => rows.filter((r) => r.turnId === null || !turns.some((t) => t.id === r.turnId))

// ---- waiting for her ----
export const WAIT_FAST_MS = 700
export const WAIT_SLOW_MS = 5000
export const STILL_AFTER_MS = 90_000
// After a send is accepted: reading until she has answered every send still open (each one gets one app reply, or its failure line); after 90 s say it is still working.
export type Waiting = { turnId: number; count: number; since: number }
export function waitView(w: Waiting | null, turns: ChatTurn[], now: number): { show: 'reading' | 'still' | null; pollMs: number } {
  if (!w || turns.filter((t) => t.who === 'lily' && t.source === 'app' && t.id > w.turnId).length >= w.count) return { show: null, pollMs: WAIT_SLOW_MS }
  return now - w.since >= STILL_AFTER_MS ? { show: 'still', pollMs: WAIT_SLOW_MS } : { show: 'reading', pollMs: WAIT_FAST_MS }
}

// A send still open adds to the wait; otherwise this send starts a new one from its own turn.
export const waitMore = (w: Waiting | null, turnId: number, turns: ChatTurn[], now: number): Waiting =>
  w && waitView(w, turns, now).show ? { ...w, count: w.count + 1, since: now } : { turnId, count: 1, since: now }

// Nothing a poll could change in the log has changed: same turns, same keys, same Undo. The screen then skips the redraw.
export const sameTurns = (a: ChatTurn[], b: ChatTurn[]): boolean =>
  a.length === b.length && a.every((t, i) => t.id === b[i].id && t.undoable === b[i].undoable && JSON.stringify(t.keys) === JSON.stringify(b[i].keys))

// The poll loop, apart from the screen so it runs on a fake clock in tests. Only one timer is ever pending.
// kick: a send was accepted, so drop the pending tick and poll within the interval pollMs gives now.
// refresh resolves false when it failed: after 2 in a row the loop polls slowly until one works.
export const POLL_FAILS_TO_SLOW = 2
export function pollLoop(o: { refresh: () => Promise<boolean>; pollMs: () => number; visible: () => boolean }): { kick(): void; stop(): void } {
  let stopped = false, fails = 0
  let t: ReturnType<typeof setTimeout> | undefined
  const schedule = () => { clearTimeout(t); if (!stopped) t = setTimeout(tick, fails >= POLL_FAILS_TO_SLOW ? WAIT_SLOW_MS : o.pollMs()) }
  const tick = async () => {
    if (o.visible()) fails = (await o.refresh()) ? 0 : fails + 1
    schedule()
  }
  schedule()
  return { kick: schedule, stop: () => { stopped = true; clearTimeout(t) } }
}

// The stand-in line for a file sent with no words: the file itself already shows that.
export const turnText = (t: ChatTurn): string => (t.media?.length && /^\[sent [^\]]*\]$/.test(t.text) ? '' : t.text)

// Her latest reply with something to hear (not a voice turn, not a push).
export const latestReplyId = (turns: ChatTurn[]): number | null => turns.findLast((t) => t.who === 'lily' && (t.source === 'app' || t.source === 'telegram'))?.id ?? null
export const newestId = (turns: ChatTurn[]): number => turns.reduce((m, t) => Math.max(m, t.id), 0)

// ---- swipe to reply ----
export const SWIPE_EDGE = 24, SWIPE_LOCK = 10, SWIPE_ARM = 60, SWIPE_CAP = 80
export type Swipe = { dx: number; locked: 'x' | 'y' | null; armed: boolean }
// One finger on a Lily bubble. Starts at either screen edge belong to Android's back gesture; after 10 px the larger axis wins and y means do nothing.
// Only a rightward drag counts. dx follows the finger to 60 px, then stretches (a third of the way) up to 80.
export function swipeStep(startX: number, startY: number, x: number, y: number, screenW: number): Swipe {
  const none = { dx: 0, locked: null, armed: false } as const
  if (startX < SWIPE_EDGE || startX > screenW - SWIPE_EDGE) return { ...none, locked: 'y' }
  const rx = x - startX, ry = y - startY
  if (Math.max(Math.abs(rx), Math.abs(ry)) < SWIPE_LOCK) return none
  if (Math.abs(ry) >= Math.abs(rx)) return { ...none, locked: 'y' }
  if (rx <= 0) return { ...none, locked: 'x' }
  return { dx: rx <= SWIPE_ARM ? rx : Math.min(SWIPE_CAP, SWIPE_ARM + (rx - SWIPE_ARM) / 3), locked: 'x', armed: rx >= SWIPE_ARM }
}

// A desk bubble's button once answered or expired: a disabled label, never a press (fix 14).
export const KEY_STATE_LABEL = { done: 'Done', no: 'Not now', expired: 'Expired' } as const
// A desk bubble's button also opens a page on the phone: the server names it (Spa, Food, or the raced task's side).
export const bubblePage = (k: ChatKey): BubblePage | null => k.page ?? null
