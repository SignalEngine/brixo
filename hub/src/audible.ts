import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import type { DatabaseSync } from 'node:sqlite'
import { addBook } from './books.js'
import { findBook, setPlace, syncFinished, syncPct } from './bookMemory.js'
import { localDay } from './day.js'
import { createStore } from './store.js'

export type AudibleRow = { asin: string; title: string; authors: string | null; series_title: string | null; series_sequence: string | null; percent_complete: number | null; is_finished: boolean | string | null }

const AUTH_DIR = fileURLToPath(new URL('../data/audible', import.meta.url))

type Found = { id: number; status: string; pos_source: string | null; pos_pct: number | null }

// One pass over `audible library export` rows. Match by asin, then by title. His own photo/chat place is never replaced: Audible only adds the percent.
export function importAudible(db: DatabaseSync, rows: AudibleRow[], at: string): { added: number; updated: number } {
  let added = 0, updated = 0
  for (const r of rows) {
    if (!r.asin || !r.title) continue
    const fin = String(r.is_finished).toLowerCase(), finished = fin === 'true' ? true : fin === 'false' ? false : null // empty = unknown
    const pct = typeof r.percent_complete === 'number' && r.percent_complete > 0 ? r.percent_complete : null
    const seriesNo = r.series_sequence !== null && r.series_sequence !== '' && Number.isFinite(Number(r.series_sequence)) ? Number(r.series_sequence) : null
    const find = (id: number) => db.prepare('SELECT id, status, pos_source, pos_pct FROM books WHERE id = ?').get(id) as Found
    const byAsin = db.prepare('SELECT id FROM books WHERE asin = ?').get(r.asin) as { id: number } | undefined
    const known = byAsin?.id ?? findBook(db, r.title, { exact: true, author: r.authors })?.id
    let b: Found
    if (known === undefined) {
      const created = addBook(db, { title: r.title, author: r.authors }, at)
      if (!created) continue
      db.prepare("UPDATE books SET source = 'audible', format = coalesce(format, 'audio'), status = ? WHERE id = ?").run(finished ? 'read' : pct ? 'reading' : 'want', created.id)
      b = find(created.id)
      added++
    } else {
      b = find(known)
      updated++
    }
    db.prepare('UPDATE books SET asin = coalesce(asin, ?), format = coalesce(format, \'audio\'), series = coalesce(series, ?), series_no = coalesce(series_no, ?) WHERE id = ?').run(r.asin, r.series_title ?? null, seriesNo, b.id) // the real export has no series columns
    if (b.status === 'dropped') continue
    if (syncFinished(db, b.id, 'audible', finished)) continue
    if (finished) continue // finished, but a stale flag on a book he set himself
    if (pct === null || pct === b.pos_pct) continue // unchanged: keep the time he last moved, so Reading now still puts the book he is on first
    if (b.pos_source === 'photo' || b.pos_source === 'chat') syncPct(db, b.id, pct)
    else setPlace(db, b.id, { chapter: null, page: null, pct, source: 'audible' }, at)
  }
  return { added, updated }
}

// Null when there is no login yet. Throws (after one bare log line) when the export fails: stderr can hold account details, so none of it is kept.
async function exportLibrary(): Promise<string | null> {
  if (!existsSync(join(AUTH_DIR, 'config.toml'))) return null
  const dir = await mkdtemp(join(tmpdir(), 'audible-'))
  try {
    const out = join(dir, 'library.json')
    await new Promise<void>((resolve, reject) => execFile('audible', ['library', 'export', '--format', 'json', '--output', out], { env: { ...process.env, AUDIBLE_CONFIG_DIR: AUTH_DIR }, timeout: 120_000 }, (err) => (err ? reject(new Error('export failed')) : resolve())))
    return await readFile(out, 'utf8')
  } catch {
    console.error('audible: export failed')
    throw new Error('export failed')
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

let running = false
// Once per London day (audible_last), like the weather tick. No login = a silent no-op. A failure is tried once that day, not every tick.
export async function audibleTick(db: DatabaseSync, nowIso: string, run: () => Promise<string | null> = exportLibrary): Promise<void> {
  if (running) return
  const store = createStore(db), day = localDay(nowIso)
  if (store.getSetting('audible_last', '') === day) return
  running = true
  try {
    let text: string | null
    try { text = await run() } catch { store.setSetting('audible_last', day); return }
    if (text === null) return
    store.setSetting('audible_last', day)
    const rows = JSON.parse(text)
    if (Array.isArray(rows)) importAudible(db, rows as AudibleRow[], nowIso)
  } catch { /* unreadable export: stored nothing, tried again tomorrow */ } finally { running = false }
}
