import type { Art, ArtNote, Portraits, Block, Book, BookFormat, BookMemory, BookStatus, KitchenItem, HooverAction, HooverState, BasketAddReply, BasketFound, HeaterAction, HeaterResult, HeaterRow, Lamp, RuChatScript, RuCheck, RuSeen, RuState, LearnStart, LearnState, LightsAction, LightsData, SpotifyCmd, SpotifyStatus, ShoppingItem, Daily, ReadingFormat, RelabelAction, Item, MailMessage, MailView, MailWatch, Review, SenderRule, Settings, Side, Task, Today, VoiceOption, Water, WeekMinutes, WeekdayId } from './types'
import type { CalItem } from './calendar'
import type { HistoryDay } from './historyView'
import type { MemoryFact } from './memoryView'
import type { TalkTurn } from './talk/talkView'
import type { ChatTurn } from './chat/chatView'
import { takeGains, type Gain } from './game/gains'
import type { EngJob, Ready } from './engineerView'
import type { GameSheet } from './game/sheet'
import type { PcChoice, PcData } from './pcView'
import type { MoodRating } from './moodLinesView'

// detail = the server's own message for a 400/422, so a form can show it next to the field.
export class ApiError extends Error {
  constructor(path: string, readonly status: number, readonly detail: string | null) { super(`${path} ${status}`) }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) throw new ApiError(path, res.status, ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? null)
  const json = await res.json()
  takeGains(json)
  return json as T
}

const post = <T = unknown>(path: string, body?: unknown) =>
  call<T>(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body ?? {}) })

const patch = <T = unknown>(path: string, body: unknown) =>
  call<T>(path, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })

// itemId: set by the Idea / Link forms, whose Undo is DELETE /api/items/:id (items have no entry key).
// proposals: "Do it" suggestions under an answer; each runs only when tapped.
export interface Proposal { id: number; label: string }
export interface CaptureResult { reply: string; entryKeys: string[]; transcript?: string; itemId?: number; proposals?: Proposal[] }
export interface NewItem { kind: 'idea' | 'link' | 'note'; side: Side; text?: string; url?: string }
export interface NewTask { title: string; side: Side; lane: 'client' | 'own' | null; estMinutes?: number | null; firstStep?: string | null }
export interface NewLog { kind: 'meal' | 'metric' | 'habit' | 'note'; name: string; side?: Side; value?: number; unit?: string; kcal?: number; proteinG?: number }
export interface NewReminder { belowWater?: boolean; text: string; side: Side; lane: 'client' | 'own' | null; kind: 'ping' | 'task'; at?: string; repeat?: { days: string[]; time: string } }
export interface MoodLine { id: number; mood: 'normal' | 'cheeky' | 'grumpy' | 'rude'; text: string; at: string; rating: MoodRating }

const del = <T = unknown>(path: string) => call<T>(path, { method: 'DELETE', headers: { 'content-type': 'application/json' } })

export interface AllowRule { id: number; kind: 'routine' | 'button' | 'app'; routine: string | null; app: string; appName: string; word: string; uses: number; lastUsed: string | null }
export interface AllowData { telegram?: boolean; all: boolean; rules: AllowRule[]; recent: { at: string; routine: string | null; app: string; appName: string; element: string; label: string }[] }

export interface StackView { agents: { pane: string; name: string; status: string; title: string; label?: string; space?: string; lastActive?: string | null; active?: boolean }[]; starting: string[]; lily: { key: string; name: string }[] }

export interface SlopResult { verdict: 'slop' | 'unclear' | 'not slop'; slop: number; reasons: string[]; checked: string }

// 204 = no voice right now (off, or the daily cap); the clip is a Blob for an Audio element.
async function speak(heard: string, reply: string, exact = false): Promise<Blob | null> {
  const res = await fetch('/api/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ heard, reply, ...(exact ? { exact } : {}) }) })
  if (res.status === 204) return null
  if (!res.ok) throw new ApiError('/api/speak', res.status, ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? null)
  return res.blob()
}

// The engineer's POSTs. A refusal (409) says why in `reply`, not in `error`.
async function engPost(path: string, body: unknown = {}): Promise<{ job: EngJob | null; reply: string; tell: boolean }> {
  const url = `/api/part-jobs${path}`
  const res = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const json = (await res.json().catch(() => null)) as { ok?: boolean; note?: boolean; job?: EngJob | null; reply?: string; error?: string } | null
  if (!res.ok) throw new ApiError(url, res.status, json?.error ?? json?.reply ?? null)
  // tell = nothing moved on the screen: a 200 that says no, or a change that was only noted.
  return { job: json?.job ?? null, reply: json?.reply ?? '', tell: json?.ok === false || !!json?.note }
}

export const api = {
  speak,
  engPost,
  engReady: () => call<Ready>('/api/part-jobs/ready'),
  engList: () => call<{ jobs: EngJob[]; done: number }>('/api/part-jobs'),
  engJob: (id: number, touch: boolean) => call<{ job: EngJob }>(`/api/part-jobs/${id}${touch ? '?touch=1' : ''}`).then((r) => r.job),
  game: () => call<GameSheet>('/api/game'),
  gameGains: () => call<{ gains: Gain[] }>('/api/game/gains'),
  gameSeen: (ids: number[]) => fetch('/api/game/gains/seen', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids }) }).then((r) => { if (!r.ok) throw new ApiError('/api/game/gains/seen', r.status, null) }),
  gameRest: () => post('/api/game/rest'),
  portraitRedraw: () => post('/api/game/portrait'),
  gameGear: (slot: string, item: string | null) => post('/api/game/gear', { slot, item }),
  gameTitle: (title: string) => post('/api/game/title', { title }),
  questPick: (id: number) => post(`/api/game/quests/${id}/pick`),
  questSkip: (id: number) => post(`/api/game/quests/${id}/skip`),
  questNever: (id: number) => post(`/api/game/quests/${id}/never`),
  addTreat: (title: string, price: number) => post('/api/game/treats', { title, price }),
  claimTreat: (id: number) => fetch(`/api/game/treats/${id}/claim`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }).then(async (r) => (r.ok ? { ok: true as const } : { ok: false as const, short: ((await r.json().catch(() => ({}))) as { short?: number }).short ?? 0 })),
  memory: () => call<MemoryFact[]>('/api/memory'),
  forgetMemory: (id: number) => del(`/api/memory/${id}`),
  turns: () => call<TalkTurn[]>('/api/turns'),
  chat: (before?: number, limit = 50) => call<ChatTurn[]>(`/api/chat?limit=${limit}${before ? `&before=${before}` : ''}`),
  chatSend: (b: { text?: string; replyTo?: number; jpegs?: string[]; doc?: { name: string; base64: string } }) => post<{ turnId: number }>('/api/chat/send', b),
  chatKey: (turnId: number, data: string) => post('/api/chat/key', { turnId, data }),
  chatUndo: (turnId: number) => post<{ removed: number }>('/api/chat/undo', { turnId }),
  chatSeen: (id: number) => post('/api/chat/seen', { id }),
  slopCheck: (input: string) => post<SlopResult>('/api/slop', { input }),
  mail: (side: Side) => call<MailView>(`/api/mail?side=${side}`),
  mailMessage: (id: number) => call<MailMessage>(`/api/mail/${id}/message`),
  setImportant: (id: number, important: boolean) => patch(`/api/tasks/${id}`, { important }),
  draftMail: (id: number) => post<{ text: string; draftUrl: string }>(`/api/mail/${id}/draft`),
  doneMail: (id: number) => post(`/api/mail/${id}/done`),
  relabelMail: (id: number, action: RelabelAction) => post(`/api/mail/${id}/relabel`, { action }),
  mailRules: () => call<SenderRule[]>('/api/mail/rules'),
  mailWatch: () => call<MailWatch[]>('/api/mail/watch'),
  addMailWatch: (match: string, label: string) => post<MailWatch[]>('/api/mail/watch', { match, label }),
  removeMailWatch: (match: string) => del(`/api/mail/watch/${encodeURIComponent(match)}`),
  removeMailRule: (sender: string) => del(`/api/mail/rules/${encodeURIComponent(sender)}`),
  readingDay: (day: string) => call<{ bookId: number; minutes: number | null }[]>(`/api/reading/day?day=${day}`),
  logReading: (r: { minutes: number; format: ReadingFormat; bookId?: number }) => post<{ id: number; reply: string }>('/api/reading', r),
  allDailies: () => call<Daily[]>('/api/dailies?all=1'),
  addDaily: (title: string, days?: WeekdayId[]) => post<Daily>('/api/dailies', { title, days }),
  editDaily: (id: number, d: { title?: string; days?: WeekdayId[]; position?: number }) => patch<Daily>(`/api/dailies/${id}`, d),
  removeDaily: (id: number) => del(`/api/dailies/${id}`),
  tickDaily: (id: number, done?: true) => post<{ done: boolean; streak: number }>(`/api/dailies/${id}/tick`, done ? { done } : undefined),
  history: (day: string) => call<HistoryDay>(`/api/history?day=${day}`),
  books: () => call<Book[]>('/api/books'),
  bookMemory: (id: number) => call<BookMemory>(`/api/books/${id}/memory`),
  catchUp: (id: number) => post<{ text: string }>(`/api/books/${id}/catchup`),
  setBookPlace: (id: number, chapter: number, page: number | null) => post<BookMemory>(`/api/books/${id}/place`, { chapter, page }),
  webFill: (id: number) => post<{ added: number; session?: string }>(`/api/books/${id}/web-fill`),
  researchBook: (id: number) => post<{ session: string }>(`/api/books/${id}/research`),
  setBookStyle: (id: number, style: string) => post<{ reply: string }>(`/api/books/${id}/style`, { style }),
  bookPortraits: (id: number) => call<Portraits>(`/api/books/${id}/portraits`),
  drawPortraits: (id: number, b: { name?: string; again?: boolean }) => post<{ reply: string }>(`/api/books/${id}/portraits`, b),
  bookArt: (id: number) => call<Art[]>(`/api/books/${id}/art`),
  makeComic: (id: number, chapter: number) => post<{ reply: string }>(`/api/books/${id}/comic`, { chapter }),
  redoPanel: (artId: number, n: number) => post<{ reply: string }>(`/api/art/${artId}/panel/${n}/redo`),
  panelFeedback: (artId: number, n: number, text: string) => post<{ reply: string }>(`/api/art/${artId}/panel/${n}/feedback`, { text }),
  artNotes: (id: number) => call<ArtNote[]>(`/api/books/${id}/art-notes`),
  removeArtNote: (id: number, noteId: number) => del(`/api/books/${id}/art-notes/${noteId}`),
  kitchen: () => call<KitchenItem[]>('/api/kitchen'),
  addKitchen: (item: string, qty?: string) => post<KitchenItem>('/api/kitchen', { item, qty }),
  removeKitchen: (id: number) => del(`/api/kitchen/${id}`),
  shopping: () => call<ShoppingItem[]>('/api/shopping'),
  addShopping: (item: string, qty?: string) => post<ShoppingItem>('/api/shopping', { item, qty }),
  boughtShopping: (id: number) => post(`/api/shopping/${id}/bought`),
  removeShopping: (id: number) => del(`/api/shopping/${id}`),
  setBookOrder: (ids: number[]) => post<{ ok: true }>('/api/books/order', { ids }),
  setBookStatus: (id: number, status: BookStatus) => patch<Book>(`/api/books/${id}`, { status }),
  startRead: (id: number, page: number) => post<BookMemory>(`/api/books/${id}/session/start`, { page }),
  stopRead: (id: number, page: number) => post<{ minutes: number; pages: number; pagesPerHour: number }>(`/api/books/${id}/session/stop`, { page }),
  setBookFormat: (id: number, format: BookFormat) => post<Book>(`/api/books/${id}/format`, { format }),
  undoMail: (id: number) => post(`/api/mail/${id}/undo`),
  review: () => call<Review | null>('/api/review'),
  writeReview: () => post<Review>('/api/review'),
  today: (side: Side) => call<Today>(`/api/today?side=${side}`),
  bookNap: () => post('/api/nap'),
  cinemaCheck: () => post('/api/cinema/check'),
  spaCheck: () => post('/api/spa/check'),
  hooverState: () => call<HooverState>('/api/hoover'),
  hooverAct: (a: HooverAction) => post<HooverState | { ok: true }>('/api/hoover', a),
  heaterState: () => call<HeaterRow[]>('/api/heater'),
  russian: () => call<RuState>('/api/russian'),
  russianIntro: (cardId: number) => post<RuState>('/api/russian/intro', { cardId }),
  russianReview: (cardId: number, grade: 'good' | 'again', heard?: string, drilled?: boolean) => post<RuState>('/api/russian/review', { cardId, grade, heard, drilled }),
  russianCheck: (cardId: number, mime: string, audioBase64: string, from?: number) => post<RuCheck>('/api/russian/check', { cardId, mime, audioBase64, from }),
  russianCards: () => call<RuSeen[]>('/api/russian/cards'),
  russianChat: () => call<{ scripts: RuChatScript[] }>('/api/russian/chat'),
  russianChatDone: (name: string, lines: number, misses: number) => post<{ ok: true }>('/api/russian/chat/done', { name, lines, misses }),
  russianPractice: (cardId: number, grade: 'good' | 'again', heard?: string) => post<RuState>('/api/russian/practice', { cardId, grade, heard }),
  russianNudge: (on: boolean) => post<RuState>('/api/russian/nudge', { on }),
  russianHide: (cardId: number, how?: { wrong?: boolean; undo?: boolean }) => post<RuState>('/api/russian/hide', { cardId, ...how }),
  learn: () => call<LearnState>('/api/learn'),
  learnStart: (b: LearnStart) => post<LearnState>('/api/learn/start', b),
  learnRetry: () => post<LearnState>('/api/learn/retry'),
  learnVoice: () => post<LearnState>('/api/learn/voice'),
  learnChange: () => post<LearnState>('/api/learn/change'),
  learnFor: (reasons: string[], note: string) => post<LearnState>('/api/learn/for', { reasons, note }),
  learnAsk: (text: string) => post<{ added: number; why: string | null }>('/api/learn/ask', { text }),
  russianLater: (cardId: number, undo?: boolean) => post<RuState>('/api/russian/later', { cardId, undo }),
  russianStory: (cardId: number) => post<RuState>('/api/russian/story', { cardId }),
  russianPicture: (cardId: number) => post<RuState>('/api/russian/picture', { cardId }),
  heaterAct: (a: HeaterAction) => post<HeaterResult>('/api/heater', a),
  spotifyState: () => call<SpotifyStatus>('/api/spotify'),
  spotifyAct: (a: SpotifyCmd) => post<{ ok: true; reply: string; status?: SpotifyStatus }>('/api/spotify', a),
  lightsState: () => call<LightsData>('/api/lights'),
  lightsAct: (a: LightsAction) => post<{ ok: true; reply: string }>('/api/lights', a),
  findBasket: (q: string, shop: string) => call<BasketFound>(`/api/basket?${new URLSearchParams(shop ? { q, store: shop } : { q })}`),
  pickBasket: (storeUuid: string, itemUuid: string, q: string) => call<BasketFound>(`/api/basket?${new URLSearchParams(q ? { storeUuid, itemUuid, q } : { storeUuid, itemUuid })}`),
  addBasket: (b: { storeUuid: string; itemUuid: string; qty: number; options: string[] }) => post<BasketAddReply>('/api/basket', b),
  setEnergy: (level: 'low' | 'ok' | 'high') => post<{ id: number }>('/api/energy', { level }),
  undoEnergy: (id: number) => post(`/api/energy/${id}/undo`),
  stack: () => call<StackView>('/api/stack'),
  stackStart: (b: { text: string; project?: string; isNew?: boolean }) => post<{ reply: string; entryKeys: string[] }>('/api/stack/start', b),
  stackTell: (b: { pane: string; text: string }) => post<{ reply: string }>('/api/stack/tell', b),
  stackClose: (b: { pane: string }) => post<{ reply: string }>('/api/stack/close', b),
  buildTime: () => call<{ text: string | null; proposals: Proposal[] }>('/api/buildtime'),
  pc: () => call<PcData>('/api/pc'),
  laptopAllow: () => call<AllowData>('/api/laptop/allow'),
  laptopAllowAll: (on: boolean) => post('/api/laptop/allow/all', { on }),
  laptopAllowDelete: (id: number) => del(`/api/laptop/allow/${id}`),
  pcAnswer: (key: string, choice: PcChoice | 'clear') => post('/api/pc/answer', { key, choice }),
  voices: () => call<{ current: string; voices: VoiceOption[] }>('/api/voices'),
  settings: (init?: RequestInit) => call<Settings>('/api/settings', init),
  moodLines: () => call<MoodLine[]>('/api/mood-lines'),
  rateMoodLine: (id: number, rating: MoodRating) => post<{ ok: true }>(`/api/mood-lines/${id}/rate`, { rating }),
  saveSettings: (s: Partial<Settings>, init?: RequestInit) => call<Settings>('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(s), ...init }),
  startBlock: (b: { side: Side; lane: string | null; taskId?: number }) => post('/api/blocks/start', b),
  startFun: (minutes: number) => post<Block>('/api/fun/start', { minutes }),
  week: () => call<WeekMinutes>('/api/week'),
  stopBlock: (id: number, completed: boolean) => post(`/api/blocks/${id}/stop`, { completed }),
  doneTask: (id: number) => post(`/api/tasks/${id}/done`),
  dropTask: (id: number) => post(`/api/tasks/${id}/drop`),
  pinTask: (id: number) => post(`/api/tasks/${id}/pin`),
  unpinTask: (id: number) => post(`/api/tasks/${id}/unpin`),
  breakdown: (id: number) => post<Task[]>(`/api/tasks/${id}/breakdown`),
  moveTask: (id: number, side: Side) => post(`/api/tasks/${id}/move`, { side }),
  remindersMonth: (month: string) => call<CalItem[]>(`/api/reminders?month=${month}`),
  dropReminder: (id: number) => post(`/api/reminders/${id}/drop`),
  undropReminder: (id: number) => post(`/api/reminders/${id}/undrop`),
  waterAdd: (ml: number) => post<Water>('/api/water', { ml }),
  removeLog: (id: number) => post(`/api/logs/${id}/remove`),
  capture: (text: string) => post<CaptureResult>('/api/capture', { text }),
  pagePicture: (bookId: number) => post<{ reply: string }>(`/api/books/${bookId}/page-picture`),
  capturePhoto: (jpegBase64: string, caption?: string, bookId?: number, place?: { chapter: number; page: number | null }) =>
    post<CaptureResult>('/api/capture/photo', { jpegBase64, caption, bookId, chapter: place?.chapter, page: place?.page ?? undefined }),
  progressPhoto: (jpegBase64: string) => post<{ day: string }>('/api/progress-photo', { jpegBase64 }),
  progressPhotos: () => call<{ day: string; url: string }[]>('/api/progress-photos'),
  removeProgressPhoto: (url: string) => post<{ ok: true }>(`${url}/remove`, {}),
  captureVoice: (audioBase64: string, mime: string) => post<CaptureResult>('/api/capture/voice', { audioBase64, mime }),
  runProposal: (id: number) => post<CaptureResult>(`/api/proposals/${id}/run`),
  addPastTime: (minutes: number, lane: 'client' | 'own' | 'life') => post<CaptureResult>('/api/blocks/past', { minutes, lane }),
  undo: (entryKeys: string[]) => post<{ removed: number }>('/api/capture/undo', { entryKeys }),
  addTask: (t: NewTask) => post<{ id: number; kcal?: number | null }>('/api/tasks', t),
  editTask: (id: number, t: Partial<NewTask>) => patch(`/api/tasks/${id}`, t),
  addLog: (l: NewLog) => post<{ id: number; kcal?: number | null; left?: string | null; food?: string | null }>('/api/logs', l),
  editLog: (id: number, l: { name?: string; value?: number | null; kcal?: number | null; proteinG?: number | null; at?: string }) => patch(`/api/logs/${id}`, l),
  items: (q: string) => call<Item[]>(`/api/items?q=${encodeURIComponent(q)}`),
  addItem: (i: NewItem) => post<Item>('/api/items', i),
  editItem: (id: number, text: string) => patch<Item>(`/api/items/${id}`, { text }),
  removeItem: (id: number) => del(`/api/items/${id}`),
  editReminder: (id: number, r: Pick<NewReminder, 'text' | 'kind' | 'at' | 'repeat' | 'belowWater'>) => patch<{ id: number }>(`/api/reminders/${id}`, r),
  addReminder: (r: NewReminder) => post<{ id: number; kcal?: number | null }>('/api/reminders', r),
}
