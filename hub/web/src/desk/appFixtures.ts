import type { DailyToday, HooverState, KcalTarget, NightSummary, ShoppingItem, Spa, Task, Water } from '../types'
import type { HealthRow } from '../healthWords'
import type { Card, CardApp } from './faceState'

// App cards to look at in a plain browser (?desk=1&card=app&app=<app>&cardState=<ok|empty|long>): the state sheet for the design gate.
// The data has the shape Hub sends (hub/src/deskCards.ts appCard); lines[0] is the line Jarvis would say.
const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
const card = (app: CardApp, state: Card['state'], heading: string, line: string, data: unknown, more: Partial<Card> = {}): Card => ({ kind: 'app', app, state, heading, lines: line ? [line] : [], data, ...more })

const spa = (o: Partial<Spa>): Spa => ({ headcount: 6, checkedAt: ago(4), updatedAt: ago(10), busyness: 'Quiet', temps: ['Main pool: 31.6°C', 'Hot tub: 37.9°C', 'Sauna: 84°C'], nextHour: null, forecast: ['Best time to go today: 14:00–15:00 (usually ~3 people)'], today: [], ...o })
const target: KcalTarget = { target: 2000, tdee: 2450, bmr: 1850, source: 'estimate', goalKgWeek: 0.5, fittedDay: null, weighIns: 6, loggedDays: 12, range: null, dayShift: 0, shiftWhy: null, stepsBonus: 0, steps: null, burn: { soFar: 1400, byMidnight: 2450, stepsToday: null, activeMin: 0, gymMin: 0, gymKcal: 0, gymWhat: null, hrUpTo: null, watchKcal: null } }
const task = (id: number, title: string, o: Partial<Task> = {}): Task => ({ id, title, side: 'life', lane: null, status: 'open', estMinutes: null, firstStep: null, important: false, pinned: false, parentTitle: null, actualMin: 0, ...o })
const WORK = ['Send the March invoice', 'Fix the booking form', 'Call the accountant', 'Write the proposal', 'Review the pull request', 'Update the price list', 'Plan next sprint', 'Back up the server', 'Reply to the supplier', 'Tidy the task board', 'Draft the newsletter', 'Check the analytics']
  .map((t, i) => task(i + 11, t, { side: 'work', lane: i < 5 ? 'client' : i < 9 ? 'own' : null, estMinutes: i % 3 ? 30 : null, pinned: i < 2 }))
const rooms = (names: string[]) => names.map((name, i) => ({ id: i + 1, name }))
const hoover = (o: Partial<HooverState>): HooverState => ({ status: 'charging', battery: 96, rooms: rooms(['Spare bedroom', 'Bathroom', 'Lounge', 'Bedroom 3']), active: [], ...o })
const night: NightSummary = { day: ago(0).slice(0, 10), asleep_min: 430, bed: '23:40', wake: '07:05', deep_min: null, rem_min: null, light_min: null, awake_min: null, hr_low: null, hrv_avg: null, spo2_min: null, spo2_min_at: null, spo2_below90_min: null, resp_avg: null, skin_temp_delta: null, rhr: null, usual: { rhr: null, hrv_avg: null, skin_temp_delta: null }, flags: [], building: null }
const health = { lastData: ago(60), types: ['sleep'] }
const items = (names: string[]): ShoppingItem[] => names.map((item, i) => ({ id: i + 1, item, qty: i % 3 === 1 ? '2' : null }))
const water = (ml: number): Water => ({ ml, goal: 2000, base: 2000, extras: [], heatC: null, glass: 300, byNow: 1000, lastId: null })
const dailies = (titles: string[], done: number): DailyToday[] => titles.map((title, i) => ({ id: i + 1, title, done: i < done, streak: i < done ? 3 : 0 }))
const FIVE = ['Stretch', 'Shower', 'Make bed', 'Clean teeth', 'Tablets'], NINE = [...FIVE, 'Coffee', 'Do a chore', 'Read 10 pages', 'Walk']

const healthCard = (kcal: number, t: KcalTarget | null, rows: HealthRow[], state: Card['state'] = 'ok') => card('health', state, 'Health', '', { kcal, target: t, rows })
const row = (label: string, value: string, more: Partial<HealthRow> = {}): HealthRow => ({ label, value, ...more })

export const APP_FIXTURES: Record<CardApp, { ok: Card; empty: Card; long: Card }> = {
  engineer: { // only the job's number travels: the card reads the job itself
    ok: card('engineer', 'ok', 'Engineer', '', { job: 1 }, { sticky: true }),
    empty: card('engineer', 'empty', 'Engineer', '', { job: 0 }, { sticky: true }),
    long: card('engineer', 'ok', 'Engineer', '', { job: 2 }, { sticky: true }),
  },
  health: {
    ok: healthCard(1180, target, [row('Protein', '80 of 144 g · 64 g to go', { frac: 80 / 144 }), row('Steps', '5,210'), row('Burnt', 'about 1,400 kcal so far'), row('Sleep', '7 h 10 min')]),
    empty: healthCard(0, null, [row('Sleep', 'No night in yet.')], 'empty'),
    long: healthCard(2120, target, [row('Protein', 'Hit · 150 g', { frac: 1 }), row('Steps', '12,480'), row('Burnt', 'about 2,210 kcal so far'), row('Sleep', '7 h 10 min', { sub: 'Plus a 25m nap: 7h 35m in total.' }), row('Training', 'Incline dumbbell bench press, Romanian deadlift +4 more'), row('Alcohol', '3.4 units today')]),
  },
  spa: {
    ok: card('spa', 'ok', 'Spa', '6 in the spa.', { spa: spa({}) }),
    empty: card('spa', 'empty', 'Spa', 'No spa reading yet.', { spa: null }),
    long: card('spa', 'ok', 'Spa', '14 in the spa.', { spa: spa({ headcount: 14, busyness: 'Busy', checkedAt: ago(120), updatedAt: ago(130), temps: ['Main pool: 31.6°C', 'Hot tub: 37.9°C', 'Sauna: 84°C', 'Steam room: 44°C'], forecast: ['Best time to go today: 14:00–15:00 (usually ~3 people)', 'Avoid: 18:00–19:00 (usually ~15 people)'] }) }),
  },
  kcal: {
    ok: card('kcal', 'ok', 'Food', '820 kcals left.', { kcal: 1180, target }),
    empty: card('kcal', 'empty', 'Food', 'No calorie target yet.', { kcal: 640, target: null }),
    long: card('kcal', 'ok', 'Food', '120 over.', { kcal: 2120, target }),
  },
  tasks: {
    ok: card('tasks', 'ok', 'Tasks', '3 of 5 morning tasks left, 4 work tasks.', { side: 'work', tasks: WORK.slice(0, 4), dailies: dailies(FIVE, 2), total: 5 }, { holdMs: 30000 }),
    empty: card('tasks', 'empty', 'Tasks', 'No tasks today.', { side: 'work', tasks: [], dailies: [], total: 0 }, { holdMs: 30000 }),
    long: card('tasks', 'ok', 'Tasks', '6 of 9 morning tasks left, 12 work tasks.', { side: 'work', tasks: WORK, dailies: dailies(NINE, 3), total: 9 }, { holdMs: 30000 }),
  },
  hoover: {
    ok: card('hoover', 'ok', 'Hoover', '', { state: hoover({}) }),
    empty: card('hoover', 'empty', 'Hoover', '', { state: null }),
    long: card('hoover', 'ok', 'Hoover', '', { state: hoover({ status: 'cleaning', battery: 71, rooms: rooms(['Spare bedroom', 'Bathroom', 'Lounge', 'Bedroom 3', 'Kitchen', 'Hall']), active: [3, 5] }) }),
  },
  sleep: {
    ok: card('sleep', 'ok', 'Sleep', '7 hours 10 minutes sleep.', { night, napMin: 0, dayShape: null, healthStatus: health }),
    empty: card('sleep', 'empty', 'Sleep', 'No night in yet.', { night: null, napMin: 0, dayShape: null, healthStatus: health }),
    long: card('sleep', 'ok', 'Sleep', '7 hours 10 minutes sleep.', { night, napMin: 25, dayShape: 'A full night and a nap: a good day for hard work.', healthStatus: health }),
  },
  // Music, Heaters and History fetch for themselves: the card carries no data.
  music: { ok: card('music', 'ok', 'Music', '', {}), empty: card('music', 'empty', 'Music', '', {}), long: card('music', 'ok', 'Music', '', {}) },
  heaters: { ok: card('heaters', 'ok', 'Heaters', '', {}), empty: card('heaters', 'empty', 'Heaters', '', {}), long: card('heaters', 'ok', 'Heaters', '', {}) },
  history: { ok: card('history', 'ok', 'History', '', {}), empty: card('history', 'empty', 'History', '', {}), long: card('history', 'ok', 'History', '', {}) },
  reminders: { ok: card('reminders', 'ok', 'Reminders', '', {}), empty: card('reminders', 'empty', 'Reminders', '', {}), long: card('reminders', 'ok', 'Reminders', '', {}) },
  reading: { ok: card('reading', 'ok', 'Reading', '', {}), empty: card('reading', 'empty', 'Reading', '', {}), long: card('reading', 'ok', 'Reading', '', {}) },
  mail: { ok: card('mail', 'ok', 'Mail', '', {}), empty: card('mail', 'empty', 'Mail', '', {}), long: card('mail', 'ok', 'Mail', '', {}) },
  work: {
    ok: card('work', 'ok', 'Work', '', { focusMin: 20, today: { tasks: [], running: null, blocksToday: [], lanes: { client: 90, own: 20, life: 0, fun: 0 }, targets: { client: 240, own: 120 } } }),
    empty: card('work', 'empty', 'Work', '', { focusMin: 20, today: { tasks: [], running: null, blocksToday: [], lanes: { client: 0, own: 0, life: 0, fun: 0 }, targets: { client: 240, own: 120 } } }),
    long: card('work', 'ok', 'Work', '', { focusMin: 20, today: { tasks: [], running: null, blocksToday: [], lanes: { client: 300, own: 150, life: 0, fun: 0 }, targets: { client: 240, own: 120 } } }),
  },
  shopping: {
    ok: card('shopping', 'ok', 'Shopping', '5 on the list.', { items: items(['Bread', 'Eggs', 'Milk', 'Onion powder', 'Rice']) }),
    empty: card('shopping', 'empty', 'Shopping', 'Nothing on the list.', { items: [] }),
    long: card('shopping', 'ok', 'Shopping', '12 on the list.', { items: items(['Apples', 'Bananas', 'Bread', 'Butter', 'Chicken thighs', 'Eggs', 'Greek yoghurt', 'Milk', 'Oats', 'Onion powder', 'Rice', 'Tinned tomatoes']) }),
  },
  water: {
    ok: card('water', 'ok', 'Water', '1.2 litres so far.', { water: water(1200) }),
    empty: card('water', 'ok', 'Water', 'No water logged yet.', { water: water(0) }),
    long: card('water', 'ok', 'Water', '2.6 litres so far.', { water: water(2600) }),
  },
  habits: {
    ok: card('habits', 'ok', 'Daily', '3 of 5 dailies done.', { dailies: dailies(FIVE, 3), total: 5 }, { holdMs: 20000 }),
    empty: card('habits', 'empty', 'Daily', 'No dailies today.', { dailies: [], total: 5 }, { holdMs: 20000 }),
    long: card('habits', 'ok', 'Daily', '9 of 9 dailies done.', { dailies: dailies(NINE, 9), total: 9 }, { holdMs: 20000 }),
  },
}
