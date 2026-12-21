import type { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import { audibleApi, type AudibleApi } from './audibleLive.js'
import { addBook } from './books.js'
import { localDay } from './day.js'
import { pushAllowed, releasePush, reservePush } from './readingPush.js'
import type { Store } from './store.js'

// New books in a series he reads, from his own Audible login. Told once per book; adding it to his list is always his tap.
const AUTH_DIR = fileURLToPath(new URL('../data/audible', import.meta.url))
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const rels = (r: unknown): Record<string, unknown>[] => (isObj(r) && isObj(r.product) && Array.isArray(r.product.relationships) ? r.product.relationships.filter(isObj) : [])

// The series' own asin, asked once per series and kept (a series with no parent is remembered as '-').
async function seriesAsin(store: Store, api: AudibleApi, series: string, bookAsin: string): Promise<string | null> {
  const key = `series_asin:${series.toLowerCase()}`, kept = store.getSetting(key, '')
  if (kept) return kept === '-' ? null : kept
  const parent = rels(await api(`1.0/catalog/products/${bookAsin}`, { response_groups: 'relationships' })).find((r) => r.relationship_type === 'series' && r.relationship_to_product === 'parent' && typeof r.asin === 'string')
  store.setSetting(key, parent ? (parent.asin as string) : '-')
  return parent ? (parent.asin as string) : null
}

const dayMonth = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' })
// Audible fills an unknown date with YYYY-01-01: a future one is "no date yet", not a real day.
export const releaseLine = (title: string, releaseDate: string | null, today: string): string =>
  releaseDate && releaseDate > today
    ? (releaseDate.endsWith('-01-01') ? `${title} is coming in ${releaseDate.slice(0, 4)} (no date yet)` : `${title} comes out ${dayMonth.format(new Date(`${releaseDate}T12:00:00Z`))}`)
    : `${title} is out`

// Same book, different edition: lowercase, no ": subtitle", no (...) or [...], no trailing "part N of M". "Book N" stays: it is what tells two books apart.
export const normTitle = (t: string): string =>
  t.toLowerCase().split(':')[0].replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/[\s,-]*\bpart\s+\d+(?:\s+of\s+\d+)?\s*$/, '').replace(/\s+/g, ' ').trim()

const RECENT_DAYS = 30, MAX_KEYS = 5
const daysBefore = (day: string, n: number): string => new Date(Date.parse(`${day}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10)

export type ReleaseSend = (text: string, keys: { text: string; data: string }[]) => Promise<unknown>

// The real Audible export has no series columns: resolve them once per asin (a "none" answer is kept too) and only ever fill gaps.
async function fillSeries(store: Store, api: AudibleApi): Promise<void> {
  const db = store.db
  const gaps = db.prepare("SELECT id, asin FROM books WHERE asin IS NOT NULL AND (series IS NULL OR series_no IS NULL) AND status IN ('reading', 'paused', 'read')").all() as { id: number; asin: string }[]
  for (const g of gaps) {
    const key = `book_series:${g.asin}`
    let kept = store.getSetting(key, '')
    if (!kept) {
      try {
        const parent = rels(await api(`1.0/catalog/products/${g.asin}`, { response_groups: 'relationships' })).find((r) => r.relationship_type === 'series' && r.relationship_to_product === 'parent' && typeof r.asin === 'string')
        const no = parent ? Number(parent.sequence) : NaN
        let title: string | null = null
        if (parent) {
          const info = await api(`1.0/catalog/products/${parent.asin}`, { response_groups: 'product_desc' })
          title = isObj(info) && isObj(info.product) && typeof info.product.title === 'string' ? info.product.title.slice(0, 160) : null
        }
        kept = title ? JSON.stringify({ series: title, no: Number.isFinite(no) ? no : null, asin: parent!.asin }) : '-'
        store.setSetting(key, kept)
      } catch { continue } // not kept: asked again next pass
    }
    if (kept === '-') continue
    const v = JSON.parse(kept) as { series: string; no: number | null; asin: string }
    db.prepare('UPDATE books SET series = coalesce(series, ?), series_no = coalesce(series_no, ?) WHERE id = ?').run(v.series, v.no, g.id)
    if (!store.getSetting(`series_asin:${v.series.toLowerCase()}`, '')) store.setSetting(`series_asin:${v.series.toLowerCase()}`, v.asin)
  }
}

type Told = { asin: string; title: string; date: string | null; seq: number; series: string; author: string | null }

// One pass over every series he follows. Released books are news, not a catalogue: a series' first pass is a silent baseline (only future or last-30-days books alert),
// editions of one book count once, and everything new goes out as ONE message under ONE slot of the shared push cap.
export async function checkReleases(store: Store, api: AudibleApi, nowIso: string, send: ReleaseSend): Promise<number> {
  const db = store.db, today = localDay(nowIso), recent = daysBefore(today, RECENT_DAYS)
  if (!reservePush(store, nowIso)) return 0 // the shared cap or quiet hours: a later pass
  const pending: Told[] = []
  let sent = false
  try {
    await fillSeries(store, api)
    const all = db.prepare('SELECT series, series_no, status, asin, author FROM books WHERE series IS NOT NULL AND series_no IS NOT NULL').all() as { series: string; series_no: number; status: string; asin: string | null; author: string | null }[]
    const groups = new Map<string, typeof all>()
    for (const b of all) groups.set(b.series.toLowerCase(), [...(groups.get(b.series.toLowerCase()) ?? []), b])
    for (const books of groups.values()) {
      const follow = books.find((b) => b.asin && ['reading', 'paused', 'read'].includes(b.status))
      const highest = books.reduce((a, b) => (b.series_no > a.series_no ? b : a))
      if (!follow || highest.status === 'dropped') continue // a series he walked away from at its top stays quiet
      const top = highest.series_no, series = follow.series // every status counts; a dropped top was skipped above
      const sa = await seriesAsin(store, api, series, follow.asin!)
      if (!sa) continue
      const recorded = db.prepare('SELECT asin, title FROM release_alerts WHERE lower(series) = ?').all(series.toLowerCase()) as { asin: string; title: string }[]
      const baseline = recorded.length === 0, seen = new Set(recorded.map((r) => normTitle(r.title)))
      for (const c of rels(await api(`1.0/catalog/products/${sa}`, { response_groups: 'relationships' }))) {
        const asin = c.asin, seq = Number(c.sequence)
        if (c.relationship_to_product !== 'child' || typeof asin !== 'string' || !Number.isFinite(seq) || seq <= top) continue
        if (db.prepare('SELECT 1 FROM books WHERE asin = ?').get(asin) || db.prepare('SELECT 1 FROM release_alerts WHERE asin = ?').get(asin) || pending.some((p) => p.asin === asin)) continue
        const info = await api(`1.0/catalog/products/${asin}`, { response_groups: 'product_desc,product_attrs' })
        const p = isObj(info) && isObj(info.product) ? info.product : null
        const title = p && typeof p.title === 'string' ? p.title.slice(0, 160) : null
        if (!title) continue
        const date = p && typeof p.release_date === 'string' && /^\d{4}-\d{2}-\d{2}/.test(p.release_date) ? p.release_date.slice(0, 10) : null
        if (date && date.endsWith('-01-01') && date > daysBefore(today, -365)) continue // Audible's stand-in for "no date" (seen as 2200-01-01): not news yet, looked at again next pass
        const norm = normTitle(title), dup = seen.has(norm)
        seen.add(norm)
        if (dup || (baseline && !(date && date >= recent))) {
          db.prepare('INSERT INTO release_alerts (asin, title, series, series_no, release_date, author, at, told) VALUES (?, ?, ?, ?, ?, ?, ?, 0)').run(asin, title, series, seq, date, follow.author, nowIso)
        } else pending.push({ asin, title, date, seq, series, author: follow.author })
      }
    }
    if (!pending.length) return 0
    const shown = pending.slice(0, MAX_KEYS), more = pending.length - shown.length
    const text = `New in your series: ${shown.map((t) => releaseLine(t.title, t.date, today)).join(' · ')}${more ? ` · +${more} more tomorrow` : ''}`
    // Rows first: the Add keys work from the moment the message is in his chat. The "+N more" wait for a later pass.
    const ins = db.prepare('INSERT INTO release_alerts (asin, title, series, series_no, release_date, author, at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    for (const t of shown) ins.run(t.asin, t.title, t.series, t.seq, t.date, t.author, nowIso)
    const turnsBefore = (db.prepare('SELECT coalesce(max(id), 0) n FROM lily_turns').get() as { n: number }).n
    try {
      await send(text, shown.map((t) => ({ text: `Add ${t.title.length > 28 ? `${t.title.slice(0, 27)}…` : t.title}`, data: `ra:${t.asin}` })))
    } catch (e) {
      // A refused phone alert after the chat turn was saved still reached him (2026-11-07: the keys said "I don't have that book any more").
      // Only a message that never got into the chat is undone, so the next pass tells him.
      if (!db.prepare('SELECT 1 FROM lily_turns WHERE id > ? AND substr(text, 1, length(?)) = ?').get(turnsBefore, text, text)) {
        const del = db.prepare('DELETE FROM release_alerts WHERE asin = ?')
        for (const t of shown) del.run(t.asin)
        throw e
      }
      console.error('release alert not accepted; the chat has it', e instanceof Error ? e.message : 'error')
    }
    sent = true
    return shown.length
  } finally { if (!sent) releasePush(store, nowIso) }
}

let running = false
// Once per London day, only with a login. A day with nothing allowed (quiet hours, cap) is not used up, so the next tick can try.
export async function releaseTick(store: Store, nowIso: string, send: ReleaseSend, api: AudibleApi = audibleApi, hasAuth: () => boolean = () => existsSync(join(AUTH_DIR, 'config.toml'))): Promise<void> {
  const day = localDay(nowIso)
  if (running || store.getSetting('release_last', '') === day || store.getSetting('release_retry_at', '') > nowIso || !hasAuth() || !pushAllowed(store, nowIso)) return
  running = true
  try { await checkReleases(store, api, nowIso, send); store.setSetting('release_last', day) } catch (e) { console.error('release check error', e instanceof Error ? e.message : 'error'); store.setSetting('release_retry_at', new Date(Date.parse(nowIso) + 3_600_000).toISOString()) /* a failed pass is not the day's pass: tried again in an hour */ } finally { running = false }
}

// "Add to my list": a Not started book with its asin, series and number. Always his tap.
export function addReleased(db: DatabaseSync, asin: string, nowIso: string): string {
  const r = db.prepare('SELECT * FROM release_alerts WHERE asin = ?').get(asin) as { title: string; series: string; series_no: number | null; author: string | null; added: number } | undefined
  if (!r) return "I don't have that book any more."
  if (r.added || db.prepare('SELECT 1 FROM books WHERE asin = ?').get(asin)) return `${r.title} is already on your list.`
  const b = addBook(db, { title: r.title, author: r.author }, nowIso)
  if (!b) return `${r.title} is already on your list.`
  db.prepare("UPDATE books SET source = 'audible', format = 'audio', status = 'want', asin = ?, series = ?, series_no = ? WHERE id = ?").run(asin, r.series, r.series_no, b.id)
  db.prepare('UPDATE release_alerts SET added = 1 WHERE asin = ?').run(asin)
  return `Added ${r.title} to your list.`
}
