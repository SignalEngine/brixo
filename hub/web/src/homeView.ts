import { tileText, type EngJob } from './engineerView'
import { lessonName } from './learnView'
import { cinemaView, spaTile } from './cinemaView'
import { eveningLines } from './lifeView'
import { energyCard } from './energy'
import { focusBlock, funView } from './fun'
import { sleepHours } from './recoveryView'
import { nextUp, workDone } from './screen'
import { isoDay, mmss, remaining } from './time'
import { hooverText } from './hooverView'
import { heatersText } from './heaterView'
import type { HeaterRow, HooverState, LightsData, Side, SpotifyStatus, Today } from './types'
import { DEFAULT_WATER, litres, paceText } from './waterView'

// A water-conditional reminder stays quiet here too while he is on track, as it does at firing time.
const speaks = (t: Today, k: { belowWater?: boolean }) => !k.belowWater || !t.water || t.water.ml < t.water.byNow

export type LifeTile = 'food' | 'sleep' | 'water' | 'today' | 'reminders' | 'spa' | 'hoover' | 'heaters' | 'music' | 'mail' | 'russian' | 'read' | 'engineer' | 'history'
export type WorkTile = 'focus' | 'tasks' | 'hours' | 'sessions' | 'mail'
export type TileId = LifeTile | WorkTile
export const TILE_IDS: Record<Side, TileId[]> = {
  life: ['food', 'sleep', 'water', 'today', 'reminders', 'spa', 'hoover', 'heaters', 'music', 'mail', 'russian', 'read', 'engineer', 'history'],
  work: ['focus', 'tasks', 'hours', 'sessions', 'mail'],
}

// Which cards each tile's page holds, in order. Every card from the old one-long-screen lists is in exactly one page.
export const LIFE_PAGES: Record<LifeTile, string[]> = {
  food: ['rings', 'meals', 'kitchen', 'shopping', 'basket'],
  sleep: ['recovery'],
  water: ['water'],
  today: ['energy', 'evening', 'daily', 'important', 'tasks', 'fun', 'habits'],
  reminders: ['upcoming'],
  spa: ['spa', 'cinema'],
  hoover: ['hoover'],
  heaters: ['heaters'],
  music: ['music', 'lights'],
  mail: ['mail'],
  russian: ['russian'],
  read: ['books'],
  engineer: ['engineer'],
  history: ['history'],
}
export const WORK_PAGES: Record<WorkTile, string[]> = {
  focus: ['energy', 'important', 'clock'],
  tasks: ['tasks', 'upcoming'],
  hours: ['lanes', 'pc', 'laptop', 'spine', 'buildtime'],
  sessions: ['stack'],
  mail: ['mail'],
}

export interface Extras {
  now: number
  engineer?: { jobs: EngJob[]; done: number } | null // same: null = fetch failed, absent = not answered yet
  mail?: number | null // unread count; null = fetch failed, not connected or not configured; absent = not answered yet
  sessions?: number | null // running Claude sessions; null = fetch failed; absent = not answered yet
  mailIn?: number | null // everything that came in today on this side
  onBreak?: boolean
  hoover?: Pick<HooverState, 'status' | 'battery'> | null // the robot's state; null = fetch failed; absent = not answered yet
  heaters?: HeaterRow[] | null // the panel heaters; null = fetch failed; absent = not answered yet
  music?: SpotifyStatus | null // Spotify; null = fetch failed; absent = not answered yet
  lights?: LightsData | null // the Govee lamps; null = fetch failed; absent = not answered yet
  russian?: { due: number; newLeft: number; deck: number; status?: string | null } | null // the Russian queue; null = fetch failed; absent = not answered yet
  features?: string[] // the parts of Hub that are on; absent = all on
  pickTitle?: string // what the idle clock is set to, when Robin picked something
}
export interface Tile { id: TileId; label: string; big: string; small: string; quiet: boolean }

const LABEL: Record<TileId, string> = { food: 'Fuel', sleep: 'Sleep', water: 'Water', today: 'Today', reminders: 'Reminders', spa: 'Spa & Cinema', hoover: 'Hoover', heaters: 'Heaters', music: 'Music & lights', mail: 'Mail', russian: 'Russian', read: 'Read', engineer: 'Engineer', history: 'History', focus: 'Focus', tasks: 'Tasks', hours: 'Hours', sessions: 'Sessions' }

export const clip = (s: string, n = 28) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)
export const minutesText = (min: number): string => {
  const m = Math.max(0, Math.round(min))
  return m < 60 ? `${m}m` : m % 60 ? `${Math.floor(m / 60)}h ${m % 60}` : `${Math.floor(m / 60)}h`
}
// The server caps these lists, so a full list means there may be more.
const REMINDERS_CAP = 5
const MAIL_CAP = 10

const hoursText = (min: number): string => `${Math.round((min / 60) * 10) / 10}h`

const lifeOpenCount = (t: Today) => t.tasks.filter((x) => x.status === 'open').length + (t.dailies ?? []).filter((d) => !d.done).length
const lifeFirst = (t: Today): string | null => t.tasks.find((x) => x.status === 'open')?.title ?? (t.dailies ?? []).find((d) => !d.done)?.title ?? null

const noCount = (n: null | undefined) => n === null ? "can't check" : 'checking'

// "45m", then "5.6h" like the Sleep tile: "5h 35m" is cut off on a phone-width tile.
const readText = (min: number): string => min < 60 ? `${min}m` : `${(min / 60).toFixed(1)}h`

// Mail that needs him leads; with none, the day's mail does, so a full inbox never reads as 0.
function mailTile(id: TileId, label: string, x: Extras): Omit<Tile, 'quiet'> {
  if (x.mail == null) return { id, label, big: '–', small: noCount(x.mail) }
  const came = x.mailIn ?? 0
  if (!x.mail) return { id, label, big: String(came), small: 'in today' }
  return { id, label, big: x.mail >= MAIL_CAP ? `${MAIL_CAP}+` : String(x.mail), small: came ? `need you · ${came} in` : 'need you' }
}

function lifeTile(id: LifeTile, t: Today, x: Extras): Omit<Tile, 'quiet'> {
  const label = LABEL[id]
  switch (id) {
    case 'food': {
      if (!isOn('health', x.features)) return { id, label, big: '–', small: 'shopping list' } // no calories without the health feature
      const b = t.kcalTarget?.burn
      const over = t.kcalTarget?.target ? Math.round(t.kcalToday - t.kcalTarget.target) : 0
      if (b) return { id, label, big: String(Math.round(t.kcalToday)), small: `${over > 0 ? `${over.toLocaleString('en-GB')} over` : 'eaten'} · ${b.soFar.toLocaleString('en-GB')} burnt` }
      return { id, label, big: String(Math.round(t.kcalToday)), small: t.protein ? `${Math.round(t.protein.eaten)}g protein` : 'kcal today' }
    }
    case 'sleep': {
      const logged = t.logs.filter((l) => l.kind === 'metric' && /sleep/i.test(l.name)).at(-1)?.value
      const h = sleepHours(t.night, logged, t.napMin)
      return { id, label, big: h === null ? '–' : `${h.toFixed(1)}h`, small: h === null ? 'no sleep yet' : t.night && (t.napMin ?? 0) > 0 ? 'with your nap' : 'last night' }
    }
    case 'water': { const w = t.water ?? DEFAULT_WATER; return { id, label, big: `${litres(w.ml)} L`, small: `of ${litres(w.goal)} L` } }
    case 'today': { const n = lifeOpenCount(t); return { id, label, big: String(n), small: clip(lifeFirst(t) ?? 'All clear') } }
    case 'reminders': return { id, label, big: t.reminders.length >= REMINDERS_CAP ? `${REMINDERS_CAP}+` : String(t.reminders.length), small: clip(t.reminders[0]?.text ?? 'none coming') }
    case 'spa': { // one tile: the headcount, and open cinema slots when there are any
      const spa = spaTile(t.spa, x.now), c = cinemaView(t.cinema, x.now)
      if (!isOn('spa', x.features)) return { id, label, big: c.big, small: c.small }
      if (!isOn('cinema', x.features)) return { id, label, big: spa.big, small: spa.small }
      return { id, label, big: spa.big, small: c.fresh && c.days.length ? `Cinema ${c.small}` : spa.small }
    }
    case 'hoover': return { id, label, big: x.hoover ? `${x.hoover.battery}%` : '–', small: x.hoover ? hooverText(x.hoover) : noCount(x.hoover) }
    case 'heaters': return { id, label, big: x.heaters ? String(x.heaters.filter((h) => h.on).length) : '–', small: x.heaters ? heatersText(x.heaters) : noCount(x.heaters) }
    case 'music': { // one tile: Spotify in the big text; the small line is the lamps once their data is in
      const musicOn = isOn('music', x.features), lampsOn = isOn('lights', x.features)
      const m = x.music, n = x.lights?.configured ? x.lights.lamps.filter((k) => k.on).length : null
      const lamps = n === null || !lampsOn ? null : `${n} ${n === 1 ? 'lamp' : 'lamps'} on`
      if (!musicOn) return n === null || !lampsOn ? { id, label, big: '–', small: noCount(x.lights as null | undefined) } : { id, label, big: String(n), small: `${n === 1 ? 'lamp' : 'lamps'} on` }
      if (!m) return { id, label, big: '–', small: lamps ?? noCount(m) }
      if (!m.connected) return { id, label, big: '–', small: lamps ?? 'not connected' }
      return m.playing ? { id, label, big: 'Playing', small: lamps ?? clip(m.track?.title ?? 'Spotify', 18) } : { id, label, big: '–', small: lamps ?? 'paused' }
    }
    case 'mail': return mailTile(id, label, x)
    case 'russian': {
      const r = x.russian
      if (!r) return { id, label, big: '–', small: noCount(r) }
      if (r.status) return { id, label, big: '–', small: r.status }
      if (r.deck === 0) return { id, label, big: '–', small: 'not ready yet' }
      const n = r.due + r.newLeft
      return { id, label, big: String(n), small: n > 0 ? 'due today' : 'done for today' }
    }
    case 'history': return { id, label, big: 'Yesterday', small: [isOn('health', x.features) && 'food, sleep', isOn('reading', x.features) && 'books', 'work'].filter(Boolean).join(', ') } // a way in: says what is inside, not a summary
    case 'engineer': {
      const e = x.engineer
      if (!e) return { id, label, big: '–', small: noCount(e) }
      const t = tileText(e.jobs, e.done, x.now)
      return { id, label, big: t.big, small: clip(t.small) }
    }
    default: { // nothing yet today: last night's reading is the news, not a 0
      const today = t.reading?.todayMin ?? 0, before = t.reading?.yesterdayMin ?? 0
      return !today && before ? { id, label, big: readText(before), small: 'yesterday' } : { id, label, big: readText(today), small: 'today' }
    }
  }
}

function workTile(id: WorkTile, t: Today, x: Extras): Omit<Tile, 'quiet'> {
  const label = LABEL[id]
  switch (id) {
    case 'focus': {
      const r = focusBlock(t.running)
      if (r) {
        const title = t.blocksToday.find((b) => b.id === r.id)?.title ?? t.tasks.find((k) => k.id === r.taskId)?.title ?? 'Focus block'
        return { id, label, big: mmss(remaining(r.startedAt, r.plannedMin, x.now)), small: clip(title) }
      }
      if (x.onBreak) return { id, label, big: 'Break', small: 'back when ready' }
      if (workDone(t)) return { id, label, big: 'Done', small: 'for today' }
      const n = nextUp(t)
      return { id, label, big: 'Start', small: clip(x.pickTitle ?? (n.lane === 'own' ? 'own projects' : 'client')) }
    }
    case 'tasks': {
      const open = t.tasks.filter((k) => k.status === 'open')
      const own = open.filter((k) => k.lane === 'own').length
      return { id, label, big: String(open.length), small: `client ${open.length - own}, own ${own}` } // no lane counts as client, as nextUp does
    }
    case 'hours': {
      if (x.features && !x.features.includes('work') && x.features.includes('laptop')) return { id, label, big: 'Rules', small: 'what Brixo may press' }
      const done = t.lanes.client + t.lanes.own, target = t.targets.client + t.targets.own
      return { id, label, big: minutesText(done), small: done > target ? `${minutesText(done - target)} over ${hoursText(target)}` : `of ${hoursText(target)}` }
    }
    case 'sessions': return { id, label, big: x.sessions == null ? '–' : String(x.sessions), small: x.sessions == null ? noCount(x.sessions) : 'running' }
    case 'mail': return mailTile(id, label, x)
  }
}

// A tile with nothing to show says so quietly: smaller and muted, same size.
const QUIET = new Set(['0', '0m', '0 L', '–'])
// The feature each optional card belongs to; a card not listed is core. A tile shows when at least one card on its page shows.
export const CARD_FEATURE: Record<string, string> = { engineer: 'engineer',
  rings: 'health', meals: 'health', recovery: 'health', basket: 'takeaway', music: 'music', lights: 'lights', spa: 'spa', cinema: 'cinema',
  hoover: 'hoover', heaters: 'heaters', mail: 'mail', russian: 'language', books: 'reading',
  stack: 'work', lanes: 'work', spine: 'work', buildtime: 'work', pc: 'pclog', laptop: 'laptop',
}
const shown = (f: string | undefined, features?: string[]) => !f || !features || features.includes(f)
export const cardsFor = (ids: string[], features?: string[]) => ids.filter((c) => shown(CARD_FEATURE[c], features))
const PAGES: Record<string, string[]> = { ...LIFE_PAGES, ...WORK_PAGES }
export const tileShown = (id: TileId, features?: string[]) => cardsFor(PAGES[id], features).length > 0
const isOn = (f: string, features?: string[]) => shown(f, features)
/** The page title: it names what is in the page when a feature is off. */
/** A failed Today load: the Hub refused this device, or it could not be reached. */
export const loadFailure = (e: unknown): 'unpaired' | 'down' => { const s = (e as { status?: number } | null)?.status; return s === 401 || s === 403 ? 'unpaired' : 'down' }
export const LOAD_NOTICE = { unpaired: 'This device is not paired. To use Brixo here, open the app on your phone and scan the code from the setup page on your computer.', down: "Can't reach Life Hub — retrying" }

export const tileLabel = (id: TileId, features?: string[]): string => {
  if (id === 'music') return !isOn('music', features) ? 'Lights' : !isOn('lights', features) ? 'Music' : LABEL.music
  if (id === 'spa') return !isOn('spa', features) ? 'Cinema' : !isOn('cinema', features) ? 'Spa' : LABEL.spa
  if (id === 'food' && !isOn('health', features)) return 'Kitchen'
  if (id === 'russian') return lessonName()
  if (id === 'hours' && !isOn('work', features) && isOn('laptop', features)) return 'Computer'
  return LABEL[id]
}
export function tiles(t: Today, side: Side, x: Extras): Tile[] {
  const ids = TILE_IDS[side].filter((id) => tileShown(id, x.features))
  const raw = side === 'life' ? (ids as LifeTile[]).map((id) => lifeTile(id, t, x)) : (ids as WorkTile[]).map((id) => workTile(id, t, x))
  return raw.map((r) => ({ ...r, label: tileLabel(r.id, x.features), quiet: QUIET.has(r.big) }))
}

// The one line under the top row: the first thing that needs Robin, and the tile that holds it.
// onBreak is the app's break state (it is not in Today). Focus, break and the next task only exist on Work; the rest on Life.
export function nudge(t: Today, side: Side, onBreak = false, now = Date.now(), pickTitle?: string): { text: string; tile: TileId } {
  const work = side === 'work'
  const r = work ? focusBlock(t.running) : null
  if (r) return { text: `Focus: ${t.blocksToday.find((b) => b.id === r.id)?.title ?? t.tasks.find((k) => k.id === r.taskId)?.title ?? 'Focus block'}`, tile: 'focus' }
  if (work && onBreak) return { text: 'On a break', tile: 'focus' }
  const energy = energyCard(t.energy)
  if (energy) return { text: energy.label, tile: work ? 'focus' : 'today' }
  if (!work) {
    const ev = eveningLines(t.evening)
    if (ev.length) return { text: clip(ev[0].split(' (')[0], 60), tile: 'today' } // the bracket is detail: Today has it
    if (t.fun) { const f = funView(t.fun, !!t.running, now); if (f.kind === 'idle' && !f.disabled) return { text: 'Fun time ready', tile: 'today' } }
    const d = (t.dailies ?? []).find((k) => !k.done)
    if (d) return { text: `${d.title} still open today`, tile: 'today' }
  }
  const today = isoDay(new Date(now).toISOString())
  const due = t.reminders.find((k) => isoDay(k.dueAt) <= today && speaks(t, k)) // overdue ones stay listed until sent
  if (due) return { text: clip(due.text, 40), tile: work ? 'tasks' : 'reminders' } // Work has no Reminders tile: Upcoming is on Tasks
  if (work && !workDone(t)) { const n = pickTitle ?? nextUp(t).task?.title; if (n) return { text: `Next: ${n}`, tile: 'focus' } }
  return { text: 'Nothing urgent', tile: work ? 'focus' : 'today' }
}

// What opens when. A block that just ended shows its pop and break on the Focus page, wherever Robin is.
export const pageAfterBlockEnd = (open: TileId | null): TileId | null => (open === 'focus' ? null : 'focus') // null = already there

export type NextAction =
  | { kind: 'water'; ml: number }
  | { kind: 'daily'; id: number }
  | { kind: 'reminder'; id: number }
  | { kind: 'start' }
  | { kind: 'energy' }
  | null
export interface NextCard { tile: TileId; head: string | null; line: string; timer: boolean; quiet: boolean; progress: number | null; lane: 'client' | 'own' | null; action: NextAction; label: string; undoText: string }

export const nextCardId = (c: NextCard) => `${c.tile}|${c.head}|${c.action?.kind ?? ''}|${c.action && 'id' in c.action ? c.action.id : ''}`

// The Home card: the same first-thing-that-needs-Robin as nudge(), with the one key that does it. First match wins.
export function nextCard(t: Today, side: Side, onBreak: boolean, now: number, pickTitle?: string, pickLane?: 'client' | 'own'): NextCard {
  const work = side === 'work'
  const card = (tile: TileId, head: string | null, line: string, o: Partial<NextCard> = {}): NextCard =>
    ({ tile, head, line, timer: false, quiet: false, progress: null, lane: null, action: null, label: '', undoText: '', ...o })
  const r = work ? focusBlock(t.running) : null
  if (r) {
    const title = t.blocksToday.find((b) => b.id === r.id)?.title ?? t.tasks.find((k) => k.id === r.taskId)?.title ?? 'Focus block'
    return card('focus', title, mmss(remaining(r.startedAt, r.plannedMin, now)), { timer: true, lane: r.lane === 'client' || r.lane === 'own' ? r.lane : null })
  }
  if (work && onBreak) return card('focus', LABEL.focus, 'On a break')
  const energy = energyCard(t.energy)
  if (energy) return card(work ? 'focus' : 'today', null, energy.label, { action: { kind: 'energy' }, undoText: 'Energy saved' })
  if (!work) {
    const ev = eveningLines(t.evening)
    if (ev.length) return card('today', LABEL.today, clip(ev[0].split(' (')[0], 60))
    if (t.fun) { const f = funView(t.fun, !!t.running, now); if (f.kind === 'idle' && !f.disabled) return card('today', LABEL.today, 'Fun time ready') }
    const w = t.water ?? DEFAULT_WATER
    if (w.byNow - w.ml >= w.glass) return card('water', LABEL.water, paceText(w), { action: { kind: 'water', ml: w.glass }, label: '+Glass', undoText: 'Added a glass', progress: Math.min(1, w.ml / w.goal) })
    const d = (t.dailies ?? []).find((k) => !k.done)
    if (d) return card('today', LABEL.today, `${d.title} still open`, { action: { kind: 'daily', id: d.id }, label: 'Done', undoText: `${d.title} done` })
  }
  const today = isoDay(new Date(now).toISOString())
  const due = t.reminders.find((k) => isoDay(k.dueAt) <= today && speaks(t, k))
  if (due) {
    const ready = Date.parse(due.dueAt) <= now && !due.repeat && due.kind === 'ping' // drop ends a repeating series and cancels a task reminder, so only a one-off ping gets Done
    return card(work ? 'tasks' : 'reminders', 'Reminder', clip(due.text, 40), ready ? { action: { kind: 'reminder', id: due.id }, label: 'Done', undoText: 'Reminder done' } : {})
  }
  if (work && !workDone(t)) {
    const n = nextUp(t)
    const lane = pickLane ?? n.lane
    return card('focus', LABEL.focus, pickTitle ?? n.task?.title ?? (lane === 'own' ? 'Own project time' : 'Client time'), { action: t.running ? null : { kind: 'start' }, label: t.running ? '' : 'Start', lane }) // a fun block hides from focusBlock, but the server still refuses a second block
  }
  return card(work ? 'focus' : 'today', null, 'Nothing urgent', { quiet: true })
}
