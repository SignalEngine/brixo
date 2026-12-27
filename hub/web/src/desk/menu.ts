import { ICON } from '../tileIcons'
import type { Look, Mood } from './faceState'

// The game menu on the desk robot: the one way into every game by hand. The phone runs it (desk-app GameMenu.kt): it sees his two fists
// and his pointing finger, takes his taps and starts the game he picks. This page only draws the latest 'desk-game' event with game
// 'menu'. Each event is a whole picture. Tiles are numbered through the list the phone sends with each picture ("tiles"), row by row: 2 across upright; sideways 2 across for 4 tiles, 3 for 5 or 6, 4 for 7 or 8 (desk-app GameMenu.colsWide has the same rule).
// The app tiles Hub shows as a card (hub/src/deskCards.ts MENU_APPS; a test checks they match). Russian is the drill; games and back swap the grids on the phone.
import { lessonName } from '../learnView'
export const MENU_APPS = ['health', 'sleep', 'water', 'tasks', 'shopping', 'cook', 'weather', 'reminders', 'mail', 'work', 'heaters', 'hoover', 'reading', 'music', 'history', 'spa'] as const
export type MenuApp = typeof MENU_APPS[number]
export const isMenuApp = (v: unknown): v is MenuApp => (MENU_APPS as readonly unknown[]).includes(v)
export type MenuGame = 'rps' | 'ttt' | 'focus' | 'copy' | 'edge' | 'dots' | 'countdown' | 'russian' | 'engineer' | 'games' | 'back' | 'mood' | 'cheeky' | 'grumpy' | 'rude' | 'normal' | 'lifehub' | MenuApp
export const MENU_VISIBLE = 8 // at most this many tiles show at once (desk-app GameMenu.VISIBLE)
// hint: his fists were held too high for 1 s ("Lower your fists"). Not a menu picture: one line where the start dots go, 1.5 s.
export type MenuState = 'open' | 'picked' | 'cancelled' | 'hint'
// cur: the tile his finger is on (-1 none); fill: ms its ring takes to fill; pick: the tile picked (-1 none); tall: the phone's camera
// picture is upright: the grid is 2 tiles across (3 sideways). sticky: a ?game=menu preview.
// top: the first row in view; strip: the scroll strip the finger is on (cur is -1 then, fill its ring).
export type MenuView = { game: 'menu'; state: MenuState; cur: number; fill: number; pick: number; tall: boolean; tiles: readonly MenuGame[]; top: number; strip: 'up' | 'down' | null; why: string | null; at: number; sticky?: boolean; by?: string }
// Every tile the page can draw. ttt and copy are only for an app from before 2026-11-24.
// name: on the tile (at most 10 characters); full: the picked line and a screen reader's words; icon: the drawn symbol (desk-s-<icon>).
// icon: a drawn desk symbol; path: a line icon, the Hub app's own tile icon (tileIcons.ts) where it has one, drawn here the same way where it has none.
export const MENU_TILES: readonly { game: MenuGame; name: string; full: string; icon?: string; path?: string }[] = [
  { game: 'games', name: 'Games', full: 'Games', path: 'M6 9h12a4 4 0 0 1 3.6 5.7l-1 2.1a2.5 2.5 0 0 1-4 .7L14.5 15h-5l-2.1 2.5a2.5 2.5 0 0 1-4-.7l-1-2.1A4 4 0 0 1 6 9zM8 11v3M6.5 12.5h3M15.5 12h.01M17.5 13.5h.01' }, // a game pad: a line icon like the app tiles (design-gate: the solid fist was the odd one)
  { game: 'mood', name: 'Mood', full: 'Mood', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 10h.01M16 10h.01M14 7l2-.5M8 15c1.2-1.6 2.4-2.4 4-2.4' }, // raised brow face
  { game: 'cheeky', name: 'Cheeky', full: 'Cheeky', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM7 10h2M15 10h.01M8 15c1.2 1.8 2.6 2.5 4 2.5' }, // wink face
  { game: 'grumpy', name: 'Grumpy', full: 'Grumpy', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM7 10l2 1M15 11l2-1M8 17c2.5-2 5.5-2 8 0' }, // low brows and frown
  { game: 'rude', name: 'Rude', full: 'Rude', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 10h.01M16 10h.01M8 15h8v2a4 4 0 0 1-8 0zM12 17v3' }, // tongue out
  { game: 'normal', name: 'Normal', full: 'Normal', path: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM8 10h.01M16 10h.01M8 15c2.5 2.5 5.5 2.5 8 0' }, // plain smile
  { game: 'weather', name: 'Weather', full: 'Weather', path: 'M8 5V3M3.8 6.8 2.4 5.4M3 11H1.5M12.2 6.8l1.4-1.4M5.3 12.6a3.6 3.6 0 0 1 5.5-4.4M9 20a4 4 0 0 1 0-8 5 5 0 0 1 9.6 1.3A3.4 3.4 0 0 1 18 20z' }, // a sun behind a cloud
  { game: 'cook', name: 'Cook', full: 'Cook', path: ICON.food },
  { game: 'engineer', name: 'Engineer', full: 'Engineer', path: ICON.engineer }, // not an app card: the phone opens a talk
  { game: 'spa', name: 'Spa', full: 'Spa', path: ICON.spa },
  { game: 'health', name: 'Health', full: 'Health', path: 'M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10zM7.5 12h2.5l1.5-2.5 2 4 1.5-1.5h1.5' }, // a heart with a pulse line (the moon read as sleep only)
  { game: 'hoover', name: 'Hoover', full: 'Hoover', path: 'M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM6.5 9.5a7 7 0 0 1 11 0M12 15.5h.01' }, // a robot hoover from above: body, front bumper, sensor dot (plain rings read as a target)
  { game: 'tasks', name: 'Tasks', full: 'Tasks', path: 'M4 4h16v16H4zM8 12l3 3 5-6' }, // a ticked box (a bare tick read as done, not a list)
  { game: 'shopping', name: 'Shopping', full: 'Shopping', path: 'M5 8h14l-1 13H6zM9 11V6.5a3 3 0 0 1 6 0V11' }, // a bag
  { game: 'water', name: 'Water', full: 'Water', path: ICON.water },
  { game: 'music', name: 'Music', full: 'Music', path: ICON.music },
  { game: 'heaters', name: 'Heaters', full: 'Heaters', path: ICON.heaters },
  { game: 'reminders', name: 'Reminders', full: 'Reminders', path: ICON.reminders },
  { game: 'sleep', name: 'Sleep', full: 'Sleep', path: ICON.sleep },
  { game: 'reading', name: 'Reading', full: 'Reading', path: ICON.read },
  { game: 'mail', name: 'Mail', full: 'Mail', path: ICON.mail },
  { game: 'work', name: 'Work', full: 'Work', path: ICON.focus },
  { game: 'history', name: 'History', full: 'History', path: ICON.history },
  { game: 'lifehub', name: 'Life Hub', full: 'Life Hub', path: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z' },
  { game: 'back', name: 'Back', full: 'Back', path: 'M20 12H5M11 6l-6 6 6 6' }, // a left arrow
  { game: 'rps', name: 'Rock paper', full: 'Rock paper scissors', icon: 'rock' },
  { game: 'ttt', name: 'Noughts', full: 'Noughts and crosses', icon: 'grid' },
  { game: 'focus', name: 'Connect 4', full: 'Connect 4', icon: 'discs' },
  { game: 'copy', name: 'Copy Me', full: 'Copy Me', icon: 'copy' },
  { game: 'edge', name: 'Edge Spot', full: 'Edge Spot', icon: 'edge' },
  { game: 'dots', name: 'Join Dots', full: 'Join the Dots', icon: 'dots' },
  { game: 'countdown', name: 'Countdown', full: 'Countdown', icon: 'countdown' },
  { game: 'russian', name: 'Russian', full: 'Russian practice', icon: 'russian' }, // not a camera game: the voice drill
]
// The menu now (desk-app GameMenu.TILES): what a preview and the demo show.
export const MENU_NOW: readonly MenuGame[] = ['mood', 'games', 'cook', 'engineer', 'russian', 'weather', 'water', 'heaters', 'hoover', 'reminders', 'shopping', 'lifehub']
// The games grid behind the Games tile (desk-app GameMenu.GAMES).
export const MENU_GAMES_NOW: readonly MenuGame[] = ['rps', 'focus', 'edge', 'dots', 'countdown', 'back']
// The mood grid behind the Mood tile (desk-app GameMenu.MOODS).
export const MENU_MOODS_NOW: readonly MenuGame[] = ['cheeky', 'grumpy', 'rude', 'normal', 'back']
// The one grid of the build before the app tiles: an app of that build still sends it.
export const MENU_SIX: readonly MenuGame[] = ['rps', 'focus', 'edge', 'dots', 'countdown', 'russian']
// The app between the two 2026-11-24 builds: four tiles.
export const MENU_FOUR: readonly MenuGame[] = ['rps', 'focus', 'edge', 'dots']
// A full grid, for the fit check only: eight tiles (two repeat until Daily Crowns and Mystery Word exist).
export const MENU_EIGHT: readonly MenuGame[] = [...MENU_SIX, 'rps', 'focus']
// An app from before 2026-11-24 sends no list: it has these six, and its tile numbers count through them.
export const MENU_OLD: readonly MenuGame[] = ['rps', 'ttt', 'focus', 'copy', 'edge', 'dots']
// The language tile is named after the language being learnt.
const tileOf = (g: MenuGame) => {
  const t = MENU_TILES.find((x) => x.game === g)!
  const n = lessonName()
  if (g !== 'russian' || n === 'Russian') return t
  return n === 'Learn languages' ? { ...t, name: 'Languages', full: n } : { ...t, name: n, full: `${n} practice` }
}
// An app from before a game cannot start it: no tile for it (Edge Spot needs edgeOver, Join the Dots needs dotsOver, Countdown needs countdownOver).
export const menuTiles = (tiles: readonly MenuGame[] = MENU_OLD): typeof MENU_TILES => { const d = typeof window !== 'undefined' ? window.HubDesk : undefined; const list = tiles.map(tileOf); return d ? list.filter((t) => (t.game !== 'edge' || !!d.edgeOver) && (t.game !== 'dots' || !!d.dotsOver) && (t.game !== 'countdown' || !!d.countdownOver)) : list }
// Tiles across: 2 upright or with 4 tiles or fewer; sideways 3 for 5 or 6 (an old app's six too), 4 for 7 or 8.
export const menuCols = (v: MenuView): number => (v.tall || v.tiles.length <= 4 ? 2 : v.tiles.length <= 6 ? 3 : 4)
// Rows on the whole list, and rows in view.
export const menuRows = (n: number, cols: number): { rows: number; vis: number } => { const rows = Math.ceil(n / cols); return { rows, vis: Math.min(rows, Math.max(1, Math.floor(MENU_VISIBLE / cols))) } }
const STATES: readonly MenuState[] = ['open', 'picked', 'cancelled', 'hint']
// How long each picture may stay with no newer event (the phone's own limits: 60 s open, 0.3 s picked, 2.5 s "No game picked").
export const MENU_HOLD_MS: Record<MenuState, number> = { open: 65_000, picked: 2000, cancelled: 2500, hint: 1500 }
export const isMenu = (v: unknown): v is MenuView => !!v && typeof v === 'object' && (v as { game?: unknown }).game === 'menu'
// The picture is the "Lower your fists" line: drawn where the start dots go, never as the panel, and it is not a game on the face.
export const menuHint = (v: unknown): boolean => isMenu(v) && v.state === 'hint'
// The page is taller than wide: what a preview or the demo uses for tall (the phone says it in a real picture).
export const tallNow = (): boolean => typeof window === 'undefined' || (window.innerHeight ?? 0) >= (window.innerWidth ?? 0)

// The picture after one menu event. Junk: the picture stays. 'off': no menu (a game's picture stays).
export function menuView<T>(prev: T | null, ev: unknown, now: number): T | MenuView | null {
  const e = ev as Record<string, unknown> | null
  if (!e || typeof e !== 'object' || e.game !== 'menu') return prev
  if (e.state === 'off') return isMenu(prev) ? null : prev
  if (!STATES.includes(e.state as MenuState)) return prev
  const state = e.state as MenuState
  if (state === 'hint' && prev && !isMenu(prev)) return prev // a game's picture is never replaced by the hint
  const known = (g: unknown): g is MenuGame => MENU_TILES.some((t) => t.game === g)
  const tiles: readonly MenuGame[] = Array.isArray(e.tiles) && e.tiles.length >= 1 && e.tiles.length <= 18 && e.tiles.every(known) ? (e.tiles as MenuGame[]) : MENU_OLD
  const cur = state === 'open' && Number.isInteger(e.cur) && (e.cur as number) >= 0 && (e.cur as number) < tiles.length ? (e.cur as number) : -1
  const strip = state === 'open' && cur < 0 && (e.strip === 'up' || e.strip === 'down') ? e.strip : null
  const top = Number.isInteger(e.top) && (e.top as number) >= 0 && (e.top as number) < tiles.length ? (e.top as number) : 0
  const fill = (cur >= 0 || strip) && Number.isInteger(e.fill) && (e.fill as number) > 0 && (e.fill as number) <= 5000 ? (e.fill as number) : 0
  const pick = state === 'picked' ? tiles.indexOf(e.pick as MenuGame) : -1
  if (state === 'picked' && pick < 0) return prev
  const by = typeof e.by === 'string' ? e.by : isMenu(prev) ? prev.by : undefined // how it opened: only the first event says
  return { game: 'menu', state, cur, fill, pick, tall: e.tall !== false, tiles, top, strip, why: state === 'cancelled' && typeof e.why === 'string' ? e.why : null, at: now, ...(by ? { by } : {}) }
}
export const menuAlive = (v: MenuView, now: number): boolean => v.sticky === true || now - v.at < MENU_HOLD_MS[v.state]
// Open eyes only (the rps rule): curious while he chooses; the plain face otherwise.
export const menuMood = (v: MenuView): Mood | Look | undefined => (v.state === 'open' ? 'curious' : undefined)

const WHY: Record<string, string> = { hand: "Can't see your hand", idle: 'No pick for a while', camera: 'My camera is off' }
// The panel's words. top: the title beside Close (stacked tiles only); lines: under the tiles (at most 20 characters each); say: for a screen reader.
export type MenuText = { top: string; lines: string[]; say: string }
export function menuText(v: MenuView): MenuText {
  const hands = v.by === 'arms' || v.by === 'fists' // the phone ignores hands in any other menu (GameMenu.gesture)
  if (v.state === 'open') return v.cur < 0
    ? { top: 'Menu', lines: [hands ? 'Point to pick' : 'Tap to pick'], say: `Menu: ${menuTiles(v.tiles).map((t) => t.full.toLowerCase()).join(', ')}. ${hands ? 'Point at one and hold, tap it' : 'Tap one'}, or say its name.` }
    : { top: 'Menu', lines: ['Hold to pick'], say: `${tileOf(v.tiles[v.cur]).full}. Hold to pick.` }
  if (v.state === 'hint') return { top: '', lines: ['Lower your fists'], say: 'Lower your fists.' }
  if (v.state === 'picked') return { top: 'Menu', lines: [tileOf(v.tiles[v.pick]).full], say: `${tileOf(v.tiles[v.pick]).full}.` }
  return { top: '', lines: ['No game picked', ...(WHY[v.why ?? ''] ? [WHY[v.why ?? '']] : [])], say: 'No game picked.' }
}

// ?desk=1&game=menu&state=<name>: one state to look at in a plain browser. With the app present it is ignored.
const BASE = { game: 'menu', cur: -1, fill: 0, pick: -1, tiles: MENU_NOW, top: 0, strip: null, why: null, at: 0, sticky: true, by: 'arms' } satisfies Partial<MenuView>
const PREVIEW: Record<string, Omit<MenuView, 'tall'>> = {
  open: { ...BASE, state: 'open' },
  cur0: { ...BASE, state: 'open', cur: 0, fill: 1000 }, cur1: { ...BASE, state: 'open', cur: 1, fill: 1500 }, cur2: { ...BASE, state: 'open', cur: 2, fill: 1000 }, cur3: { ...BASE, state: 'open', cur: 3, fill: 1000 }, cur4: { ...BASE, state: 'open', cur: 4, fill: 1000 }, cur5: { ...BASE, state: 'open', cur: 5, fill: 1000 },
  picked0: { ...BASE, state: 'picked', pick: 0 }, picked1: { ...BASE, state: 'picked', pick: 1 }, picked2: { ...BASE, state: 'picked', pick: 2 }, picked3: { ...BASE, state: 'picked', pick: 3 }, picked4: { ...BASE, state: 'picked', pick: 4 }, picked5: { ...BASE, state: 'picked', pick: 5 },
  cancelled: { ...BASE, state: 'cancelled', why: 'hand' }, cancelledidle: { ...BASE, state: 'cancelled', why: 'idle' }, cancelledcamera: { ...BASE, state: 'cancelled', why: 'camera' },
  hint: { ...BASE, state: 'hint' },
  oldopen: { ...BASE, state: 'open', tiles: MENU_OLD },
  games: { ...BASE, state: 'open', tiles: MENU_GAMES_NOW },
  scrolled: { ...BASE, state: 'open', top: 2 }, // upright: the last four rows of the 11-tile menu
  more: { ...BASE, state: 'open', strip: 'down', fill: 700 }, upstrip: { ...BASE, state: 'open', top: 1, strip: 'up', fill: 700 },
  six: { ...BASE, state: 'open', tiles: MENU_SIX },
  open4: { ...BASE, state: 'open', tiles: MENU_FOUR },
  open8: { ...BASE, state: 'open', tiles: MENU_EIGHT },
}
export const MENU_PREVIEWS = Object.keys(PREVIEW)
export function previewMenu(search: string, hasApp: boolean, tall: boolean = tallNow()): MenuView | null {
  const q = new URLSearchParams(search)
  if (hasApp || q.get('game') !== 'menu' || q.get('demo') === '1') return null
  const p = PREVIEW[q.get('state') ?? 'open']
  return p ? { ...p, tall } : null
}

// ?desk=1&game=menu&demo=1 in a plain browser: the start as the phone sends it, at the phone's timings (GameMenu.kt): the two start dots,
// the menu, the cursor on Games, the games grid, then on connect 4 for 1 s, the pick, the pulse, the connect
// 4 ready picture for 3 s, the plain face.
type DemoEvent = Record<string, unknown> & { state: string }
const GAMES_AT = MENU_NOW.indexOf('games')
export function menuDemo(tall: boolean): [number, DemoEvent][] {
  const m = (ms: number, state: string, more: Record<string, unknown> = {}): [number, DemoEvent] => [ms, { game: 'menu', state, cur: -1, fill: 0, tall, tiles: [...MENU_NOW], ...more, at: ms }]
  const c4 = (ms: number, state: string, more: Record<string, unknown>): [number, DemoEvent] => [ms, { game: 'c4', state, board: '.'.repeat(42), cur: -1, fill: 0, n: 0, g: 1, ...more, at: ms }]
  return [
    [0, { game: 'rps', state: 'dots1', round: 0, james: 0, jarvis: 0, n: 1, at: 0 }], [500, { game: 'rps', state: 'dots2', round: 0, james: 0, jarvis: 0, n: 2, at: 500 }],
    m(1000, 'open', { by: 'fists', fists: [1, 0, 0.8, 0.45, 1, 1000] }), m(2200, 'open', { cur: 1, fill: 1500 }), m(3000, 'open', { cur: GAMES_AT, fill: 1000, top: Math.max(0, Math.floor(GAMES_AT / (tall ? 2 : 4)) - Math.floor(MENU_VISIBLE / (tall ? 2 : 4)) + 1) }), // the cursor on Games, scrolled into view
    m(4000, 'open', { tiles: [...MENU_GAMES_NOW] }), m(4600, 'open', { tiles: [...MENU_GAMES_NOW], cur: 1, fill: 1500 }),
    m(6100, 'picked', { tiles: [...MENU_GAMES_NOW], pick: 'focus', via: 'point', tip: 1, path: [1] }),
    c4(6400, 'ready', { left: 300_000, by: 'menu' }), c4(9400, 'off', { left: 297_000, why: 'tap' }),
  ]
}
export function runMenuDemo(later: (fn: () => void, ms: number) => unknown, tall: boolean = tallNow()): void {
  for (const [ms, ev] of menuDemo(tall)) later(() => window.dispatchEvent(new CustomEvent('desk-game', { detail: ev })), ms)
}
