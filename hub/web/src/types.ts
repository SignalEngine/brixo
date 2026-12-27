export type Side = 'work' | 'life'
export type Lane = 'client' | 'own' | 'fun' | null

export interface Task {
  id: number; title: string; side: Side; lane: Exclude<Lane, 'fun'>; status: 'open' | 'done' | 'dropped'
  estMinutes: number | null; firstStep: string | null
  important?: boolean // Robin flagged it: shown in the Important card, wins the clock
  pinned?: boolean // pinned for today (Today tasks only)
  parentTitle?: string | null // set on the steps a task was broken into
  actualMin?: number // minutes of ended focus blocks on this task and its steps (Today tasks only)
}
export interface LogEntry {
  id: number; kind: 'habit' | 'metric' | 'meal' | 'note' | 'reading' | 'water'; name: string; value: number | null; unit: string | null
  kcal: number | null; proteinG: number | null; at: string
}
export interface Block {
  id: number; taskId: number | null; side: Side; lane: Lane; plannedMin: number
  startedAt: string; endedAt: string | null; completed: boolean
}
export interface BlockToday { id: number; title: string | null; lane: Lane; startedAt: string; endedAt: string | null; completed: boolean }
export interface WeekDay { day: string; state: 'done' | 'skip' | 'future' | 'none' }

export interface KcalTarget {
  target: number; tdee: number; bmr: number; source: 'estimate' | 'fitted'; goalKgWeek: number
  fittedDay: string | null; held?: boolean; weighIns: number; loggedDays: number
  range: [number, number] | null
  dayShift: number
  shiftWhy?: string | null
  stepsBonus: number; steps: { today: number; baseline: number } | null
  burn: { soFar: number; byMidnight: number; stepsToday: number | null; activeMin: number; gymMin: number; gymKcal: number; gymWhat: string | null; hrUpTo: string | null; watchKcal: number | null }
}

export interface Today {
  side: Side
  lilyUnseen?: number // her chat turns he has not opened yet
  logs: LogEntry[]
  kcalToday: number
  lanes: { client: number; own: number; life: number; fun: number }
  targets: { client: number; own: number }
  tasks: Task[]
  running: Block | null
  xp: number
  xpToday: number
  level: number
  nextLevelXp: number
  streak: { days: number; skipsLeftThisWeek: number; freshStart: boolean }
  breakItem: Task | null
  recentHabits: string[]
  energy: 'low' | 'ok' | 'high' | null // today's, null until set
  blocksToday: BlockToday[]
  week: WeekDay[]
  reminders: ReminderItem[]
  spa?: Spa | null // Life only
  cinema?: Cinema | null // Life only; null until the watcher runs
  kcalTarget?: KcalTarget | null // Life only; null until height, age and weight are logged
  fuelWeek?: FuelWeek // Life only
  alcohol?: Alcohol // Life only
  body?: Body // Life only; step floor, lifts, fibre, waist, progress photo
  sleepRegularity?: SleepRegularity | null // Life only; null under 5 nights
  water?: Water // Life only
  fun?: FunStatus // Life only
  evening?: Evening | null // Life only; null before 17:00
  dailies?: DailyToday[] // Life only: today's scheduled dailies
  dailiesTotal?: number // Life only: every active daily, so "none today" differs from "none set up"
  protein?: { eaten: number; target: number } | null // Life only; null without a weight on file
  reading?: ReadingToday // Life only
  night?: NightSummary | null // Life only; last night from the watch
  napMin?: number // Life only; sleep today besides the night
  nightDetail?: NightDetail | null // Life only; chart data for the sleep card
  dayShape?: string | null // Life only; one sentence, null without a night
  healthStatus?: HealthStatus // Life only
  exercise?: Workout[] // Life only; today's watch workouts
  stress?: { avg: number | null; now: number | null } | null // Life only; the watch's stress today
  stressDay?: StressDay | null // both sides; null until the watch sends a reading today
}

export interface Water { ml: number; goal: number; base?: number; extras?: { why: 'gym' | 'heat'; ml: number }[]; heatC?: number | null; glass: number; byNow: number; lastId: number | null; warn?: string }
export interface Evening { lines: string[] }
export interface DailyToday { id: number; title: string; done: boolean; streak: number }
export type WeekdayId = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun'
export interface Daily { id: number; title: string; days: WeekdayId[]; position: number }
export type ReadingFormat = 'book' | 'audio'
export interface ReadingToday { todayMin: number; yesterdayMin: number; weekMin: number; current: { id: number; title: string; author: string | null }[] }

export interface NightSummary {
  day: string; asleep_min: number; bed: string; wake: string
  deep_min: number | null; rem_min: number | null; light_min: number | null; awake_min: number | null
  hr_low: number | null; hrv_avg: number | null; spo2_min: number | null; spo2_min_at?: string | null; spo2_below90_min: number | null
  resp_avg: number | null; skin_temp_delta: number | null; rhr: number | null
  usual: { rhr: number | null; hrv_avg: number | null; skin_temp_delta: number | null }
  flags: string[]; building: number | null
}
export type SleepStageName = 'awake' | 'light' | 'deep' | 'rem' | 'sleeping' | 'unknown'
export interface NightDetail {
  start: string; end: string
  stages: { stage: SleepStageName; start: string; end: string }[]
  hr: { time: string; value: number }[]
  history: { day: string; asleep_min: number }[]
}
export interface HealthStatus { lastData: string | null; types: string[] }
export interface Workout { title: string; min: number }

export interface FunStatus { allowance: number; used: number; left: number; running: Block | null }
export interface WeekMinutes { client: number; own: number; life: number; fun: number }

export interface Alcohol { week: number; days: number; limit: number }

export interface ReminderItem { belowWater?: boolean; id: number; text: string; kind: 'ping' | 'task'; dueAt: string; repeat: string | null; at: string | null; repeatSpec: { days: string[]; time: string } | null }
export interface Spa { headcount: number; checkedAt: string; updatedAt: string; busyness: string | null; temps: string[]; nextHour: string | null; forecast: string[]; today: { t: string; hc: number }[] }
export interface Cinema { checkedAt: string; ok: boolean; slots: Record<string, string[]>; askedAt?: string | null }

export interface VoiceOption { id: string; name: string; about: string; preview: string | null }
export interface Extra { id: string; name: string; on: boolean }
export interface Settings { accent?: string; body?: string; owner_name?: string; water_nudge?: 'on' | 'off'; bubbles?: 'on' | 'off'; bubble_beep?: 'on' | 'off'; bubble_comments?: 'on' | 'off'; bubble_water?: 'on' | 'off'; bubble_race?: 'on' | 'off'; bubble_wind_down?: 'on' | 'off'; bubble_gym?: 'on' | 'off'; bubble_meals?: 'on' | 'off'; winddown_on?: '1' | '0'; focus_min: string; break_min: string; nudge: 'on' | 'off'; voice: 'on' | 'off'; voice_id: string; assistant_name: string; nudge_time: string; pick_time: string; goal_kg_week: '0' | '0.25' | '0.5' | '0.7'; fun_min_day: string; client_min: string; own_min: string; build_ask_time: string; bedtime: string; evening_time: string; protein_g_per_kg: string; morning_on: 'on' | 'off'; water_goal_ml: string; water_glass_ml: string; water_adapt?: 'on' | 'off'; water_limit_ml?: string; brixo_mood?: 'normal' | 'cheeky' | 'grumpy' | 'rude'; features?: string[]; extras?: Extra[] }

export interface Item {
  id: number; kind: 'note' | 'link' | 'idea'; side: Side; text: string
  url: string | null; title: string | null; summary: string | null; logId: number | null; at: string
}

// The Sunday review (week = its London Monday, YYYY-MM-DD).
export interface Review { week: string; text: string; createdAt: string }

export interface MailItem {
  id: number; fromName: string; fromAddr: string; subject: string; reason: 'needs_reply' | 'important'
  deadline: boolean; project: string | null; receivedAt: string; threadUrl: string; hasDraft: boolean
}
export interface StressDay { avg: number; hourly: number[]; last: { value: number; at: string } }
export interface MailMessage { fromName: string; fromAddr: string; subject: string; receivedAt: string; body: string; threadUrl: string }
export interface MailFiled { receipts: number; newsletters: number; books: number; spam: number }
export interface MailAction { id: number; fromName: string; subject: string; action: string; status: 'open' | 'done' | 'undone' }
export interface MailArrived { id: number; fromName: string; subject: string; action: string; receivedAt: string; threadUrl: string }
export interface MailView {
  configured: boolean; connected: boolean; status: string; calendarWrite: boolean
  items: MailItem[]; filed: MailFiled; actions: MailAction[]; arrived: { count: number; items: MailArrived[] }
}

export interface HooverState { status: string; battery: number; rooms: { id: number; name: string }[]; active: number[] }
export interface HeaterRow { name: string; on: boolean; set: number; room: number; mode: string; fault: number }
export interface HeaterResult { ok: boolean; reason?: string; heaters?: HeaterRow[]; name?: string; on?: boolean; set?: number; room?: number; mode?: string; all?: HeaterResult[] }
export type HeaterAction = { name?: string; on?: boolean; temp?: number }
export type SpotifyStatus =
  | { connected: false; signedOut?: boolean }
  | { connected: true; playing: boolean; device: { name: string; volume: number | null; supportsVolume: boolean } | null; track: { id: string; title: string; artist: string } | null }
export type SpotifyCmd = { cmd: 'play' | 'pause' | 'next' | 'previous' } | { cmd: 'play'; query: string } | { cmd: 'volume'; volume: number }
export interface Lamp { device: string; name: string; online: boolean; on: boolean; brightness: number | null; rgb: number | null; kelvin: number | null; can: { brightness: boolean; colour: boolean; white: boolean } }
export interface LightsData { configured: boolean; lamps: Lamp[] }
export type LightsAction = { device?: string; on?: boolean; brightness?: number; colour?: string }
// Uber basket (GET and POST /api/basket). Prices are pence. selected: the option his words matched.
export interface BasketGroup { uuid: string; title: string; min: number; max: number; selected?: string; options: { uuid: string; title: string; price: number }[] }
export interface BasketResult { store: string; storeUuid: string; storeUrl: string; item: { uuid: string; title: string; price: number }; groups?: BasketGroup[] }
export interface BasketChoice { storeUuid: string; itemUuid: string; title: string; price: number }
export type BasketFound = BasketResult | { none: true } | { choices: BasketChoice[] } | { closed: true; store: string; storeUrl: string } | { connected: false }
export type BasketAddReply =
  | { added: true; store: string; item: string; option?: string; price: number; qty: number; storeUrl: string }
  | { soldOut: true; store: string; item: string; storeUrl: string }
  | { closed: true; store: string; storeUrl: string }
  | { needsChoice: { group: string; options: string[]; ids: string[] } }
  | { extras: true; store: string; item: string; storeUrl: string }
  | { connected: false }
export type HooverAction = { action: 'clean'; ids: number[] } | { action: 'start' | 'dock' | 'pause' }
export interface KitchenItem { id: number; item: string; qty: string | null }
export interface ShoppingItem { id: number; item: string; qty: string | null }
export type BookStatus = 'want' | 'reading' | 'paused' | 'read' | 'dropped'
export type BookFormat = 'audio' | 'paper' | 'kindle'
export interface Book {
  id: number; title: string; author: string | null; mailId: number | null; status: BookStatus; at: string
  format: BookFormat | null; place: { chapter: number | null; page: number | null; pct: number | null; at: string | null }; cover: boolean; sortOrder: number | null
}
export type RelabelAction = 'needs_reply' | 'important' | 'receipt' | 'newsletter' | 'book' | 'trash' | 'none'
export interface MailWatch { match: string; label: string; at: string }
export interface SenderRule { sender: string; action: RelabelAction; at: string }

// GET /api/books/:id/art. A scene is one picture of the page he snapped; a comic is a chapter in panels.
export interface ArtPanel { n: number; caption: string; loc?: string | null; bubbles: { who: string; text: string }[]; status: 'making' | 'ready' | 'failed'; url: string | null }
export interface Art { id: number; kind: 'scene' | 'comic'; chapter: number; uptoPage: number | null; status: 'making' | 'ready' | 'failed' | 'short'; createdAt: string; panels: ArtPanel[]; meanwhile?: { ids: number[]; text: string; reason: string }[] }

export interface ArtNote { id: number; note: string; at: string }

// GET /api/books/:id/portraits: the People tab's pictures, only for people he has met.
export interface Portraits { left: number; failed: boolean; canDraw: boolean; people: { name: string; status: 'ready' | 'making' | 'none'; url?: string }[] }

// GET /api/books/:id/memory. storySoFar is null when there are no notes or no AI.
export interface BookPlace { chapter: number | null; page: number | null; pct: number | null; at: string | null; source: 'photo' | 'chat' | 'audible' | 'kindle' | null }
export interface BookMemory {
  book: Book; place: BookPlace
  notes: { id: number; chapter: number; title?: string | null; note: string; source: 'photo' | 'chat' | 'web' | 'research' }[]
  characters: { name: string; facts: string[]; look: string | null; yours?: boolean; firstChapter: number; description?: string | null; personality?: string | null; personalityYours?: boolean; aliases?: string[] }[]
  places?: { name: string; firstChapter: number | null; description: string | null }[]
  tone?: string | null; totalChapters?: number | null; artStyle?: string | null
  nextScene: string[]
  progress?: { character: string; chapter: number; kind: string; text: string }[]
  storySoFar: string | null
  partlyWeb?: boolean // a web note went into the story so far
  pagesPerHour?: number | null; session?: { page: number; at: string } | null // a paper book's timed speed, and a read that is running now
}

// Set by vite.config.ts at build time (short git sha + London time).
declare global { const __BUILD__: string }

export interface FuelWeek { avgKcal: number | null; avgProtein: number | null; days: number; weights: { day: string; kg: number }[]; trend: { day: string; kg: number }[] }

export interface Body {
  steps: { today: number; floor: number } | null
  lifts: { done: number; target: number; rampToday: boolean } | null
  fibre: { eaten: number; target: number; unknown: number }
  waist: { day: string; cm: number }[]
  photo: { last: string | null; due: boolean; count: number }
}
export interface SleepRegularity { nights: number; bedSpreadMin: number; wakeSpreadMin: number; wakeAt: string }

// Russian (hub/src/russianApi.ts)
export interface RuMem { keyword: string; story: string; pic: string | null; capped: boolean; word?: string; picState?: 'checking' | 'failed'; canRepicture?: boolean }
export interface RuCard { id: number; kind: string; en: string; ru: string; sounds: string; note: string | null; audio: boolean; mem: RuMem | null; memBusy: 'story' | 'picture' | null }
export interface RuNext { mode: 'intro' | 'test'; card: RuCard }
export interface RuProgress { due: number; newLeft: number; streak: number; recall: number | null; doneToday: number }
export interface RuPractice { count: number; card: RuCard | null; recent: boolean } // count = the pool; recent = a card was met in the last 7 days
export interface RuState { deck: number; gate: boolean; progress: RuProgress; credit: string; next: RuNext | null; practice: RuPractice; nudge: 'on' | 'off'; language?: PageLang | null }
export interface PageLang { code: string; name: string; spoken: string }
export interface LearnStart { code: string; level?: 'none' | 'some'; reasons?: string[]; letters?: boolean; note?: string }
export interface LearnState {
  language: string | null; languages: (PageLang & { letters: boolean; letterCount: number })[]; letterCount: number; state: 'making' | 'ready' | 'failed' | null
  sound: boolean; mic: boolean; note: string | null; voiced: boolean; started: boolean; ask: { reasons: string[]; note: string } | null
  shelved: string[]; made: number; step: 'letters' | 'phrases' | 'checking' | 'voice' | 'more' | 'chats' | null; why: string | null
  hello: { word: string; sounds: string; clip: boolean } | null; computer: string; alerts: boolean
}
export interface RuWord { text: string; state: 'ok' | 'close' | 'miss'; sounds: string }
export interface RuCheck { heard: string; words: RuWord[] }
export interface RuChatLine { who: 'them' | 'you'; id: number; ru: string; en: string; sounds: string; audio: boolean }
export interface RuChatScript { name: string; lines: RuChatLine[] }
export interface RuSeen { id: number; en: string; ru: string; good: number; total: number; dueAt: string | null; laterUntil: string | null }
