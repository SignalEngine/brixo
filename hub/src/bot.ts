import { botFeature, featureOn, offReply } from './features.js'
import { muteBriefs } from './briefs.js'
import { addReleased } from './releases.js'
import { missedRecap } from './fellAsleep.js'
import { listBooks } from './books.js'
import { calendarAddFor, calendarChangeFor } from './calendar.js'
import { createHoover, HOOVER_TRIAL, HooverTrial, type Hoover } from './hoover.js'
import { createHeater, heaterReply, type Heater } from './heater.js'
import { createGovee, type Govee } from './govee.js'
import { createUber, type Uber } from './ubereats.js'
import { createSpotify, type Spotify } from './spotify.js'
import { dailiesToday } from './dailies.js'
import { AsyncLocalStorage } from 'node:async_hooks'
import { randomUUID } from 'node:crypto'
import { mkdirSync, statSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Bot, InlineKeyboard, InputFile, GrammyError } from 'grammy'
import { normalizeSpoken, ownerName, type Ai } from './ai.js'
import { BlockRunning, FunExhausted, funLeft, runningBlock, startFun } from './blocks.js'
import { search } from './brain.js'
import { awardXp, laneMinutes, laneTargets, levelFor, localDay, streak, totalXp } from './day.js'
import { LIGHTS_KEYS, MUSIC_KEYS, basketPick, ingestDoc, ingestMedia, ingestText, londonNow, resolveEntries, untranscribedNote, type IngestDeps } from './ingest.js'
import { startTimer } from './timing.js'
import { pickReply } from './focus.js'
import { guessSuffix } from './guess.js'
import { chaseAnswer } from './chase.js'
import { checkinAnswer, folderAnswer, pcAnswer } from './track.js'
import { mailDateAnswer } from './mailDates.js'
import { markDelivered, writeReview } from './review.js'
import { kitchenList } from './foods.js'
import { proteinTarget } from './evening.js'
import { kcalTarget } from './kcal.js'
import { addedLine, addingLine, addOrder, claimOrder, reopenOrder, type OffOpts } from './grocery.js'
import { ALREADY_DONE, claimSessionChoice, markSessionChoice, runProposalAsync, unmarkSessionChoice, type ProposalRef } from './proposals.js'
import { londonWall, openReminders, repeatLabel, whenLabel } from './reminders.js'
import type { MailService } from './mail/index.js'
import type { Announce } from './announce.js'
import type { Voice } from './voices.js'
import { liveAgents, recentPhotoPaths, startSession, tellCandidate, STACK_OFF, type Exec, type StackDeps } from './stack.js'
import type { Store } from './store.js'
import { addTurn, assistantName, type TurnKey } from './turns.js'
import { checkDoc, DOC_EXT, DOC_REFUSAL, docText, saveDoc } from './docs.js'

import { SlopInputError, slopReply, type SlopCheck } from './slop.js'
import { currentLang, lang } from './learnLang.js'
import { PICK_LINE } from './russianDrill.js'
import { RuError, ruIntroduce, ruNext, ruProgress, ruReview, soundsOf } from './russian.js'

const HUB_ROOT = fileURLToPath(new URL('..', import.meta.url))

export interface BotDeps extends IngestDeps {
  store: Store
  ai: Ai
  mail?: MailService | null
  hoover?: Hoover // test seam; default is the real robot
  heater?: Heater // test seam; default is the real panel heaters
  spotify?: Spotify // test seam; default is the real Spotify
  govee?: Govee // test seam; default is the real lamps
  uber?: Uber // test seam; default reads UBER_COOKIE
  slop?: SlopCheck | null
  transcribe: (oggPath: string) => Promise<string>
  // Stack control: the exec seam (absent = off) and ntfy for launch-failure notices.
  stack?: Pick<StackDeps, 'exec' | 'fallback'>
  announce?: Announce
  telegramOut?: () => boolean // false: what she sends on her own goes only to the app's chat. Replies to his Telegram messages still go.
  voices?: { list(): Promise<Voice[]>; current(): string } // /voice list and /voice <name>
  pushVoice?: (message: string, audio: Buffer) => Promise<unknown> // the same clip, played aloud on the Fold
  // Spoken replies to voice notes; absent = text only.
  tts?: { say(text: string, nowIso: string): Promise<Buffer | null> }
  // Test seams: file download and where photos / voice notes are written.
  fetchFile?: (url: string) => Promise<Buffer>
  photosDir?: string
  voicesDir?: string
  videosDir?: string
  docsRoot?: string // documents go under <docsRoot>/data/docs; default the hub folder
  // Test seam: replaces the HTTP call to Telegram's API.
  apiFetch?: typeof fetch
  // How long an album waits for its next photo before it is processed (ms).
  albumMs?: number
  // Grocery order: the fetch and pacing for Open Food Facts lookups (tests pass a fake fetch and no gap).
  off?: OffOpts & { fetch?: typeof fetch }
}

// A key whose data is a Gmail URL is a link (the digest's Open); every other key is a callback button.
export const addKey = (kb: InlineKeyboard, label: string, data: string) => (data.startsWith('https://mail.google.com/') ? kb.url(label, data) : kb.text(label, data))

const PUSH_RETRY_MS = 12 * 60 * 60_000 // a message still failing after this counts as new, so a refused one shows at most twice a day

export type HubBot = Bot & {
  sendMessage(text: string, keys?: { text: string; data: string }[]): Promise<number>
  // Anything she sends on her own (reminders, digests, breaks): always into the app's chat, and to Telegram unless telegramOut is false. A refused send rethrows.
  push(text: string, keys?: { text: string; data: string }[], alert?: (text: string) => unknown, line?: (text: string) => Promise<string | null>): Promise<number>
  // The app tapped a button from a turn's stored keys: runs the same handler as a Telegram tap with every Telegram call swallowed,
  // records what she would have said as push turns, and throws if the handler threw.
  chatKey(data: string): Promise<void>
  // hub say: text (+ link in the text and an Open button) or a photo/document with the text as caption.
  deliver(text: string, o: { link?: string; file?: string }): Promise<number>
  // Test seam: resolves when the latest background voice reply has finished (or failed).
  voiceIdle(): Promise<void>
}

export type TelegramConfig = { token: string; chatId: number }

/** Both Telegram settings are optional together; a partial or invalid pair is a startup error. */
export function parseTelegramConfig(env: NodeJS.ProcessEnv): TelegramConfig | null {
  const token = env.TELEGRAM_BOT_TOKEN?.trim() || null
  const rawChatId = env.ALLOWED_CHAT_ID?.trim() || null
  if (!token && !rawChatId) return null
  if (!token) throw new Error('missing env TELEGRAM_BOT_TOKEN')
  if (!rawChatId) throw new Error('missing env ALLOWED_CHAT_ID')
  if (!/^-?\d+$/.test(rawChatId)) throw new Error('ALLOWED_CHAT_ID must be a nonzero safe integer')
  const chatId = Number(rawChatId)
  if (!Number.isSafeInteger(chatId) || chatId === 0) throw new Error('ALLOWED_CHAT_ID must be a nonzero safe integer')
  return { token, chatId }
}

const download = async (url: string) => {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`download failed: ${res.status}`)
  return Buffer.from(await res.arrayBuffer())
}

import { allowFromAsk } from './laptopAllow.js'

export function createBot(token: string | null, configuredChatId: number | null, deps: BotDeps): HubBot {
  const localOnly = token === null && configuredChatId === null
  if ((token === null) !== (configuredChatId === null)) throw new Error('Telegram token and chat ID must be configured together')
  const allowedChatId = configuredChatId ?? -1
  const { store, ai, transcribe } = deps
  const fetchFile = deps.fetchFile ?? download
  const photosDir = deps.photosDir ?? join(HUB_ROOT, 'data/photos')
  const voicesDir = deps.voicesDir ?? join(HUB_ROOT, 'data/voices')
  const videosDir = deps.videosDir ?? join(HUB_ROOT, 'data/videos')
  const docsRoot = deps.docsRoot ?? HUB_ROOT
  const albumMs = deps.albumMs ?? 1500
  const localFetch: typeof fetch = async () => { throw new Error('Telegram network disabled in local-only mode') }
  const botOptions = localOnly ? { client: { fetch: localFetch as any } } : deps.apiFetch ? { client: { fetch: deps.apiFetch as any } } : undefined
  const bot = new Bot(localOnly ? '0:local' : token!, botOptions) as HubBot
  if (localOnly) bot.botInfo = { id: 0, is_bot: true, first_name: 'Brixo', username: 'brixo_local', can_join_groups: false, can_read_all_group_messages: false, supports_inline_queries: false, can_connect_to_business: false, has_main_web_app: false, has_topics_enabled: false, allows_users_to_create_topics: false, can_manage_bots: false, supports_join_request_queries: false }
  // Keeps what the bot sent, so a conversation can be read back. A failed insert never blocks a send.
  const OUTBOX_METHODS = new Set(['sendMessage', 'sendPhoto', 'sendDocument', 'sendVoice'])
  bot.api.config.use(async (prev, method, payload, signal) => {
    const res = await prev(method, payload, signal)
    if (res.ok && OUTBOX_METHODS.has(method)) {
      try {
        const p = payload as { text?: string; caption?: string }
        const now = new Date()
        store.db.prepare('INSERT INTO bot_outbox (at, method, text) VALUES (?, ?, ?)').run(now.toISOString(), method, (p.text ?? p.caption ?? '').slice(0, 4000))
        store.db.prepare('DELETE FROM bot_outbox WHERE at < ?').run(new Date(now.getTime() - 30 * 86_400_000).toISOString())
      } catch (e) {
        console.error('outbox insert failed', e instanceof Error ? e.message : 'error')
      }
    }
    return res
  })
  // While a button from the app is being handled nothing may reach Telegram: sends are collected, everything else is acknowledged.
  type Capture = { lines: { text: string; keys: { text: string; data: string }[] }[]; error?: unknown; entryKeys?: string[] }
  const capture = new AsyncLocalStorage<Capture>()
  bot.api.config.use(async (prev, method, payload, signal) => {
    const cap = capture.getStore()
    if (!cap) return prev(method, payload, signal)
    if (method !== 'sendMessage') return { ok: true, result: true } as never
    const p = payload as { text: string; reply_markup?: { inline_keyboard?: { text: string; callback_data?: string }[][] } }
    cap.lines.push({ text: p.text, keys: (p.reply_markup?.inline_keyboard ?? []).flat().flatMap((b) => (b.callback_data ? [{ text: b.text, data: b.callback_data }] : [])) })
    return { ok: true, result: { message_id: 0, date: 0, chat: { id: allowedChatId, type: 'private' }, text: p.text } } as never
  })
  bot.chatKey = async (data) => {
    const cap: Capture = { lines: [] }
    const from = { id: allowedChatId, is_bot: false, first_name: ownerName() }
    await capture.run(cap, () => bot.handleUpdate({ update_id: 0, callback_query: { id: 'app', chat_instance: 'app', from, message: { message_id: 0, date: 0, chat: { id: allowedChatId, type: 'private' }, text: '' }, data } } as never))
    if (cap.error !== undefined) throw cap.error
    for (const l of cap.lines) addTurn(store.db, { at: new Date().toISOString(), source: 'push', who: 'lily', text: l.text, keys: l.keys, entryKeys: cap.entryKeys })
  }
  let voiceJob: Promise<void> = Promise.resolve()
  bot.voiceIdle = () => voiceJob
  const hoover = deps.hoover ?? createHoover()
  const heater = deps.heater ?? createHeater()
  const spotify = deps.spotify ?? createSpotify()
  const govee = deps.govee ?? createGovee()
  const uber = deps.uber ?? createUber()
  const ingestDeps: IngestDeps = {
    partJobs: deps.partJobs,
    fetchPage: deps.fetchPage, onBackground: deps.onBackground,
    stack: deps.stack && { ...deps.stack, send: (t) => bot.push(t), announce: deps.announce },
    calendarAdd: calendarAddFor(deps.mail),
    calendarChange: calendarChangeFor(deps.mail),
    calendarEvents: deps.mail ? (a, b) => deps.mail!.events(a, b) : undefined,
    hoover,
    heater,
    spotify,
    govee,
    uber,
    openMail: deps.mail ? (at) => deps.mail!.openMail(at) : undefined,
    art: deps.art,
    engines: deps.engines,
  }
  const calRunner = ingestDeps.calendarChange ? { change: ingestDeps.calendarChange, events: ingestDeps.calendarEvents } : undefined
  // A forwarded message is someone else's words: never a stack command. The sender must be him, not just the chat.
  const direct = (m: { forward_origin?: unknown; from?: { id: number } }): IngestDeps => ({ ...ingestDeps, allowStack: !m.forward_origin && m.from?.id === allowedChatId, source: 'telegram', forwarded: !!m.forward_origin })

  // Foreign chats are dropped before any handler runs: nothing stored, no reply.
  bot.use(async (ctx, next) => {
    if (ctx.chat?.id !== allowedChatId) return
    const cap = capture.getStore()
    if (!cap) return next()
    try { await next() } catch (e) { cap.error = e } // grammY's own catch would swallow it, and the app must know the tap failed
  })

  // A switched-off extra answers offReply to its commands and buttons: one table (BOT_COMMAND_FEATURE, BOT_BUTTON_FEATURE), checked here once.
  bot.use(async (ctx, next) => {
    const f = botFeature(ctx.message?.text, ctx.callbackQuery?.data)
    if (!f || featureOn(f)) return next()
    if (ctx.callbackQuery) await ctx.answerCallbackQuery()
    await ctx.reply(offReply(f))
  })

  const fetchTelegramFile = async (fileId: string) => {
    const f = await bot.api.getFile(fileId)
    return { f, bytes: await fetchFile(`https://api.telegram.org/file/bot${token}/${f.file_path}`) }
  }

  bot.command('today', async (ctx) => {
    const now = new Date().toISOString()
    const day = localDay(now)
    const m = laneMinutes(store.db, day)
    const xp = totalXp(store.db)
    const s = streak(store.db, day)
    const t = laneTargets(store.db)
    const lines = [
      ...(t.client > 0 ? [`Client ${m.client}/${t.client} min`] : []),
      ...(t.own > 0 ? [`Own ${m.own}/${t.own} min`] : []),
      `Life ${m.life} min`,
      `Open tasks: ${store.listTasks(undefined, 'open').length}`,
      `XP ${xp} · Level ${levelFor(xp)}`,
      `Streak: ${s.days} day${s.days === 1 ? '' : 's'} (${s.skipsLeftThisWeek} skip${s.skipsLeftThisWeek === 1 ? '' : 's'} left this week)`,
    ]
    if (s.freshStart) lines.push('Fresh start — new week.')
    await ctx.reply(lines.join('\n'))
  })

  // Starts a fun session and says when it ends; the refusal text when it can't start.
  const funReply = (minutes: number, say: (min: number, hhmm: string) => string): string => {
    const now = new Date().toISOString()
    try {
      const b = startFun(store.db, minutes, now)
      return say(b.plannedMin, londonWall(new Date(Date.parse(b.startedAt) + b.plannedMin * 60_000).toISOString()).slice(11))
    } catch (e) {
      if (e instanceof BlockRunning) return runningBlock(store.db)?.lane === 'fun' ? 'A fun session is already running' : e.message
      if (e instanceof FunExhausted) return e.message
      throw e
    }
  }
  bot.command('fun', async (ctx) => {
    const arg = ctx.match.trim()
    const minutes = arg === '' ? Math.floor(funLeft(store.db, localDay(new Date().toISOString()), new Date().toISOString())) : Number(arg)
    if (arg !== '' && !(Number.isInteger(minutes) && minutes >= 1 && minutes <= 480)) return void (await ctx.reply('Usage: /fun [minutes]'))
    await ctx.reply(funReply(minutes, (n, t) => `Fun on: ${n} min, ends ${t}.`))
  })
  bot.command('voice', async (ctx) => {
    const raw = ctx.match.trim()
    const arg = raw.toLowerCase()
    if (arg === '') {
      const state = `Voice replies are ${store.getSetting('voice', 'on')}.`
      const cur = deps.voices?.current()
      const name = cur ? await deps.voices!.list().then((l) => l.find((v) => v.id === cur)?.name, () => undefined) : undefined
      return void (await ctx.reply(name ? `${state} ${assistantName(store)}'s voice: ${name}.` : state))
    }
    if (arg === 'on' || arg === 'off') {
      store.setSetting('voice', arg)
      return void (await ctx.reply(`Voice replies ${arg}.`))
    }
    if (!deps.voices) return void (await ctx.reply("Voice list isn't available."))
    let list: Voice[]
    try { list = await deps.voices.list() } catch { return void (await ctx.reply("Couldn't load the voices.")) }
    const label = (v: Voice) => (v.about ? `${v.name}, ${v.about}` : v.name)
    if (arg === 'list') return void (await ctx.reply(list.map(label).join('\n') || "Couldn't load the voices."))
    // Two voices can share a name, so the full line from /voice list also picks one.
    const full = list.filter((v) => label(v).toLowerCase() === arg)
    const exact = full.length ? full : list.filter((v) => v.name.toLowerCase() === arg)
    const hits = exact.length ? exact : list.filter((v) => label(v).toLowerCase().startsWith(arg))
    if (hits.length !== 1) return void (await ctx.reply(`No single voice called "${raw}". /voice list shows them.`))
    store.setSetting('voice_id', hits[0].id)
    await ctx.reply(`Voice changed to ${hits[0].name}.`)
  })
  bot.callbackQuery(/^f\+:\d+$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    // A key from an earlier day's time's-up message must not start a session today.
    const from = store.db.prepare('SELECT started_at FROM blocks WHERE id = ?').get(Number(ctx.callbackQuery.data.slice(3))) as { started_at: string } | undefined
    const now = new Date().toISOString()
    if (from && localDay(from.started_at) !== localDay(now)) return void (await ctx.reply('That button is from an earlier day. Send /fun to start a new session.'))
    await ctx.reply(funReply(10, (n, t) => `+${n} min — ends ${t}.`))
  })
  bot.callbackQuery(/^f-:\d+$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    const now = new Date().toISOString()
    await ctx.reply(`Done. ${funLeft(store.db, localDay(now), now)} min left today.`)
  })

  // The 17:00 "Did these happen?" buttons: Done, Tomorrow, Drop (Drop only appears from the 3rd ask).
  bot.callbackQuery(/^(cd|ct|cx):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(chaseAnswer(store, ctx.match[1] as 'cd' | 'ct' | 'cx', Number(ctx.match[2])))
  })

  // The 2-hourly "what were you on?" check-in and the new-folder question (src/track.ts). Callback data stays well under 64 bytes.
  bot.callbackQuery(/^tk:(northwind|client|own|meeting|life):(\d{6}):(\d{4})$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(checkinAnswer(store.db, ctx.match[1], ctx.match[2], ctx.match[3], new Date().toISOString()))
  })
  bot.callbackQuery(/^tf:(northwind|client|own|skip):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(folderAnswer(store.db, ctx.match[1], Number(ctx.match[2])))
  })
  bot.callbackQuery(/^tp:(northwind|client|own|skip):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(pcAnswer(store.db, ctx.match[1], Number(ctx.match[2])))
  })

  // Morning card: "What did I miss?" after falling asleep to an audiobook.
  bot.callbackQuery(/^fm:(\d+):(\d+):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(missedRecap(store.db, Number(ctx.match[1]), Number(ctx.match[2]), Number(ctx.match[3])))
  })

  // New-release alert: Add to my list (Not started, from the asin the alert remembered).
  // "Allow from now on" under a paused laptop routine. Saves the rule and never presses anything.
  bot.callbackQuery(/^allow:(routine|button|app):(\d{1,9})$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (ctx.from?.id !== allowedChatId) return
    await ctx.reply(allowFromAsk(store.db, ctx.match[1] as 'routine' | 'button' | 'app', Number(ctx.match[2]), Date.now))
  })
  bot.callbackQuery(/^ra:(\w+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(addReleased(store.db, ctx.match[1], new Date().toISOString()))
  })

  // "Previously on" push: Not now mutes that book's pushes for 3 days.
  bot.callbackQuery(/^bn:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    muteBriefs(store, Number(ctx.match[1]), new Date().toISOString())
    await ctx.reply('Okay, no "previously on" for that book for 3 days.')
  })

  // Parcel and bill pushes from mail: Remind me / Ignore.
  bot.callbackQuery(/^(mr|mi):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    await ctx.reply(mailDateAnswer(store, ctx.match[1] as 'mr' | 'mi', Number(ctx.match[2])))
  })

  bot.command('find', async (ctx) => {
    const q = ctx.match.trim()
    if (!q) return void (await ctx.reply('Usage: /find <words>'))
    const now = new Date().toISOString()
    const hits = search(store.db, q, now, 5)
    await ctx.reply(hits.length ? hits.map((i) => `${localDay(i.at)} · ${i.kind} · ${i.title ?? i.text}`).join('\n') : 'Nothing found.')
  })

  // "/slop <link or text>", or reply "/slop" to any message (a shared link, a forwarded post).
  bot.command('slop', async (ctx) => {
    if (!deps.slop) return void (await ctx.reply("The slop check isn't set up."))
    const r = ctx.message?.reply_to_message
    const input = ctx.match.trim() || (r && 'text' in r ? r.text : undefined) || (r && 'caption' in r ? r.caption : undefined) || ''
    if (!input.trim()) return void (await ctx.reply('Usage: /slop <link or text>, or reply /slop to a message.'))
    try {
      await ctx.reply(slopReply(await deps.slop.check(input)), { link_preview_options: { is_disabled: true } })
    } catch (e) {
      await ctx.reply(e instanceof SlopInputError ? e.message : "Couldn't check that right now. Try again in a minute.")
    }
  })

  bot.command('reminders', async (ctx) => {
    const list = openReminders(store.db)
    await ctx.reply(list.length ? list.map((r) => `${whenLabel(r.dueAt)} · ${r.text}${r.repeat ? ` (${repeatLabel(r.repeat)})` : ''}${r.belowWater ? ' (only if behind on water)' : ''}`).join('\n') : 'No open reminders.')
  })

  bot.command('review', async (ctx) => {
    try {
      const r = await writeReview(store, ai, new Date().toISOString())
      const sent = await ctx.reply(r.text)
      markDelivered(store, new Date().toISOString()) // the reply time: generation can cross review_time
      store.saveReply(sent.message_id, [`review:${r.week}`])
    } catch {
      await ctx.reply("Couldn't write the review right now.")
    }
  })

  const replyDigest = async (ctx: any, d: { text: string; keys: { label: string; data: string }[] }) => {
    const kb = d.keys.length ? new InlineKeyboard() : undefined
    d.keys.forEach((k, i) => { if (i) kb!.row(); addKey(kb!, k.label, k.data) })
    const sent = await ctx.reply(d.text, kb ? { reply_markup: kb } : undefined)
    store.saveReply(sent.message_id, ['mail:digest'])
  }
  bot.command('books', async (ctx) => {
    const list = listBooks(store.db).filter((b) => b.status !== 'read')
    await ctx.reply(list.length ? list.map((b) => `• ${b.title}${b.author ? ` — ${b.author}` : ''}`).join('\n') : 'No books on your list.')
  })
  bot.command('dailies', async (ctx) => {
    const list = dailiesToday(store.db, new Date().toISOString())
    await ctx.reply(list.length ? list.map((d) => `${d.done ? '✅' : '⬜'} ${d.title}`).join('\n') : 'No dailies for today.')
  })
  // /russian: up to 5 cards a run, text only. A key carries the card id and the place in the run (ru:<n|s|m|g>:<id>:<k>).
  const RU_RUN = 5
  const soundsLine = (c: { ru: string; sounds?: string | null }) => { const s = soundsOf(c); return s ? `\nSounds like: ${s}` : '' }
  const ruSend = async (ctx: any, k: number) => {
    if (k >= RU_RUN) return void (await sendCapture(ctx, `That's 5 for now. Send /${lang().code === 'ru' ? 'russian' : 'learn'} for more.`, []))
    const now = new Date().toISOString()
    const n = ruNext(store.db, now)
    if (!n) {
      const deck = (store.db.prepare('SELECT COUNT(*) AS n FROM ru_cards WHERE suspended = 0').get() as { n: number }).n
      return void (await sendCapture(ctx, !deck ? `No ${lang().spoken} cards yet.` : k === 0 ? `Nothing due in ${lang().spoken} today.` : `Done for today. ${ruProgress(store.db, now).doneToday} cards.`, []))
    }
    const c = n.card
    const note = c.note ? `\n${c.note}` : ''
    if (n.mode === 'intro') return void (await sendCapture(ctx, `New · ${c.en}\n${c.ru}${soundsLine(c)}${note}\nHear it in the Hub app.`, [], [], [], [{ text: 'Next', data: `ru:n:${c.id}:${k}` }]))
    await sendCapture(ctx, c.kind === 'letter' ? `${c.en}\nWhat sound? Think of its word, then tap Show answer.` : `Say it in ${lang().spoken}:\n${c.en}`, [], [], [], [{ text: 'Show answer', data: `ru:s:${c.id}:${k}` }])
  }
  bot.command('russian', async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return
    await ruSend(ctx, 0)
  })
  bot.command('learn', async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return
    if (!currentLang(store.db)) return void (await sendCapture(ctx, PICK_LINE, []))
    await ruSend(ctx, 0)
  })
  bot.callbackQuery(/^ru:(n|s|m|g):(\d{1,9}):(\d)$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const [, act, idText, kText] = ctx.match
    const id = Number(idText), k = Number(kText)
    try {
      if (act === 's') {
        const c = store.db.prepare('SELECT en, ru, note, sounds FROM ru_cards WHERE id = ?').get(id) as { en: string; ru: string; note: string | null; sounds: string | null } | undefined
        if (!c) throw new RuError(404, 'no such card')
        return void (await sendCapture(ctx, `${c.ru}${soundsLine(c)}\n${c.en}${c.note ? `\n${c.note}` : ''}\nNo sound here. Open ${lang().spoken} in the Hub app to hear it.`, [], [], [], [{ text: 'Missed', data: `ru:m:${id}:${k}`, pair: true }, { text: 'Got it', data: `ru:g:${id}:${k}`, pair: true }]))
      }
      const now = new Date().toISOString()
      if (act === 'n') ruIntroduce(store.db, id, now)
      else ruReview(store.db, { cardId: id, grade: act === 'g' ? 'good' : 'again', surface: 'bot' }, now)
      await ruSend(ctx, k + 1)
    } catch (e) {
      if (!(e instanceof RuError)) throw e
      await sendCapture(ctx, 'That card is already done.', [])
    }
  })
  bot.command('mail', async (ctx) => {
    if (!deps.mail) return void (await ctx.reply("Mail isn't set up."))
    await replyDigest(ctx, deps.mail.digest(new Date().toISOString(), true))
  })
  bot.callbackQuery(/^md:(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!deps.mail) return void (await ctx.reply("Mail isn't set up."))
    await ctx.reply('Drafting… about 30 s')
    try {
      const r = await deps.mail.draft(Number(ctx.match[1]))
      await ctx.reply(`${r.text ? `${r.text}\n\n` : ''}Saved as a Gmail draft.`)
    } catch {
      await ctx.reply("Couldn't draft that — try again in the app.")
    }
  })

  // Keys under a watched sender's meeting email: Add to calendar / Free times / Draft reply. Open email is a link.
  bot.callbackQuery(/^mt:([afd]):(\d+)$/, async (ctx) => {
    await ctx.answerCallbackQuery()
    if (!deps.mail) return void (await ctx.reply("Mail isn't set up."))
    const id = Number(ctx.match[2])
    if (ctx.match[1] === 'a') return void (await ctx.reply(await deps.mail.meetingAdd(id)))
    if (ctx.match[1] === 'f') return void (await ctx.reply(await deps.mail.meetingFree(id)))
    await ctx.reply('Drafting… about 30 s')
    try {
      const r = await deps.mail.draft(id, await deps.mail.meetingInstruction(id))
      await ctx.reply(`${r.text ? `${r.text}\n\n` : ''}Saved as a Gmail draft.`)
    } catch {
      await ctx.reply("Couldn't draft that — try again in the app.")
    }
  })

  bot.command('done', async (ctx) => {
    const id = Number(ctx.match.trim())
    if (!Number.isInteger(id) || id <= 0) return void (await ctx.reply('Usage: /done <taskId>'))
    const task = store.listTasks().find((t) => t.id === id)
    if (!task) return void (await ctx.reply(`No task ${id}.`))
    if (task.status === 'done') return void (await ctx.reply(`Task ${id} is already done.`))
    if (task.status === 'dropped') return void (await ctx.reply(`Task ${id} was removed.`))
    const done = store.finishTask(id)
    await ctx.reply(`Done: "${done.title}" +10 XP${guessSuffix(store.db, done)}`)
  })

  // Entries created by the Hub reply that Robin is replying to (persisted, so it survives restarts).
  const replyTo = (ctx: any) => {
    const id = ctx.message.reply_to_message?.message_id
    const entries = id === undefined ? [] : resolveEntries(store, store.replyKeys(id))
    return entries.length ? entries : null
  }
  const replyMedia = (m?: { forward_origin?: unknown; from?: { id: number }; photo?: { file_unique_id: string }[] }) => {
    const photo = !m?.forward_origin && m?.from?.id === allowedChatId ? m.photo?.at(-1) : undefined
    return { replyToTelegramMessage: !!m, replyToTelegramPhoto: photo && `data/photos/${photo.file_unique_id}.jpg` }
  }
  const sendCapture = async (ctx: any, text: string, entryKeys: string[], proposals: ProposalRef[] = [], choices: ProposalRef[] = [], keys: TurnKey[] = []) => {
    const kb = proposals.length || choices.length || keys.length ? new InlineKeyboard() : undefined
    proposals.forEach((p, i) => { if (i) kb!.row(); kb!.text(p.label.slice(0, 60), `p:${p.id}`) })
    choices.forEach((p, i) => { if (i || proposals.length) kb!.row(); kb!.text(p.label.slice(0, 60), `sc:${p.id}`) })
    let pairs = 0 // pair keys (the Uber sizes) sit two to a row; every other key gets its own row
    keys.forEach((k, i) => { if ((i || proposals.length || choices.length) && !(k.pair && pairs % 2)) kb!.row(); if (k.pair) pairs++; kb!.text(k.text.slice(0, 60), k.data) })
    const sent = await ctx.reply(text, kb ? { reply_markup: kb } : undefined)
    if (entryKeys.length) store.saveReply(sent.message_id, entryKeys)
  }

  bot.on('message:text', async (ctx) => {
    if (ctx.message.text.startsWith('/')) return
    // A numbers-only reply to the morning "Pick 3" message pins those tasks; Claude isn't involved.
    const to = ctx.message.reply_to_message?.message_id
    const picked = to === undefined ? null : pickReply(store, store.replyKeys(to), ctx.message.text, new Date().toISOString())
    if (picked !== null) return void (await ctx.reply(picked))
    const r = await ingestText(store, ai, ctx.message.text, new Date().toISOString(), replyTo(ctx), { ...direct(ctx.message), ...replyMedia(ctx.message.reply_to_message) })
    await sendCapture(ctx, r.reply, r.entryKeys, r.proposals, r.choices, r.keys)
  })

  // A "Do it" button under an answer: nothing happens until it is tapped.
  bot.callbackQuery(/^p:(\d+)$/, async (ctx) => {
    const r = await runProposalAsync(store, Number(ctx.match[1]), new Date().toISOString(), deps.mail ?? undefined, calRunner)
    await ctx.answerCallbackQuery()
    const cap = capture.getStore()
    if (cap && r.status === 'failed') return void (cap.error = new Error(r.reply)) // app chat: /api/chat/key gives the button back so he can retry
    if (cap && 'entryKeys' in r) cap.entryKeys = r.entryKeys // the chat offers Undo from the turn; Telegram's comes from sendCapture
    await sendCapture(ctx, r.reply, 'entryKeys' in r ? r.entryKeys : [], 'proposals' in r ? r.proposals : [])
  })

  // /heaters: one line per heater, a button each to flip it, and All off. Only from him.
  bot.command('heaters', async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return
    try {
      const rows = await heater.status()
      const text = rows.map((h) => `${h.name}: ${h.on ? `on, set ${h.set}°` : 'off'}, room ${h.room}°`).join('\n')
      await sendCapture(ctx, text, [], [], [], [...rows.map((h) => ({ text: `${h.name}: turn ${h.on ? 'off' : 'on'}`, data: `ht:${h.on ? 'off' : 'on'}:${h.name}` })), { text: 'All off', data: 'ht:all' }])
    } catch {
      await ctx.reply("Couldn't reach the heaters. Try again in a minute.")
    }
  })

  // A heater button: only from him, and only a heater the cloud lists right now.
  bot.callbackQuery(/^ht:(?:(on|off):(.{1,40})|(all))$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    try {
      if (ctx.match[3]) return void (await sendCapture(ctx, heaterReply(await heater.set({ on: false })), []))
      const name = String(ctx.match[2])
      if (!(await heater.status()).some((h) => h.name === name)) return void (await sendCapture(ctx, "I don't know that heater any more.", []))
      await sendCapture(ctx, heaterReply(await heater.set({ name, on: ctx.match[1] === 'on' })), [])
    } catch {
      const cap = capture.getStore()
      if (cap) { cap.error = new Error('heater unavailable'); return }
      await sendCapture(ctx, "Couldn't reach the heaters. Try again in a minute.", [])
    }
  })

  // /music and /lights: the basic buttons. Colour, a named lamp and play-by-name go through a normal message.
  bot.command('music', async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return
    await sendCapture(ctx, 'Music', [], [], [], MUSIC_KEYS)
  })
  bot.command('lights', async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return
    await sendCapture(ctx, 'Lights', [], [], [], LIGHTS_KEYS)
  })

  // A music button: only from him. ⏯ and the volume steps read the player first, so they act on what is true now.
  bot.callbackQuery(/^mu:(toggle|next|vol-|vol\+)$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const k = ctx.match[1]
    if (k === 'next') return void (await sendCapture(ctx, (await spotify.command({ cmd: 'next' })).reply, []))
    let s: Awaited<ReturnType<Spotify['status']>>
    try { s = await spotify.status() } catch { return void (await sendCapture(ctx, "Couldn't reach Spotify. Try again.", [])) }
    if (!s.connected || k === 'toggle') return void (await sendCapture(ctx, (await spotify.command({ cmd: s.connected && s.playing ? 'pause' : 'play' })).reply, [])) // not connected: command says so
    if (!s.device) return void (await sendCapture(ctx, 'Open Spotify on a device first.', []))
    if (!s.device.supportsVolume || s.device.volume === null) return void (await sendCapture(ctx, 'Volume is set on the device.', []))
    await sendCapture(ctx, (await spotify.command({ cmd: 'volume', volume: Math.max(0, Math.min(100, s.device.volume + (k === 'vol+' ? 10 : -10))) })).reply, [])
  })

  // A lights button: only from him. All lamps on or off.
  bot.callbackQuery(/^lt:(on|off)$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    await sendCapture(ctx, (await govee.set({ on: ctx.match[1] === 'on' })).reply, [])
  })

  // An Uber basket choice (which item, which size): only from him. Adds to the basket; never pays.
  bot.callbackQuery(/^ub:([a-z0-9]{1,8}):(\d{1,2})$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const r = await basketPick(ctx.match[1], Number(ctx.match[2]), uber)
    await sendCapture(ctx, r.reply, [], [], [], r.keys)
  })

  // A "which room?" button under a hoover reply: only from him, and only a room the robot lists right now.
  bot.callbackQuery(/^hv:c:(\d{1,3}(?:,\d{1,3}){0,5})$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const ids = [...new Set(String(ctx.match[1]).split(',').map(Number))]
    try {
      const { rooms } = await hoover.state()
      const picked = ids.map((id) => rooms.find((r) => r.id === id))
      if (picked.some((r) => !r)) return void (await sendCapture(ctx, "I don't know that room any more.", []))
      await hoover.clean(ids)
      await sendCapture(ctx, `Cleaning ${picked.map((r) => r!.name).join(' and ')}.`, [])
    } catch (e) {
      const cap = capture.getStore()
      if (cap) { cap.error = new Error('hoover unavailable'); return } // the app puts the button back and says the tap failed
      await sendCapture(ctx, e instanceof HooverTrial ? HOOVER_TRIAL : "Couldn't reach the hoover. Try again in a minute.", [])
    }
  })

  // "Ordered" under a grocery-order screenshot: claims the order, answers at once, then saves label foods and kitchen items in the background (OFF is paced, so a big order takes minutes).
  bot.callbackQuery(/^go:y:(\d{1,9})$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const id = Number(ctx.match[1])
    const c = claimOrder(store.db, id, ['asked', 'advised'], 'adding')
    if ('reply' in c) return void (await sendCapture(ctx, c.reply, []))
    await sendCapture(ctx, addingLine(c.items.length), [])
    // exit(): the job outlives this tap, so it must not inherit the app-tap capture, which would swallow its Telegram send.
    const job = capture.exit(() => addOrder(store.db, id, deps.off?.fetch ?? fetch, new Date().toISOString(), deps.off)
      .then((r) => bot.push(addedLine(r)))
      .catch((e) => {
        console.error('grocery order failed', e instanceof Error ? e.message.slice(0, 80) : 'error')
        reopenOrder(store.db, id)
        return bot.push("Couldn't finish adding the order. Tap Ordered to try again.", [{ text: 'Ordered', data: `go:y:${id}` }])
      })
      .then(() => {}, (e) => console.error('grocery push failed', e instanceof Error ? e.message.slice(0, 80) : 'error')))
    ingestDeps.onBackground?.(job)
  })

  // "Not yet": swaps and three recipes from the basket and the kitchen. The order stays open for Ordered. If the model fails the claim is given back.
  bot.callbackQuery(/^go:n:(\d{1,9})$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    await ctx.answerCallbackQuery()
    const id = Number(ctx.match[1])
    const c = claimOrder(store.db, id, ['asked'], 'advised')
    if ('reply' in c) return void (await sendCapture(ctx, c.reply, []))
    try {
      const text = await ai.groceryAdvice({ items: c.items.map((i) => ({ name: i.name, count: i.count, pack: i.pack })), kitchen: kitchenList(store.db).map((k) => ({ item: k.item, qty: k.qty })), proteinTarget: proteinTarget(store.db), kcalTarget: kcalTarget(store.db, new Date().toISOString())?.target ?? null })
      await sendCapture(ctx, text, [])
    } catch (e) {
      console.error('grocery advice failed', e instanceof Error ? e.message.slice(0, 80) : 'error')
      reopenOrder(store.db, id)
      const cap = capture.getStore()
      if (cap) { cap.error = new Error('grocery advice failed'); return } // the app puts the button back
      await sendCapture(ctx, "Couldn't work that out just now. Tap Not yet again.", [])
    }
  })

  // A "which session?" button: only from him, runs once, then does what the button said. Marked done only once handed off, so a failure leaves it tappable.
  bot.callbackQuery(/^sc:(\d+)$/, async (ctx) => {
    if (ctx.from?.id !== allowedChatId) return void (await ctx.answerCallbackQuery())
    const now = new Date().toISOString()
    const id = Number(ctx.match[1])
    const r = claimSessionChoice(store, id, now)
    await ctx.answerCallbackQuery()
    if (r.status !== 'ok') return void (await sendCapture(ctx, r.reply, []))
    const { pick, text, project, at, originalText, productResearch, research } = r.choice
    if (!ingestDeps.stack) return void (await sendCapture(ctx, STACK_OFF, []))
    const d: StackDeps = { store, ...ingestDeps.stack, researchKeywords: ai.researchKeywords }
    let marked = false, reply: string, keys: string[] = []
    try {
      const agents = pick.kind === 'running' ? await liveAgents(store, d.exec, now) : []
      if (!markSessionChoice(store, id, now)) return void (await sendCapture(ctx, ALREADY_DONE, []))
      marked = true
      const photos = recentPhotoPaths(store, at)
      if (pick.kind === 'new') {
        const s = startSession(d, { text, originalText, productResearch, research, project, isNew: false, at: now, photos })
        const cap = capture.getStore()
        if (cap) cap.entryKeys = s.entryKeys
        reply = s.reply; keys = s.entryKeys
      } else reply = tellCandidate(d, agents, pick, text, photos).reply
    } catch (e) {
      // Only the session work undoes the mark; a failed reply after it must not reopen a choice that already ran.
      if (marked) unmarkSessionChoice(store, id)
      console.error('session choice failed', e instanceof Error ? e.message : 'error')
      const cap = capture.getStore()
      if (cap) { cap.error = e; return } // the app puts the button back and says the tap failed
      reply = "Couldn't reach the sessions right now."
    }
    await sendCapture(ctx, reply, keys)
  })

  // Telegram sends an album as separate messages sharing media_group_id, the caption on one. Files are written at once;
  // the group is processed together once no piece has been downloading or arriving for albumMs.
  type Piece = { photo?: { jpeg: Buffer; photoPath: string }; video?: string; caption?: string }
  type Pending = { pieces: Piece[]; ctx: any; msg: Parameters<typeof direct>[0]; timer?: ReturnType<typeof setTimeout>; loading: number }
  const albums = new Map<string, Pending>()
  const flush = async (ctx: any, msg: Parameters<typeof direct>[0], pieces: Piece[]) => {
    const photos = pieces.flatMap((p) => (p.photo ? [p.photo] : []))
    const videos = pieces.flatMap((p) => (p.video ? [p.video] : []))
    const caption = pieces.map((p) => p.caption?.trim()).find((c) => !!c)
    if (!photos.length && !videos.length && !caption) return
    const r = await ingestMedia(store, ai, { photos, videos }, caption, new Date().toISOString(), direct(msg))
    await sendCapture(ctx, r.reply, r.entryKeys, r.proposals, r.choices, r.keys)
  }
  const take = async (ctx: any, groupId: string | undefined, load: () => Promise<Piece>) => {
    if (!groupId) return flush(ctx, ctx.message, [await load()])
    const pending: Pending = albums.get(groupId) ?? { pieces: [], ctx, msg: ctx.message, loading: 0 }
    albums.set(groupId, pending)
    clearTimeout(pending.timer)
    pending.loading++
    try {
      pending.pieces.push(await load())
    } finally {
      pending.loading--
      // shortcut: a restart inside the window loses that album's notes, caption and reply; the files are already on disk.
      if (!pending.loading) pending.timer = setTimeout(() => {
        albums.delete(groupId)
        flush(pending.ctx, pending.msg, pending.pieces).catch(async (e) => {
          console.error('album failed', e instanceof Error ? e.message : 'error')
          await pending.ctx.reply("Couldn't read those, they're saved.").catch(() => {})
        })
      }, albumMs)
    }
  }

  bot.on('message:photo', async (ctx) => {
    const largest = ctx.message.photo[ctx.message.photo.length - 1]
    await take(ctx, ctx.message.media_group_id, async () => {
      const { f, bytes } = await fetchTelegramFile(largest.file_id)
      mkdirSync(photosDir, { recursive: true })
      writeFileSync(join(photosDir, `${f.file_unique_id}.jpg`), bytes)
      return { photo: { jpeg: bytes, photoPath: `data/photos/${f.file_unique_id}.jpg` }, caption: ctx.message.caption }
    })
  })

  const TOO_BIG = "Telegram won't let me fetch videos over 20 MB, so I didn't get that one. Send a shorter clip."
  const saveVideo = (ctx: any, fileId: string, fileName: string | undefined) => take(ctx, ctx.message.media_group_id, async () => {
    const caption = ctx.message.caption as string | undefined
    try {
      const { f, bytes } = await fetchTelegramFile(fileId)
      const ext = /^\.[a-z0-9]{1,5}$/i.test(extname(fileName ?? '')) ? extname(fileName!).toLowerCase() : '.mp4'
      mkdirSync(videosDir, { recursive: true })
      writeFileSync(join(videosDir, `${f.file_unique_id}${ext}`), bytes)
      return { video: `data/videos/${f.file_unique_id}${ext}`, caption }
    } catch (e) {
      console.error('video download failed', e instanceof Error ? e.message : 'error')
      await ctx.reply(TOO_BIG)
      return { caption }
    }
  })
  bot.on('message:video', (ctx) => saveVideo(ctx, ctx.message.video.file_id, ctx.message.video.file_name))
  // A pdf, Word or text file: saved, read, summarised. Anything else gets the same refusal the app gives.
  const saveDocument = async (ctx: any) => {
    const d = ctx.message.document as { file_id: string; file_name?: string }
    const name = d.file_name ?? 'document'
    if (!DOC_EXT.includes(extname(name).toLowerCase())) return void (await ctx.reply(DOC_REFUSAL))
    let bytes: Buffer
    try {
      bytes = (await fetchTelegramFile(d.file_id)).bytes
    } catch (e) {
      console.error('document download failed', e instanceof Error ? e.message : 'error')
      return void (await ctx.reply(TOO_BIG.replace('videos', 'files').replace('shorter clip', 'smaller one')))
    }
    const ok = checkDoc(name, bytes)
    if (!ok.ok) return void (await ctx.reply(ok.error))
    const path = saveDoc(docsRoot, 'tg', ok.ext, bytes)
    const text = await docText(join(docsRoot, path), ok.ext)
    const r = await ingestDoc(store, ai, { path, name, text }, ctx.message.caption, new Date().toISOString(), direct(ctx.message))
    await sendCapture(ctx, r.reply, r.entryKeys, r.proposals, r.choices, r.keys)
  }
  bot.on('message:document', (ctx) => (ctx.message.document.mime_type?.startsWith('video/') ? saveVideo(ctx, ctx.message.document.file_id, ctx.message.document.file_name) : saveDocument(ctx)))

  bot.on('message:voice', async (ctx) => {
    const at = new Date().toISOString()
    const { f, bytes } = await fetchTelegramFile(ctx.message.voice.file_id)
    mkdirSync(voicesDir, { recursive: true })
    const oggPath = join(voicesDir, `${f.file_unique_id}.ogg`)
    writeFileSync(oggPath, bytes)
    let transcript = ''
    const timer = startTimer(store.db, randomUUID(), 'telegram')
    try {
      transcript = await transcribe(oggPath)
    } catch {
      // handled below: the audio is kept and a note points at it
    }
    timer.mark('transcribe')
    if (!transcript) {
      timer.end()
      const note = untranscribedNote(store, oggPath, at)
      return void (await sendCapture(ctx, "Saved the voice note, but couldn't transcribe it.", [`log_${note.id}`]))
    }
    const r = await ingestText(store, ai, transcript, at, replyTo(ctx), { ...direct(ctx.message), timer, ...replyMedia(ctx.message.reply_to_message) })
    await sendCapture(ctx, `"${transcript}"\n${r.reply}`, r.entryKeys, r.proposals, r.choices, r.keys)
    // Best-effort spoken version after the text, NOT awaited: grammY handles updates one at a time,
    // so a slow speak/TTS/send must not hold up the next message. Any failure leaves the text reply as it is.
    if (deps.tts && store.getSetting('voice', 'on') === 'on') {
      const tts = deps.tts
      const noteId = ctx.message.message_id
      voiceJob = (async () => {
        try {
          const line = normalizeSpoken(await ai.speak({ heard: transcript, reply: r.reply, now: londonNow(at) }))
          const audio = line && await tts.say(line, at)
          // Threaded under the note it answers: two notes' voices can finish out of order.
          if (!audio) return
          try { await bot.api.sendVoice(allowedChatId, new InputFile(audio, 'reply.ogg'), { reply_parameters: { message_id: noteId } }) }
          catch (e) { console.error('voice reply failed', e instanceof Error ? e.message : 'error') }
          // The same clip, never a second TTS call; its own failure must not undo the voice message.
          if (deps.pushVoice) try { await deps.pushVoice(line.replace(/\[[a-z ]+\]\s*/gi, '').trim(), audio) } catch (e) { console.error('voice push failed', e instanceof Error ? e.message : 'error') }
        } catch (e) {
          console.error('voice reply failed', e instanceof Error ? e.message : 'error')
        }
      })()
    }
  })

  bot.sendMessage = async (text, keys) => {
    if (localOnly) return 0
    if (deps.telegramOut?.() === false) return 0
    const kb = keys?.length ? new InlineKeyboard() : undefined
    keys?.forEach((k, i) => { if (i) kb!.row(); addKey(kb!, k.text, k.data) })
    return (await bot.api.sendMessage(allowedChatId, text, kb ? { reply_markup: kb } : undefined)).message_id
  }
  // Callers retry a failed send every tick. The chat turn happens once per message; only the failed send repeats (Telegram, or the alert when Telegram is off).
  // The first line is the key because a retry can rebuild the rest (the morning note).
  // shortcut: in memory, so a restart during an outage repeats one turn and alert; move to the db if that ever shows up.
  const unsent = new Map<string, { at: number; line: string | null }>()
  bot.push = async (text, keys, alert, line) => {
    const now = Date.now(), key = text.split('\n', 1)[0]
    for (const [k, u] of unsent) if (now - u.at >= PUSH_RETRY_MS) unsent.delete(k)
    const off = localOnly || deps.telegramOut?.() === false
    const first = !unsent.has(key)
    // Her line is written once, so a retry can't send a different joke.
    const said = first ? await line?.(text).catch(() => null) ?? null : unsent.get(key)!.line
    const body = said ? `${text}\n${said}` : text
    if (first) {
      const turn = addTurn(store.db, { at: new Date(now).toISOString(), source: 'push', who: 'lily', text: body, keys })
      if (off && turn === null) throw new Error('chat turn not saved') // nothing else holds the message: the caller retries
      unsent.set(key, { at: now, line: said })
      if (!off) void Promise.resolve(alert?.(body)).catch((e) => console.error('chat alert failed', e instanceof Error ? e.message : 'error'))
    }
    // With no Telegram, the alert accepted is what counts as sent. A throw retries only the alert, except a rate limit: the chat has it, and retrying every minute keeps ntfy refusing.
    if (off) try { await alert?.(body) } catch (e) { if (!(e instanceof Error && e.message === 'ntfy 429')) throw e; console.error('push alert rate-limited, left in the chat:', key.slice(0, 60)); unsent.delete(key); return 0 }
    const sent = await bot.sendMessage(body, keys)
    unsent.delete(key)
    return sent
  }
  bot.deliver = async (text, o) => {
    if (localOnly) return 0
    if (deps.telegramOut?.() === false) return 0
    const opts = o.link ? { reply_markup: new InlineKeyboard().url('Open', o.link) } : {}
    // Local checks can't know everything Telegram refuses (photo dimensions, a localhost button): each refusal falls back a step.
    const firstAccepted = async (tries: (() => Promise<{ message_id: number }>)[]) => {
      for (const t of tries.slice(0, -1)) {
        try { return (await t()).message_id } catch (e) { if (!(e instanceof GrammyError && e.error_code === 400)) throw e }
      }
      return (await tries[tries.length - 1]()).message_id
    }
    const body = o.link ? `${text}\n${o.link}` : text
    if (!o.file) return firstAccepted([() => bot.api.sendMessage(allowedChatId, body, opts), ...(o.link ? [() => bot.api.sendMessage(allowedChatId, body)] : [])])
    let caption = text
    if (text.length > 1024) { await bot.api.sendMessage(allowedChatId, text); caption = '' }
    const photo = /\.(png|jpe?g|webp)$/i.test(o.file) && statSync(o.file).size <= 10 * 1024 * 1024
    const file = o.file // a new InputFile each try: a failed upload has used up the stream
    return firstAccepted([
      ...(photo ? [() => bot.api.sendPhoto(allowedChatId, new InputFile(file), { caption, ...opts })] : []),
      () => bot.api.sendDocument(allowedChatId, new InputFile(file), { caption, ...opts }),
      ...(o.link ? [async () => { const m = await bot.api.sendDocument(allowedChatId, new InputFile(file), { caption }); await bot.api.sendMessage(allowedChatId, o.link!); return m }] : []),
    ])
  }
  return bot
}
