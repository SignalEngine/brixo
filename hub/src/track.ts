import { featureOn } from './features.js'
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { humanText } from './buildTime.js'
import type { CalEvent } from './calendar.js'
import { addDays, localDay, londonMinuteOfDay } from './day.js'
import { londonToUtc } from './reminders.js'
import { pcDisplay } from './pc.js'
import { JOB_FOLDER } from './wakeName.js'

// Work time that finds itself: Robin's own prompts in Claude sessions (by project folder), calendar meetings with other people,
// and his answers to a 2-hourly check-in. Spans are raw evidence; lane and label are worked out at read time, so a later answer re-files past time.

const MIN = 60_000
const JOIN_MS = 30 * MIN
const TAIL_MS = 10 * MIN
const MAX_READ = 16 * 1024 * 1024
const iso = (ms: number) => new Date(ms).toISOString()

const getSet = (db: DatabaseSync, key: string, d = ''): string => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? d
const setSet = (db: DatabaseSync, key: string, value: string): void => void db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)

// --- Which folder a prompt belongs to ---
export const HOME_PREFIX = homedir() + '/'
// First path segment under /root/. Worktrees, builder panes, /tmp, bare /root and Lily-run sessions are not Robin's own work.
export function folderOf(cwd: unknown): string | null {
  if (typeof cwd !== 'string' || !cwd.startsWith(HOME_PREFIX)) return null
  if (cwd.includes('/.worktrees/') || cwd.includes('-wt-')) return null
  const segs = cwd.slice(HOME_PREFIX.length).split('/').filter(Boolean)
  if (!segs.length || segs.some((s) => /^wt(-|\d)/.test(s)) || JOB_FOLDER.test(segs[0])) return null
  return segs[0]
}

const NOT_HUMAN = ["Builder '", '<task-notification', '<system-reminder', '[Artifact comment', '<command-', '<local-command', 'Caveat:', 'This session is being continued']

// humanText (typed in the CLI, origin human, no hook nudges) plus this feature's own prefix list.
const promptMs = (line: unknown): number | null => {
  const text = humanText(line)
  if (text === null) return null
  const t = text.trim()
  if (NOT_HUMAN.some((p) => t.startsWith(p))) return null
  const ms = Date.parse((line as { timestamp?: string }).timestamp ?? '')
  return Number.isFinite(ms) ? ms : null
}

// A prompt joins the folder's span when it is within 30 min of the span's last prompt (end - 10 min); else it starts a new one.
// shortcut: a prompt that would bridge two spans extends one and leaves the other; the union at read time still counts each minute once.
function addPrompt(db: DatabaseSync, folder: string, ms: number, nowIso: string): void {
  const hit = db.prepare("SELECT id, start, end FROM tracked WHERE source = 'claude' AND key = ? AND end >= ? AND start <= ? ORDER BY start LIMIT 1").get(folder, iso(ms - JOIN_MS + TAIL_MS), iso(ms + JOIN_MS)) as { id: number; start: string; end: string } | undefined
  if (hit) db.prepare('UPDATE tracked SET start = ?, end = ? WHERE id = ?').run(iso(Math.min(Date.parse(hit.start), ms)), iso(Math.max(Date.parse(hit.end), ms + TAIL_MS)), hit.id)
  else db.prepare("INSERT INTO tracked (start, end, source, key, created_at) VALUES (?, ?, 'claude', ?, ?)").run(iso(ms), iso(ms + TAIL_MS), folder, nowIso)
}

// Reads only whole lines after the stored offset: a half-written last line is left for the next scan.
function readNew(path: string, from: number, max: number): { lines: string[]; next: number } {
  const size = statSync(path).size
  if (size <= from) return { lines: [], next: Math.min(from, size) }
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(Math.min(size - from, max)) // at most `max` bytes a scan; the rest comes next scan
    readSync(fd, buf, 0, buf.length, from)
    const nl = buf.lastIndexOf(10)
    if (nl < 0) return { lines: [], next: buf.length === max ? from + buf.length : from } // a single line longer than the cap is skipped, not retried forever
    return { lines: buf.subarray(0, nl).toString('utf8').split('\n'), next: from + nl + 1 }
  } finally { closeSync(fd) }
}

// Session names: Claude Code titles each session (an "ai-title" line, session id only) and the laptop terminal window reads "<app>: <folder or start of
// that title>". Stored as session id -> folder (from its prompts) and session id -> title, joined when read.
type Titles = { s: Record<string, string>; t: Record<string, string> }
const loadTitles = (db: DatabaseSync): Titles => {
  try { const v = JSON.parse(getSet(db, 'track_titles', '{}')); return { s: v.s ?? {}, t: v.t ?? {} } } catch { return { s: {}, t: {} } } // a broken value starts again
}
const KEEP_TITLES = 300
const lastN = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).slice(-KEEP_TITLES))

// The folder a terminal window title names: the folder itself, or the start of session titles that all belong to one folder. null when unsure.
export function titleFolder(label: string | null, titles: Titles, folders: Set<string>): string | null {
  const i = label?.indexOf(': ') ?? -1
  if (!label || i < 0) return null
  const tail = label.slice(i + 2).trim().toLowerCase()
  if (tail.length < 3) return null
  if (folders.has(tail)) return tail
  const hits = new Set(Object.entries(titles.t).filter(([, t]) => t.toLowerCase().startsWith(tail)).map(([sid]) => titles.s[sid]).filter(Boolean))
  return hits.size === 1 ? [...hits][0] : null
}

// root = the Claude projects folder. Incremental by byte offset; the first run only counts prompts from 00:00 London today.
// A read error is logged without content and never stops the rest.
export function scanTranscripts(db: DatabaseSync, root: string, nowIso: string, maxBytes = MAX_READ): void {
  const last = getSet(db, 'track_scan_last')
  if (!getSet(db, 'track_start')) setSet(db, 'track_start', londonToUtc(localDay(nowIso), '00:00')) // the first scan fixes the start; nothing older is ever counted
  const trackStart = Date.parse(getSet(db, 'track_start'))
  const skipBefore = last ? Date.parse(last) : trackStart // files untouched since then have nothing new (unless a capped read left bytes behind)
  const prompts: { folder: string; ms: number }[] = []
  const offsets: [string, number][] = []
  const titles = loadTitles(db)
  let dirs: string[] = []
  try { dirs = readdirSync(root) } catch { return }
  for (const dir of dirs) {
    let files: string[]
    try { files = readdirSync(join(root, dir)).filter((f) => f.endsWith('.jsonl')) } catch { continue }
    for (const f of files) {
      const path = join(root, dir, f)
      try {
        const st = statSync(path)
        const stored = (db.prepare('SELECT bytes FROM track_offsets WHERE file = ?').get(path) as { bytes: number } | undefined)?.bytes
        if (st.mtimeMs < skipBefore && (stored === undefined || st.size <= stored)) continue
        // Chunks of at most maxBytes, to the end in this one scan: memory stays capped, and a 300 MB transcript doesn't take 20 scans (3 h) to count.
        let from = stored ?? 0
        for (;;) {
          const { lines, next } = readNew(path, from, maxBytes)
          for (const line of lines) {
            const named = line.includes('"ai-title"')
            if (!named && !line.includes('"human"')) continue
            let o: Record<string, unknown>
            try { o = JSON.parse(line) } catch { continue }
            const sid = typeof o.sessionId === 'string' ? o.sessionId : null
            if (named) { if (o.type === 'ai-title' && sid && typeof o.aiTitle === 'string') { delete titles.t[sid]; titles.t[sid] = o.aiTitle } continue } // re-added so the newest stay
            const ms = promptMs(o), folder = folderOf(o.cwd)
            if (sid && folder && ms !== null) titles.s[sid] = folder
            if (ms === null || !folder || ms < trackStart) continue
            prompts.push({ folder, ms })
          }
          if (next === from) break
          from = next
        }
        offsets.push([path, from])
      } catch (e) { console.error('track scan failed', (e as NodeJS.ErrnoException).code ?? 'error') }
    }
  }
  prompts.sort((a, b) => a.ms - b.ms)
  for (const p of prompts) addPrompt(db, p.folder, p.ms, nowIso)
  setSet(db, 'track_titles', JSON.stringify({ s: lastN(titles.s), t: lastN(titles.t) }))
  for (const [file, bytes] of offsets) db.prepare('INSERT INTO track_offsets (file, bytes) VALUES (?, ?) ON CONFLICT(file) DO UPDATE SET bytes = excluded.bytes').run(file, bytes)
  setSet(db, 'track_scan_last', nowIso)
}

// --- Lane and label, worked out when read ---
export type Mapping = { lane: 'client' | 'own' | 'life' | 'skip'; label: string }
const DEFAULT_FOLDERS: Record<string, Mapping> = {}

export function folderMap(db: DatabaseSync): Record<string, Mapping> {
  let saved: Record<string, Mapping> = {}
  try { saved = JSON.parse(getSet(db, 'track_folders', '{}')) } catch { /* a broken value falls back to the defaults */ }
  return { ...DEFAULT_FOLDERS, ...saved }
}

// Rules for PC time by group key (src/pc.ts), same choices as the folders. Windows' own shell and the phone-link windows are not work.
const SKIP: Mapping = { lane: 'skip', label: '' }
const DEFAULT_PC: Record<string, Mapping> = { explorer: SKIP, linden: SKIP, phoneexperiencehost: SKIP, lockapp: SKIP }
const savedPc = (db: DatabaseSync): Record<string, Mapping> => {
  try { const v = JSON.parse(getSet(db, 'track_pc', '{}')); return v && typeof v === 'object' && !Array.isArray(v) ? v : {} } catch { return {} } // a broken value falls back to the defaults
}
export const pcMap = (db: DatabaseSync): Record<string, Mapping> => ({ ...DEFAULT_PC, ...savedPc(db) })

const CHECKIN: Record<string, Mapping> = {
  northwind: { lane: 'client', label: 'Main client' }, client: { lane: 'client', label: 'Other client' }, own: { lane: 'own', label: 'Own project' },
  meeting: { lane: 'client', label: 'Meeting' }, life: { lane: 'life', label: 'Break' },
}

type Span = { id: number; start: string; end: string; source: string; key: string; label: string | null }

// Minute indexes (since the epoch) a span covers: minute m is covered when m*60000 is in [start, end).
function* minutesOf(start: number, end: number, from: number, to: number): Generator<number> {
  for (let m = Math.ceil(Math.max(start, from) / MIN); m * MIN < Math.min(end, to); m++) yield m
}

const blockSpans = (db: DatabaseSync): [number, number][] =>
  (db.prepare("SELECT started_at, ended_at FROM blocks WHERE (completed = 1 OR lane = 'fun') AND ended_at IS NOT NULL").all() as { started_at: string; ended_at: string }[]).map((r) => [Date.parse(r.started_at), Date.parse(r.ended_at)])

const FOLLOW = new Set(['terminal', 'claude-web'])
const RUN_GAP_MS = 2 * MIN

// The terminal and Claude in the browser are whatever the Claude session is about. Chunks less than 2 min apart are one run, and the whole run
// takes the project of the mapped Claude span it overlaps, else of the one that ended last, at most 30 min before the run began. So reading a plan
// for half an hour after a prompt stays with that project. A run with neither is left to the PC rule for its own key.
function followClaude(pc: Span[], claude: { start: number; end: number; m: Mapping }[]): Map<number, Mapping> {
  const out = new Map<number, Mapping>()
  const runs: { start: number; end: number; ids: number[] }[] = []
  for (const s of pc.filter((x) => FOLLOW.has(x.key)).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))) {
    const a = Date.parse(s.start), b = Date.parse(s.end), run = runs.at(-1)
    if (run && a - run.end < RUN_GAP_MS) { run.end = Math.max(run.end, b); run.ids.push(s.id) } else runs.push({ start: a, end: b, ids: [s.id] })
  }
  const latest = (list: typeof claude) => list.reduce<(typeof claude)[number] | undefined>((best, c) => (!best || c.end > best.end ? c : best), undefined)
  const byId = new Map(pc.map((s) => [s.id, s]))
  for (const r of runs) {
    const hit = latest(claude.filter((c) => c.start < r.end && c.end > r.start)) ?? latest(claude.filter((c) => c.end <= r.start && r.start - c.end <= JOIN_MS))
    // Each chunk (a new window title = a new session) follows the session prompted most recently before it; the run's pick is the fallback.
    for (const id of r.ids) {
      const s = byId.get(id)!, a = Date.parse(s.start), b = Date.parse(s.end)
      const own = latest(claude.filter((c) => c.start < b && c.end > a - JOIN_MS))
      const m = own?.m ?? hit?.m
      if (m) out.set(id, m)
    }
  }
  return out
}

// Tracked work on one London day, each minute counted once: a meeting wins, then a completed block, then Claude / check-in time (shared evenly when several overlap),
// then PC time, which only fills minutes none of those cover. `unknown` = those PC minutes per group that has no rule yet.
function tally(db: DatabaseSync, day: string, nowMs: number): { out: { client: number; own: number; life: number; byLabel: Record<string, number> }; unknown: Map<string, number>; pcMinutes: number[] } {
  const from = Date.parse(londonToUtc(day, '00:00')), dayEnd = Date.parse(londonToUtc(addDays(day, 1), '00:00')), to = Math.min(dayEnd, nowMs) // minutes still to come are not counted
  // 30 min further back: a Claude span that ended late yesterday can still name an early run. minutesOf keeps the count inside the day.
  const spans = db.prepare('SELECT id, start, end, source, key, label FROM tracked WHERE start < ? AND end > ?').all(iso(to), iso(from - JOIN_MS)) as Span[]
  const map = folderMap(db)
  const meet = new Map<number, Set<number>>(), other = new Map<number, Set<number>>(), pc = new Map<number, Set<number>>()
  const who = new Map<number, Mapping>() // span id -> lane + label
  const taken = new Set<number>() // minutes a block, a meeting or any Claude / check-in span is on, with a rule or not: PC time adds nothing there
  const claude: { start: number; end: number; m: Mapping }[] = []
  for (const s of spans) {
    if (s.source === 'pc') continue
    for (const m of minutesOf(Date.parse(s.start), Date.parse(s.end), from, to)) taken.add(m)
    let target = other
    if (s.source === 'meeting') { who.set(s.id, { lane: 'client', label: s.label ?? 'Meeting' }); target = meet }
    else {
      const m = s.source === 'claude' ? map[s.key] : CHECKIN[s.key]
      if (!m || m.lane === 'skip') continue
      who.set(s.id, m)
      if (s.source === 'claude') claude.push({ start: Date.parse(s.start), end: Date.parse(s.end), m })
    }
    for (const m of minutesOf(Date.parse(s.start), Date.parse(s.end), from, to)) (target.get(m) ?? target.set(m, new Set()).get(m)!).add(s.id)
  }
  const blocked = new Set<number>()
  for (const [a, b] of blockSpans(db)) for (const m of minutesOf(a, b, from, to)) { blocked.add(m); taken.add(m) }
  const pcSpans = spans.filter((s) => s.source === 'pc'), rules = pcMap(db), followed = followClaude(pcSpans, claude)
  const loose = new Map<string, Set<number>>() // group key -> uncovered minutes with no rule
  // A terminal window that names a mapped folder decides its minutes outright, even where Claude spans of several projects overlap.
  const titles = loadTitles(db), folders = new Set([...Object.keys(map), ...Object.values(titles.s)])
  const front = new Map<number, number>() // minute -> pc span id
  for (const s of pcSpans) {
    const f = FOLLOW.has(s.key) ? titleFolder(s.label, titles, folders) : null, named = f && map[f]?.lane !== 'skip' ? map[f] : undefined
    const m = named ?? followed.get(s.id) ?? (Object.hasOwn(rules, s.key) ? rules[s.key] : undefined)
    if (m?.lane === 'skip') continue
    if (m) who.set(s.id, m)
    if (named) for (const min of minutesOf(Date.parse(s.start), Date.parse(s.end), from, to)) front.set(min, s.id)
    for (const min of minutesOf(Date.parse(s.start), Date.parse(s.end), from, to)) {
      if (taken.has(min)) continue
      if (m) (pc.get(min) ?? pc.set(min, new Set()).get(min)!).add(s.id)
      else (loose.get(s.key) ?? loose.set(s.key, new Set()).get(s.key)!).add(min)
    }
  }
  const out = { client: 0, own: 0, life: 0, byLabel: {} as Record<string, number> }
  const give = (ids: Set<number>) => {
    for (const id of ids) {
      const w = who.get(id)!
      if (w.lane === 'skip') continue
      out[w.lane] += 1 / ids.size
      out.byLabel[w.label] = (out.byLabel[w.label] ?? 0) + 1 / ids.size
    }
  }
  for (const [m, ids] of meet) if (!blocked.has(m)) give(ids) // a completed block wins over a meeting too
  for (const [m, ids] of other) if (!meet.has(m) && !blocked.has(m)) give(front.has(m) ? new Set([front.get(m)!]) : ids)
  for (const ids of pc.values()) give(ids)
  out.client = Math.round(out.client); out.own = Math.round(out.own); out.life = Math.round(out.life)
  for (const k of Object.keys(out.byLabel)) out.byLabel[k] = Math.round(out.byLabel[k])
  return { out, unknown: new Map([...loose].map(([k, set]) => [k, set.size])), pcMinutes: [...pc.keys()] }
}

export const trackedMinutes = (db: DatabaseSync, day: string, nowMs = Date.now()) => tally(db, day, nowMs).out

// --- Meetings ---
const CALL_APPS = ['ms-teams', 'teams', 'zoom'] // PC group keys (pcKey) of call apps
// Events with another person in them, for the part before now. Moved events update; events gone from today's read (or cancelled) lose their span.
// `events` must cover London today up to now.
export function meetingSpans(db: DatabaseSync, events: CalEvent[], nowIso: string): void {
  const now = Date.parse(nowIso), day = localDay(nowIso)
  const keep = new Set<string>()
  const onCall = db.prepare(`SELECT 1 FROM tracked WHERE source = 'pc' AND key IN (${CALL_APPS.map(() => '?').join(', ')}) AND start < ? AND end > ? LIMIT 1`)
  for (const e of events) {
    if (e.allDay || e.cancelled) continue
    const start = Date.parse(e.start), end = Math.min(Date.parse(e.end), now)
    if (!Number.isFinite(start) || !(end > start)) continue
    if (!(e.attendees && e.attendees > 0) && !onCall.get(...CALL_APPS, iso(end), iso(start))) continue // no guests (he or Lily added it): a meeting only if a call app was open in it
    keep.add(e.id)
    const row = db.prepare("SELECT id FROM tracked WHERE source = 'meeting' AND key = ?").get(e.id) as { id: number } | undefined
    if (row) db.prepare('UPDATE tracked SET start = ?, end = ?, label = ? WHERE id = ?').run(iso(start), iso(end), e.title, row.id)
    else db.prepare("INSERT INTO tracked (start, end, source, key, created_at, label) VALUES (?, ?, 'meeting', ?, ?, ?)").run(iso(start), iso(end), e.id, nowIso, e.title)
  }
  for (const r of db.prepare("SELECT id, key, start FROM tracked WHERE source = 'meeting'").all() as { id: number; key: string; start: string }[]) {
    if (localDay(r.start) === day && !keep.has(r.key)) db.prepare('DELETE FROM tracked WHERE id = ?').run(r.id)
  }
}

// --- Check-in ---
const fmt = (min: number) => (min >= 60 ? `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ''}` : `${min} min`)
const hhmm = (ms: number) => `${String(Math.floor(londonMinuteOfDay(iso(ms)) / 60)).padStart(2, '0')}:${String(londonMinuteOfDay(iso(ms)) % 60).padStart(2, '0')}`
const GRACE_MS = 30 * MIN // a window is asked about only just after it ends, never hours late

// Stretches of [a, b) with no block, tracked span or meeting on them, as [start, end] ms (whole minutes).
// PC time covers a minute only when it is counted: time with no rule, or set to "Don't count", is still asked about.
function uncovered(db: DatabaseSync, a: number, b: number, nowMs: number): [number, number][] {
  const cov = new Set<number>()
  for (const r of db.prepare('SELECT started_at, ended_at FROM blocks WHERE started_at < ? AND (ended_at IS NULL OR ended_at > ?)').all(iso(b), iso(a)) as { started_at: string; ended_at: string | null }[])
    for (const m of minutesOf(Date.parse(r.started_at), r.ended_at ? Date.parse(r.ended_at) : nowMs, a, b)) cov.add(m)
  for (const r of db.prepare("SELECT start, end FROM tracked WHERE source != 'pc' AND start < ? AND end > ?").all(iso(b), iso(a)) as { start: string; end: string }[])
    for (const m of minutesOf(Date.parse(r.start), Date.parse(r.end), a, b)) cov.add(m)
  for (const m of tally(db, localDay(iso(a)), nowMs).pcMinutes) if (m * MIN >= a && m * MIN < b) cov.add(m) // check-in windows sit inside one London day
  const out: [number, number][] = []
  let run: number | null = null
  for (let m = Math.ceil(a / MIN); m * MIN < b; m++) {
    if (!cov.has(m) && run === null) run = m
    if (cov.has(m) && run !== null) { out.push([run * MIN, m * MIN]); run = null }
  }
  if (run !== null) out.push([run * MIN, Math.ceil(b / MIN) * MIN])
  return out
}

const total = (st: [number, number][]) => st.reduce((n, [a, b]) => n + (b - a) / MIN, 0)

type Keys = { text: string; data: string }[]

// The question for the 2-hour window that has just ended (11:00, 13:00, 15:00, 17:00 London, Mon-Fri), or null.
// Claims the window when it returns one, so it is asked once. Needs a transcript scan after the window ended.
export function checkinDue(db: DatabaseSync, nowIso: string): { text: string; keys: Keys; window: string } | null {
  const now = Date.parse(nowIso), day = localDay(nowIso)
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay()
  if (dow === 0 || dow === 6) return null
  if (getSet(db, 'pc_last_sync')) return null // PC tracking sees his desk time; a gap is time away, and he can't recall it anyway (2026-11-11)
  for (const endH of [11, 13, 15, 17]) {
    const we = Date.parse(londonToUtc(day, `${String(endH).padStart(2, '0')}:00`)), ws = we - 120 * MIN
    if (now < we || now >= we + GRACE_MS) continue
    const id = `${day}T${hhmm(ws).replace(':', '')}`
    if (getSet(db, 'track_checkin_last') === id) return null
    const scan = getSet(db, 'track_scan_last')
    if (!scan || Date.parse(scan) < we) return null
    const gap = total(uncovered(db, ws, we, now))
    if (gap < 30) return null
    setSet(db, 'track_checkin_last', id)
    const w = `${day.slice(2).replaceAll('-', '')}:${hhmm(ws).replace(':', '')}` // YYMMDD:HHMM, so a tap next day still files the right window
    return {
      text: `⏱ ${hhmm(ws)}–${hhmm(we)}: about ${fmt(gap)} I can't see. What were you on?`,
      keys: [['Main client', 'northwind'], ['Other client', 'client'], ['Own project', 'own'], ['Meeting', 'meeting'], ['Break/life', 'life']].map(([text, c]) => ({ text, data: `tk:${c}:${w}` })),
      window: id,
    }
  }
  return null
}

// A tap on a check-in key (the key names its own date): one `checkin` span per stretch still unseen in that window, never past now.
// A second tap on the same window replaces the first answer.
export function checkinAnswer(db: DatabaseSync, choice: string, ymd: string, startHHMM: string, nowIso: string): string {
  const m = CHECKIN[choice]
  const day = `20${ymd.slice(0, 2)}-${ymd.slice(2, 4)}-${ymd.slice(4)}`
  if (!m || !/^\d{6}$/.test(ymd) || Number.isNaN(Date.parse(`${day}T00:00:00Z`))) return 'That answer is not one I know.'
  const ws = Date.parse(londonToUtc(day, `${startHHMM.slice(0, 2)}:${startHHMM.slice(2)}`)), we = ws + 120 * MIN, now = Date.parse(nowIso)
  if (ws >= now) return 'That window has not happened yet.'
  const old = db.prepare("DELETE FROM tracked WHERE source = 'checkin' AND start >= ? AND end <= ?").run(iso(ws), iso(we)).changes
  const st = uncovered(db, ws, Math.min(we, Math.floor(now / MIN) * MIN), now).filter(([a, b]) => b > a)
  if (!st.length) return 'Nothing to add: that window is already covered.'
  for (const [a, b] of st) db.prepare("INSERT INTO tracked (start, end, source, key, created_at) VALUES (?, ?, 'checkin', ?, ?)").run(iso(a), iso(b), choice, nowIso)
  return `${old ? 'Changed' : 'Got it'}: ${fmt(total(st))} as ${m.label}.`
}

// --- New-folder question ---
const FOLDER_CHOICE: Record<string, Mapping> = {
  northwind: { lane: 'client', label: 'Main client' }, client: { lane: 'client', label: 'Other client' }, own: { lane: 'own', label: 'Own project' }, skip: { lane: 'skip', label: '' },
}
const readAsked = (db: DatabaseSync): string[] => { try { const v = JSON.parse(getSet(db, 'track_asked', '[]')); return Array.isArray(v) ? v : [] } catch { return [] } }

// An unmapped folder with 20+ min today, asked once ever. Records the folder as asked when it returns one.
export function folderQuestion(db: DatabaseSync, nowIso: string): { text: string; keys: Keys; folder: string } | null {
  const day = localDay(nowIso), from = Date.parse(londonToUtc(day, '00:00')), to = Date.parse(londonToUtc(addDays(day, 1), '00:00'))
  const dow = new Date(`${day}T00:00:00Z`).getUTCDay(), md = londonMinuteOfDay(nowIso)
  if (dow === 0 || dow === 6 || md < 540 || md >= 1080) return null // asked in working hours only, nothing is claimed otherwise
  const map = folderMap(db), asked = readAsked(db)
  const mins = new Map<string, number>()
  for (const s of db.prepare("SELECT start, end, key FROM tracked WHERE source = 'claude' AND start < ? AND end > ?").all(iso(to), iso(from)) as { start: string; end: string; key: string }[]) {
    if (map[s.key] || asked.includes(s.key)) continue
    mins.set(s.key, (mins.get(s.key) ?? 0) + (Math.min(Date.parse(s.end), to) - Math.max(Date.parse(s.start), from)) / MIN)
  }
  const hit = [...mins].find(([, n]) => n >= 20)
  if (!hit) return null
  const [folder, n] = hit
  const idx = asked.length
  setSet(db, 'track_asked', JSON.stringify([...asked, folder]))
  return {
    text: `I see time in ${folder} today (about ${fmt(Math.round(n))}). What is it?`,
    keys: [['Main client', 'northwind'], ['Other client', 'client'], ['Own project', 'own'], ["Don't count", 'skip']].map(([text, c]) => ({ text, data: `tf:${c}:${idx}` })),
    folder,
  }
}

export function folderAnswer(db: DatabaseSync, choice: string, index: number): string {
  const folder = readAsked(db)[index], m = FOLDER_CHOICE[choice]
  if (!folder || !m) return 'That button is out of date.'
  let saved: Record<string, Mapping> = {}
  try { saved = JSON.parse(getSet(db, 'track_folders', '{}')) } catch { /* start again from empty */ }
  setSet(db, 'track_folders', JSON.stringify({ ...saved, [folder]: m }))
  return m.lane === 'skip' ? `Got it: ${folder} will not be counted.` : `Got it: ${folder} counts as ${m.label}.`
}

// --- Unknown PC time ---
const readPcAsked = (db: DatabaseSync): string[] => { try { const v = JSON.parse(getSet(db, 'track_pc_asked', '[]')); return Array.isArray(v) ? v : [] } catch { return [] } }
const PC_ASK_MIN = 20

// A PC group with no rule and 20+ min today that nothing else covers, asked once ever. Records the group as asked when it returns one.
export function pcQuestion(db: DatabaseSync, nowIso: string): { text: string; keys: Keys; key: string } | null {
  const day = localDay(nowIso), dow = new Date(`${day}T00:00:00Z`).getUTCDay(), md = londonMinuteOfDay(nowIso)
  if (dow === 0 || dow === 6 || md < 540 || md >= 1080) return null // asked in working hours only, nothing is claimed otherwise
  const asked = readPcAsked(db)
  const hit = [...tally(db, day, Date.parse(nowIso)).unknown].find(([k, n]) => n >= PC_ASK_MIN && !asked.includes(k))
  if (!hit) return null
  const [key, n] = hit
  const idx = asked.length
  setSet(db, 'track_pc_asked', JSON.stringify([...asked, key]))
  return {
    text: `I see time on your PC in ${pcDisplay(key)} today (about ${fmt(n)}). What is it?`,
    keys: [['Main client', 'northwind'], ['Other client', 'client'], ['Own project', 'own'], ["Don't count", 'skip']].map(([text, c]) => ({ text, data: `tp:${c}:${idx}` })),
    key,
  }
}

// Saves (or with `clear` deletes) the rule for one group. false = not a choice or not a key; nothing written.
export function pcSave(db: DatabaseSync, key: unknown, choice: unknown): boolean {
  if (typeof key !== 'string' || !key || typeof choice !== 'string' || !(choice === 'clear' || Object.hasOwn(FOLDER_CHOICE, choice))) return false
  const { [key]: _old, ...rest } = savedPc(db)
  setSet(db, 'track_pc', JSON.stringify(choice === 'clear' ? rest : { ...rest, [key]: FOLDER_CHOICE[choice] }))
  return true
}

export function pcAnswer(db: DatabaseSync, choice: string, index: number): string {
  const key = readPcAsked(db)[index], m = Object.hasOwn(FOLDER_CHOICE, choice) ? FOLDER_CHOICE[choice] : undefined
  if (!key || !m || !pcSave(db, key, choice)) return 'That button is out of date.'
  return m.lane === 'skip' ? `Got it: ${pcDisplay(key)} will not be counted.` : `Got it: ${pcDisplay(key)} counts as ${m.label}.`
}

const STALE_MS = 120 * MIN

// What the app's PC card shows: when the Surface last sent, whether that is too long ago (2 h, Mon-Fri 09:00-18:00 London), and the groups still to sort.
export function pcState(db: DatabaseSync, nowIso: string): { lastSync: string | null; error: 'afk' | null; stale: boolean; unknown: { key: string; display: string; minutes: number }[] } {
  const day = localDay(nowIso), dow = new Date(`${day}T00:00:00Z`).getUTCDay(), md = londonMinuteOfDay(nowIso)
  const lastSync = getSet(db, 'pc_last_sync') || null
  const working = dow !== 0 && dow !== 6 && md >= 540 && md < 1080
  return {
    lastSync,
    error: getSet(db, 'pc_error') === 'afk' ? 'afk' : null,
    stale: !!lastSync && working && Date.parse(nowIso) - Date.parse(lastSync) >= STALE_MS,
    unknown: [...tally(db, day, Date.parse(nowIso)).unknown].filter(([, n]) => n >= PC_ASK_MIN).map(([key, minutes]) => ({ key, display: pcDisplay(key), minutes })).sort((a, b) => (a.key < b.key ? -1 : 1)),
  }
}

// Called from the server tick. Scans every 10 min, then sends whatever question is due.
export async function trackTick(db: DatabaseSync, nowIso: string, root: string, send: (text: string, keys: Keys) => Promise<unknown>): Promise<void> {
  const last = getSet(db, 'track_scan_last')
  if (!last || Date.parse(nowIso) - Date.parse(last) >= 10 * MIN) scanTranscripts(db, root, nowIso)
  const c = checkinDue(db, nowIso)
  if (c) await send(c.text, c.keys)
  for (let q = folderQuestion(db, nowIso); q; q = folderQuestion(db, nowIso)) await send(q.text, q.keys)
  if (featureOn('laptop')) for (let q = pcQuestion(db, nowIso); q; q = pcQuestion(db, nowIso)) await send(q.text, q.keys) // the laptop's window groups
}
