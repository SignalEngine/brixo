import { createLaptop, createLastSaid, localPeer } from './laptop.js'
import { startEchoCapture } from './echoCapture.js'
import { gameSync } from './game/sync.js'
import { azureScore } from './ruScore.js'
import { currentLang, lang, setLang } from './learnLang.js'
import { createLearnMaker, learnSetting, learnState, usageLimited } from './learnMake.js'
import { createVoiceTest, streamHear, type LearnVoice } from './learnVoice.js'
import { drawNextMemory } from './game/memories.js'
import { ensureSeasonIntro } from './game/seasons.js'
import { mkdirSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { aiDriver, checkAiDriver, createClaudeCliAi, normalizeSpoken, ownerSetting, runClaude, setOwner } from './ai.js'
import { createApi, type SayExtra } from './api.js'
import { addTurn, assistantName, recentTurns } from './turns.js'
import { randomUUID } from 'node:crypto'
import { startTimer } from './timing.js'
import { ingestPhoto, ingestText, talkLine, londonNow, resolveEntries, runDeviceAction, type IngestDeps, engineerTalk } from './ingest.js'
import { speakDeskLook } from './deskLook.js'
import { clipCap, clipVoice, createClipStore, deviceLines, SAVED_LINES } from './clips.js'
import { GAME_LINE_TEXTS, gameLineText, voiceWav } from './deskGameLines.js'
import { createPhraseTable, createPrepare, lampsChanged, normalise } from './instant.js'
import { createTalkJev, type Route } from './talk-jev.js'
import { backfillNotes } from './brain.js'
import { createHealthIngest } from './health.js'
import { loadToken } from './auth.js'
import { createAccess, createPairing, dataDirFor, startSetup } from './pairing.js'
import { doctor, phoneRow } from './doctor.js'
import { writeRunning } from './running.js'
import { Hono } from 'hono'
import { createPcIngest } from './pc.js'
import { FIRST_PULL_DAYS, PULL_DAYS, pullHealth } from './steps.js'
import { burnChangeTick } from './kcal.js'
import { GYM_EVERY_MS, gymSilenceTick, pullGym, saveGym } from './gym.js'
import { breakNotifier, tick } from './blocks.js'
import { createBot, parseTelegramConfig } from './bot.js'
import { codexEngine, draw, openaiEngine, picturesLeft } from './artDraw.js'
import { codexOnlyDraw, createPartJobs } from './partJobs.js'
import { haveCommand, runTurn } from './partRunner.js'
import { createArt } from './bookArt.js'
import { openDb } from './db.js'
import { createSlopCheck } from './slop.js'
import { buildMail, jevKey } from './mail/index.js'
import { sendEvening } from './evening.js'
import { calendarAddFor, calendarChangeFor, calendarTick } from './calendar.js'
import { createHoover } from './hoover.js'
import { createHeater, createSweep, sweepWanted } from './heater.js'
import { createGovee } from './govee.js'
import { createSpotify } from './spotify.js'
import { createUber } from './ubereats.js'
import { awakeTick, CALENDAR_SCOPE, createCalendar, createIdea, sendMorning, weighNudgeTick, type MorningDeps } from './morning.js'
import { buildAskTick } from './buildTime.js'
import { meetingSpans, trackTick } from './track.js'
import { chaseTick } from './chase.js'
import { mailDatesTick } from './mailDates.js'
import { winddownTick } from './winddown.js'
import { focusTick } from './focus.js'
import { reviewTick } from './review.js'
import { indexResearch } from './research.js'
import { fireDue, londonToUtc } from './reminders.js'
import { localDay } from './day.js'
import { forecastTick, weatherLine } from './weatherSay.js'
import { audibleTick } from './audible.js'
import { audibleLiveTick } from './audibleLive.js'
import { releaseTick } from './releases.js'
import { defaultBriefWriter, pushBriefs } from './briefs.js'
import { createCoverRunner, fetchCovers } from './covers.js'
import { behindOnWater, waterNudgeTick, waterToday, weatherTick } from './water.js'
import { peerUid, execReal, startSession } from './stack.js'
import { createSessionFallback } from './sessionQuota.js'
import { autoResearchTick } from './bookResearch.js'
import { CLAUDE_PROJECTS, refreshSessions } from './sessionInfo.js'
import { APP_URL } from './focus.js'
import { envGaps } from './envGaps.js'
import { NO_ADDRESS } from './appUrl.js'
import { startOwnerSocket } from './ownerSocket.js'
import { createStore } from './store.js'
import { createVoices } from './voices.js'
import { createAnnounce, createSay } from './announce.js'
import { ruNudgeTick } from './russianNudge.js'
import { chatUrl, createAppAlert, createNtfy, namedAlert, type NtfyPush } from './ntfy.js'
import { createDeskFirst, deskFirstTick } from './deskFirst.js'
import { createPhoneAlerts } from './phoneAlerts.js'
import { createTts, DEFAULT_DAILY_CHARS, VOICE_SAMPLE } from './tts.js'
import { deepgramWords, transcribe } from './voice.js'
import { createWakeCheck } from './wakeCheck.js'
import type { IncomingMessage } from 'node:http'
import { attachVoiceRelay } from './voiceRelay.js'
import { answerBubbleCard, bubbleTick, createBubbleComment } from './bubbles.js'
import { createDeskApi } from './deskApi.js'
import { kitchenAdd, kitchenList, kitchenRemoveByName } from './foods.js'
import { cookLook, createRecipeWriter, loadCook, loadCookState, recipeContext, saveCook } from './cooking.js'
import { cookFinish } from './cookEnd.js'
import { cookResearch, createCookAsk, createFoodCheck, createMissingAdapt, createMissingAsk } from './cookResearch.js'
import { fluxFile } from './micFlux.js'
import { calendarDayCard, cardFor, createPictureStore, createQuick, hooverCard, knownItem, menuAppCard, shopAddCard, type Card } from './deskCards.js'
import { createOnScreen } from './onScreen.js'
import { createRuAudio } from './russianClips.js'
import { createPicChecker, createRuStories, createStoryWriter } from './russianStories.js'
import { HUB_DIR } from './paths.js'
import { loadNounMap, seedBundledDeck, ruAddObject, ruIntroduce, ruNext, ruReview, ruShownPic } from './russian.js'
import { DRILL_KNOWN_GOOD, ruEar } from './russianDrill.js'
import { appendTalkLog, attachTalk, claudeModel, elevenVoice, joinShortReply, talkContext, TALK_MODEL } from './conversation.js'
import { moodInput, moodPrompt, VOICE_MOODS, type VoiceMood } from './voiceMood.js'
import { digestTick } from './digest.js'
import { createCallGate } from './partCall.js'
import { featureGate, signInCallback, stackAllowedBy, stackCallerAllowed, type StackCallers } from './api.js'
import { checkFeatures, featureOn } from './features.js'

try { checkAiDriver(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }
console.log('AI driver:', aiDriver())
try { checkFeatures(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }
const on = (id: Parameters<typeof featureOn>[0]) => featureOn(id, process.env) // read once at start: a features change restarts Hub
let telegramConfig: ReturnType<typeof parseTelegramConfig>
try { telegramConfig = parseTelegramConfig(process.env) } catch (e) { console.error((e as Error).message); process.exit(1) }

const dbPath = process.env.HUB_DB || 'data/hub.db' // an empty HUB_DB= counts as unset
mkdirSync(dirname(dbPath), { recursive: true, mode: 0o700 }) // a new data folder is private from the start; an existing one is not changed
const db = openDb(dbPath)
const bootLang = currentLang(db) // one language at a time (src/learnLang.ts); none until the owner picks one
setLang(bootLang?.code ?? null)
const voiceKey = !!process.env.ELEVENLABS_API_KEY // no voice key: nothing is recorded
const store = createStore(db)
setOwner(() => ownerSetting(db))
backfillNotes(db)

// Research index: now, then every 6 h. A failed pass is logged, never thrown.
const reindex = () => {
  try { console.log('research index', indexResearch(db)) } catch (e) { console.error('research index error', e) }
}
reindex()
setInterval(reindex, 6 * 3_600_000)

// Steps, sleep and vitals from the phone's MCP: now (15 days back), then every 30 min (2 days back). Quiet without a token; never logs it.
let pullDays = FIRST_PULL_DAYS
const healthPull = (): Promise<void> => !on('health') ? Promise.resolve() : pullHealth(db, new Date().toISOString(), fetch, process.env, pullDays)
  .then(() => { pullDays = PULL_DAYS })
  .catch((e) => console.error('health pull error', e instanceof Error ? e.message : 'failed'))
void healthPull()
setInterval(() => void healthPull(), 30 * 60_000)
const gymUser = process.env.LARKSPUR_LIFTS_USER_ID
const gymPull = (): Promise<void> => gymUser && on('gym') ? pullGym(gymUser, new Date().toISOString()).then((g) => saveGym(db, g), (e) => console.error('gym pull failed', e instanceof Error ? e.message : e)) : Promise.resolve()
void gymPull()
setInterval(gymPull, GYM_EVERY_MS)

const ai = createClaudeCliAi()
const sessionStack = { exec: execReal, fallback: createSessionFallback(execReal) }
const built = on('mail') ? buildMail(store, ai, process.env, undefined, (text, keys) => pushNamed('New email', text, keys)) : undefined // pushNamed is defined below; only called once a sync runs. ntfy gets only "New email", never the sender or subject
const mail = built?.mail
const missing = built?.missing ?? []
if (!mail && on('mail')) console.log(`mail off: ${missing.join(', ')} missing`)
const morningDeps: MorningDeps = { ai, idea: createIdea(), calendar: mail ? createCalendar({ token: () => mail.token(), hasScope: () => mail.status() === 'ok' && mail.scopes().includes(CALENDAR_SCOPE) }) : undefined }
const fkey = jevKey(process.env)
const slop = fkey ? createSlopCheck(fkey) : null
// Read at each call so a changed voice_id setting applies to the next line, on every surface.
const voiceId = () => store.getSetting('voice_id', process.env.ELEVENLABS_VOICE_ID ?? 'pFZP5JQG7iQjIQuC4Bku')
const voices = createVoices({ key: process.env.ELEVENLABS_API_KEY, current: voiceId })
const lastSaid = createLastSaid() // the last thing Brixo said, on any speech path: "done" re-runs a laptop job only after the switched-off line
const tts = createTts({
  key: process.env.ELEVENLABS_API_KEY, voiceId, model: process.env.ELEVENLABS_MODEL ?? 'eleven_v4_turbo',
  dailyChars: Number(process.env.VOICE_DAILY_CHARS ?? DEFAULT_DAILY_CHARS), db, onSay: lastSaid.said,
})
const ntfyOut = createNtfy({ topic: process.env.NTFY_TOPIC, url: process.env.NTFY_URL, token: process.env.NTFY_TOKEN })
// Alerts go to the Brixo app when a phone has turned them on, with ntfy as the fallback (src/phoneAlerts.ts). Spoken clips join them once headphones are ticked there.
const phone = createPhoneAlerts({ db, store, ntfy: ntfyOut, hasNtfy: !!process.env.NTFY_TOPIC, appUrl: APP_URL })
// Every sender goes through here: at the desk a text alert shows on Brixo's face first (src/deskFirst.ts).
const ntfy = createDeskFirst({ store, ntfy: phone, bubblesOn: () => store.getSetting('bubbles', 'on') !== 'off' })
const announceWith = (to: { push(p: NtfyPush): Promise<void> }) => createAnnounce({ ai, tts, ntfy: to, click: chatUrl(APP_URL), voiceOn: () => (!!process.env.NTFY_TOPIC || phone.clips()) && store.getSetting('voice', 'on') === 'on' }) // no topic and no ticked headphones = nowhere to play it, so spend no voice quota
const announce = announceWith(ntfy)
const ringAnnounce = announceWith(phone) // the end of a block or break rings at the desk too: a note on the face is silent
// shortcut: no Settings switch (Robin turned Telegram off for good on 2026-10-31); add one if he ever wants it back.
const telegramOut = () => store.getSetting('telegram_out', 'off') === 'on'
// Pictures: codex on his ChatGPT plan, the OpenAI API as fallback. Done notices go into the chat (with the picture), the phone alert and, when Telegram is on, Telegram.
const HUB_ROOT = fileURLToPath(new URL('..', import.meta.url))
const engines = { codex: codexEngine(), api: openaiEngine(process.env.OPENAI_API_KEY) }
// `o` is the engineer's: the phone may show shorter words and open the job; quiet = he is looking at it, so the chat only.
const notifyPicture = async (text: string, file?: string, o: { alert?: string; to?: string; quiet?: boolean } = {}) => {
  addTurn(db, { at: new Date().toISOString(), source: 'push', who: 'lily', text, ...(file ? { media: [{ kind: 'photo' as const, path: relative(HUB_ROOT, file), name: basename(file) }] } : {}) })
  if (o.quiet) return
  await Promise.resolve(chatAlert(o.alert ?? text, o.to)).catch((e) => console.error('art alert failed', e instanceof Error ? e.message : 'error'))
  if (telegramOut()) await bot.deliver(text, file ? { file } : {}).catch((e) => console.error('art telegram failed', e instanceof Error ? e.message : 'error'))
} // bot and chatAlert are defined below; this only runs once a job finishes
const art = createArt({ db, ai, engines, artDir: join(HUB_ROOT, 'data/art'), notify: notifyPicture, canDraw: () => haveCommand('codex') })
console.log(`art: ${art.failStale()} stale job(s) marked failed`)
const callGate = createCallGate({ store, now: () => new Date().toISOString(), cooking: () => !!loadCook(db, new Date().toISOString()) })
// The engineer's design jobs: idea pictures on Codex only (the paid OpenAI engine is never passed), laptop hand-off through the normal session start.
const partJobs = createPartJobs({
  store, run: runTurn, draw: codexOnlyDraw(db, engines.codex), notify: (text, file, job, o) => notifyPicture(text, file, { ...o, to: `?tile=engineer${job ? `&job=${job}` : ''}` }), now: () => new Date().toISOString(), canDraw: () => haveCommand('codex'),
  startSession: (o) => startSession({ store, ...sessionStack, send: (t) => bot.push(t), announce }, o),
  // He calls you back: the rules (partCall.ts), and the phone notice for a call nobody took (ringAlert is made below; this only runs later).
  canCall: (job) => callGate.canCall(job), callable: () => callGate.callable(), ping: (job, text) => ringAlert(text, `?tile=engineer&job=${job.id}`),
})
console.log(`engineer: ${partJobs.recover()} job(s) were half way when the Hub stopped`)
// Russian memory stories (src/russianStories.ts): claude writes them on the subscription only; pictures go through the shared daily cap.
const ruStories = createRuStories({ db, write: createStoryWriter(), check: createPicChecker(), draw: (prompt, out) => draw(db, engines, prompt, [], out, new Date().toISOString()), left: () => picturesLeft(db, new Date().toISOString()), dir: join(HUB_ROOT, 'data/russian/pics') })
const heater = createHeater()
const spotify = createSpotify() // one instance: the app's Connect and every command share its token and login state
const govee = createGovee()
const uber = createUber() // one client for the bot, the app and Talk
const bot = createBot(telegramConfig?.token ?? null, telegramConfig?.chatId ?? null, { partJobs, heater, spotify, govee, uber, store, ai, art, engines, transcribe, tts, mail, slop, stack: sessionStack, announce, telegramOut, voices: { list: () => voices.list(), current: voiceId }, pushVoice: (message, audio) => ntfy.push({ message, audio }) })
bot.catch((e) => console.error('bot error', e.error))
if (telegramConfig) void bot.start({ onStart: (me) => console.log(`bot @${me.username} polling`) })

const say = createSay({ ai, tts, voiceOn: () => store.getSetting('voice', 'on') === 'on' }) // needs no NTFY_TOPIC: it plays in the app
const hubPort = Number(process.env.HUB_PORT ?? 8790)
const stackCallers: StackCallers | undefined = process.env.HUB_OWNER_LOGIN ? { login: process.env.HUB_OWNER_LOGIN, ips: (process.env.HUB_STACK_IPS ?? '').split(',').map((x) => x.trim()).filter(Boolean) } : undefined
const tell = (text: string, o?: SayExtra) => (o ? bot.deliver(text, o) : bot.sendMessage(text))
// Everything she sends on her own: into the chat via bot.push, and (alerted) a text-only phone notification that opens it. Callers that already announce use plain bot.push.
const chatAlert = createAppAlert(ntfy, APP_URL)
const ringAlert = createAppAlert(phone, APP_URL) // a reminder he set for a time always rings: a note on the face is silent
// ntfy.sh is a third party: messages carrying mail, health, tasks or reflections only say what arrived. Reminders keep their words: that is their point.
// Her line goes after what code wrote. It stays out of the mail digest and the weekly review: the first is all untrusted, the second she wrote already. The call has no tools, and a push is never history for `understand`, so a stray title in an evening note can only make an odd line.
const lily = (text: string) => ai.line(text, londonNow(new Date().toISOString()))
const pushNamed = (name: string, text: string, keys?: { text: string; data: string }[], line?: typeof lily) => bot.push(text, keys, () => chatAlert(namedAlert(name)), line)
let lastActKeys: string[] = []
const covers = createCoverRunner(() => fetchCovers(db, fetch, new Date().toISOString(), 20, { root: HUB_ROOT }))
const ingestDeps: IngestDeps = { partJobs, art, engines, bookAdded: on('reading') ? covers.kick : undefined, refreshHealth: healthPull, refreshGym: gymPull, stack: { ...sessionStack, send: (t) => bot.push(t), announce }, calendarAdd: calendarAddFor(mail), calendarChange: calendarChangeFor(mail), calendarEvents: mail ? (a, b) => mail.events(a, b) : undefined, openMail: mail ? (at) => mail.openMail(at) : undefined, hoover: createHoover(), heater, spotify, govee, uber } // same sessions as the app's capture routes
// Brixo's laptop link. Safe on the shared deps: the action also needs confirmStack, which only the desk passes. No LAPTOP_KEY = every link refused.
const laptop = createLaptop({ db, tell: (t, keys) => void bot.push(t, keys).catch((e) => console.error('laptop tell failed', e)), key: () => process.env.LAPTOP_KEY, port: hubPort, peerLocal: (c: any) => localPeer(peerUid(c.env?.incoming?.socket?.remotePort, hubPort)) })
ingestDeps.laptop = laptop
if (on('laptop')) setInterval(() => void laptop.tick(new Date().toISOString()).catch(() => console.error('laptop routine tick failed')), 60_000) // its own guard: never waits on the 30 s tick chain
const heaterSweep = createSweep(heater, (t) => bot.push(t))
if (sweepWanted()) setInterval(() => void heaterSweep(), 10 * 60_000) // a heater left on past 3 h is switched off
if (sweepWanted()) void heaterSweep() // and once at startup, so a heater already on when Hub restarts starts its 3 h clock now
const talkModel = claudeModel(TALK_MODEL()) // built here: a settings save must reach it as soon as the server listens
// Pairing code for the desk routes (the rest of the access setup is below, where the token is loaded).
let pairedAccess: (c: any) => boolean = () => false
const app = createApi(db, { learn: { maker: () => learnMaker, voiceTest: () => learnVoiceTest(), hello: (say) => void recordHello(say), clip: (say) => ruAudio.wav(say), alerts: () => phone.ready() }, partJobs, deskAsked: callGate.asked, onOwnerChange: () => talkModel.drop?.(), russian: { has: (s) => ruAudio.has(s), wav: (s) => ruAudio.wav(s), topUp: () => { void ruAudio.topUp(); void ruStories.topUp() }, listen: process.env.DEEPGRAM_API_KEY ? (audio, mime, hint) => deepgramWords(audio, mime, process.env.DEEPGRAM_API_KEY!, fetch, hint, lang().stt) : undefined, score: process.env.AZURE_SPEECH_KEY ? (audio, ref) => azureScore(audio, ref, process.env.AZURE_SPEECH_KEY!, process.env.AZURE_SPEECH_REGION || 'uksouth', fetch, undefined, lang().azure ?? undefined) : undefined, stories: { picFile: (n) => ruStories.picFile(n), busy: (id) => ruStories.busy(id), renew: (id) => ruStories.renew(id), repicture: (id) => ruStories.repicture(id), capped: () => picturesLeft(db, new Date().toISOString()) <= 0 } } /* ruAudio is made below; this only runs on a request */, heater, spotify, govee, uber, ai, art, engines, bookAdded: covers.kick, refreshHealth: healthPull, refreshGym: gymPull, announce, say, voiceSample: (id: string) => tts.say(VOICE_SAMPLE, new Date().toISOString(), id), push: (t: string) => bot.push(t), voices: { list: () => voices.list(), current: voiceId }, stack: sessionStack, rootPeer: (c: any) => peerUid(c.env?.incoming?.socket?.remotePort, Number(process.env.HUB_PORT ?? 8790)) === 0, paired: (c: any) => pairedAccess(c), stackCallers, tell, appAlert: chatAlert, appAlertReady: () => phone.ready(), telegramOut, chatKey: (d) => bot.chatKey(d), pcKey: process.env.PC_KEY, laptopKey: process.env.LAPTOP_KEY, laptopOnline: () => laptop.online(), laptopCode: () => laptop.newSetupCode(), telegramSet: !!telegramConfig, transcribe, mail: mail ?? undefined, slop: slop ?? undefined })
// Gmail sign-in: his own devices only, like every /api route (start would otherwise reset a sign-in in progress).
// The sign-in redirect back from Google carries no code: with no HUB_OWNER_LOGIN only that GET passes, and it checks its own one-use state.
app.use('/oauth/*', async (c: any, next) => signInCallback(c.req.method, c.req.path, stackCallers) || stackAllowedBy((n) => c.req.header(n), peerUid(c.env?.incoming?.socket?.remotePort, hubPort) === 0, stackCallers, pairedAccess(c)) ? next() : c.text('Hub only works from your own phone or PC.', 403))
app.use('/oauth/*', featureGate) // Gmail sign-in is a mail door: off means off
app.use('/ingest/*', featureGate) // an extra that is off has no door here either (ROUTE_FEATURE)
app.use('/mcp/*', featureGate)
app.use('/laptop/*', featureGate) // setup and status for the Windows computer; the link itself is refused in laptop.attach
if (mail) app.route('/', mail.app)
app.route('/', createHealthIngest(db, process.env.HEALTH_KEY))
app.route('/', createPcIngest(db, process.env.PC_KEY))
// The desk robot's routes: his own phone only (the talk socket's rule), and only from the Hub page itself.
// A phone may also prove itself with the pairing code (Bearer or the hub_token cookie): "code OR your network". A token file that cannot be read stops the start.
const pairToken = loadToken(dataDirFor(process.env))
const access = createAccess(pairToken, (get, rootPeer) => stackCallerAllowed(get, rootPeer, stackCallers)) // the code is the other way in, so no owner login = code only
const rootPeerOf = (c: any) => peerUid(c.env?.incoming?.socket?.remotePort, hubPort) === 0
const headerOf = (c: any) => (n: string) => c.req.header(n)
pairedAccess = (c: any) => c.env?.ownerSocket === true || access.paired(headerOf(c)) // ownerSocket is set only by the private socket server (ownerSocket.ts), never by a header
const deskAllowed = (c: any) => access.desk(headerOf(c), rootPeerOf(c))
const deskEvents = mail ? (a: string, b: string) => mail.events(a, b) : undefined
const deskPictures = createPictureStore()
let talkSessions = 0 // open talk sockets; the talk lane raises and lowers it, and no bubble shows while one is open
// no mail or an unreadable diary = no bubbles, never an empty day
const bubbleDeps = { events: async () => (await deskEvents?.(new Date().toISOString(), new Date(Date.now() + 24 * 3_600_000).toISOString())) ?? null, talkOpen: () => talkSessions > 0, comment: createBubbleComment() }
setInterval(() => void bubbleTick(store, new Date().toISOString(), bubbleDeps).catch(() => console.error('bubble tick failed')), 2 * 60_000)
const deskScreen = createOnScreen() // what a menu tile put on the desk face
const writeRecipe = createRecipeWriter()
const cookAlert = () => void Promise.resolve(chatAlert(namedAlert('Dinner numbers'))).catch(() => {}) // her numbers are in the Hub app chat: one named alert, no text
const deskCardCache = new Map<string, { at: number; card: Card }>()
// One kitchen list and one adapt model for voice (talk cook deps) and the face taps (desk routes).
const cookKitchen = { list: () => kitchenList(db).map((k) => k.item), remove: (item: string) => void kitchenRemoveByName(db, item), add: (item: string) => void kitchenAdd(db, item, null, new Date().toISOString()) }
const missingAdapt = createMissingAdapt()
// Was his name in the sound that woke the phone? Without the "Brixo" hint nova-3 hears the name 1 time in 40; with it 57 in 60 (2026-12-25).
const wakeKey = process.env.DEEPGRAM_API_KEY
const wakeCheck = wakeKey ? createWakeCheck({ hear: async (wav) => (await deepgramWords(wav, 'audio/wav', wakeKey, fetch, ['Brixo'], 'en')).transcript }) : null
app.route('/', createDeskApi(store, { screen: deskScreen, cookKitchen, cookAdapt: missingAdapt, allowed: deskAllowed, gameLine: (id) => { const text = gameLineText(id); if (text) lastSaid.said(text); const pcm = text ? clips.pcm(text) : null; return pcm ? voiceWav(pcm) : null }, // clips is made below; this only runs on a request
   events: deskEvents, pictures: deskPictures, cookAlert, design: on('engineer') ? () => partJobs.deskDesign() : undefined, alerts: phone, testSay: (t) => tts.say(t, new Date().toISOString()), micTest: { dir: 'data/mictest', flux: process.env.DEEPGRAM_API_KEY ? (pcm) => fluxFile(pcm, { key: process.env.DEEPGRAM_API_KEY! }) : undefined }, wakeClips: { dir: 'data/wakeclips', audioDir: 'data/wakeaudio', onWake: wakeCheck?.clip } }))
app.route('/', laptop.app)
app.use('/*', serveStatic({ root: 'web/dist' }))

// Loopback only: tailscale serve is the single way in.
// The pairing routes (?token= on /, POST /api/health) go first: they must run ahead of the /api/* owner gates.
const root = new Hono()
root.route('/', createPairing({ db, token: pairToken }))
root.route('/', app)
const server = serve({ fetch: root.fetch, port: Number(process.env.HUB_PORT ?? 8790), hostname: '127.0.0.1' })
// What this process started with, for doctor's "Restart needed" row. Written once the port is ours, so a second copy cannot overwrite it.
server.once('listening', () => { try { writeRunning(dataDirFor(process.env), join(HUB_DIR, '.env')) } catch (e) { console.log('running.json not written:', (e as Error).message) } })
// The `hub` command's private socket (no HUB_OWNER_LOGIN, not Windows). A failure is one log line; the Hub carries on.
if (!process.env.HUB_OWNER_LOGIN) void startOwnerSocket({ dataDir: dataDirFor(process.env), fetch: (req, env) => root.fetch(req, env) }).catch((e) => console.log('hub command socket off:', (e as Error).message))
// Both sockets: owner only, the same rule as every /api route.
const socketAllowed = (req: IncomingMessage) => access.socket(req.headers, peerUid(req.socket.remotePort, hubPort) === 0)
// No APP_URL: say so once (never look it up here; `hub serve` saves it). Nothing is written and the Hub still starts.
if (!process.env.APP_URL) console.warn(NO_ADDRESS)
for (const g of envGaps(process.env)) console.warn(`${g.detail}. ${g.fix}`)
startSetup({ env: process.env, token: pairToken, rows: () => doctor({ dataDir: dataDirFor(process.env), dbFile: dbPath, port: hubPort, envFile: join(HUB_DIR, '.env') }), phone: () => phoneRow({ dataDir: dataDirFor(process.env), dbFile: dbPath }) }) // off unless HUB_SETUP=1
attachVoiceRelay(server, process.env, { allowed: socketAllowed })
laptop.attach(server)
phone.attach(server, { allowed: socketAllowed })
// Talk speed (docs/superpowers/specs/2026-11-15-lily-speed-design.md). `prepare` and `wake` go to attachTalk below: prepare runs before the talk model on every talk turn, wake once per session open.
const clips = createClipStore('data/clips', voiceId)
const rawVoice = elevenVoice({ key: process.env.ELEVENLABS_API_KEY, voiceId, model: process.env.ELEVENLABS_MODEL ?? 'eleven_v4_turbo' })
// Russian clips (src/russianClips.ts): their own store and voice setting, so the Russian voice can differ from the Hub voice.
const ruVoiceId = () => store.getSetting('ru_voice_id', '') || voiceId()
const ruClips = createClipStore('data/clips-ru', ruVoiceId)
const ruVoice = elevenVoice({ key: process.env.ELEVENLABS_API_KEY, voiceId: ruVoiceId, model: process.env.ELEVENLABS_MODEL ?? 'eleven_v4_turbo' })
const phrases = createPhraseTable(db)
const talkLog = appendTalkLog('data/talk-test.jsonl')
let lampNames: string[] = [], roomNames: string[] = []
let heaterNames: string[] = []
// One recording at a time: ElevenLabs refuses a few streams at once (429). record() skips saved lines, so a line that failed is tried again on the next refresh.
let recording: Promise<unknown> = Promise.resolve()
const saveClips = (lines: () => string[]) => (voiceKey ? (recording = recording.then(() => clips.record(rawVoice, lines())).catch(() => {})) : recording)
if (!voiceKey) console.log('Voice clips: waiting for ELEVENLABS_API_KEY')
/** Says so only when something was recorded or every line is there. */
const saveAndSay = (lines: string[], said: string) => {
  const had = lines.filter(clips.has).length
  void saveClips(() => lines).then(() => { const has = lines.filter(clips.has).length; if (has > had || has === lines.length) console.log(said) })
}
const ruAudio = createRuAudio({
  db, clips: ruClips, voice: ruVoice,
  reserve: (s) => tts.reserve(s, new Date().toISOString()), release: (s) => tts.release(s, new Date().toISOString()),
  serial: (job) => { recording = recording.then(job).catch(() => {}) },
  gate: () => voiceKey && store.getSetting('ru_voice_gate', '') === 'pass',
})
// "Learn languages" (src/learnMake.ts, learnVoice.ts): the lessons are written by the owner's own Claude login.
const oneClip = (say: string) => { const job = recording.then(() => ruClips.record(ruVoice, [say])); recording = job.catch(() => {}); return job }
const recordHello = (say: string) => (voiceKey ? oneClip(say).catch(() => console.error('hello clip failed')) : Promise.resolve())
const dgKey = process.env.DEEPGRAM_API_KEY
const learnVoiceTest = createVoiceTest({
  db,
  record: voiceKey ? oneClip : undefined,
  pcm: (say) => ruClips.pcm(say),
  listen: dgKey ? async (wav) => (await deepgramWords(wav, 'audio/wav', dgKey, fetch, [], lang().stt)).transcript : undefined,
  stream: dgKey ? (pcm) => streamHear(dgKey, pcm) : undefined,
})
const learnAlert = (kind: 'ready' | 'paused') => {
  if (!phone.ready()) return
  const message = kind === 'ready' ? `Your ${lang().spoken} lessons are ready.` : `Your ${lang().spoken} lessons are paused. Tap to see why.`
  void ntfy.push({ message, click: new URL('?tile=russian', APP_URL).href }).catch(() => console.error('learn alert failed'))
}
const maker = createLearnMaker({ db, nowIso: () => new Date().toISOString(), voice: learnVoiceTest, signedOut: () => learnAlert('paused'), importRussian: () => seedBundledDeck(db, join(HUB_DIR, 'russian/deck.tsv')) })
/** After a job: the alert, and the clips and stories of the new cards. A retry that fails again is silent. */
const after = (job: Promise<void>, paused: boolean) => {
  const was = learnState(db)?.state
  return job.then(() => {
    const now = learnState(db)?.state
    if (now === 'ready' && was !== 'ready') learnAlert('ready')
    else if (now === 'failed' && paused) learnAlert('paused')
    void ruAudio.topUp(); void ruStories.topUp()
  })
}
const learnMaker: typeof maker = { ...maker, start: () => after(maker.start(), true), retry: () => after(maker.retry(), false), resume: () => after(maker.resume(), true) }
if (on('language')) { // the stories need no voice key; ruAudio's own gate holds the recordings back without one
  setInterval(() => void (usageLimited(db) ? learnMaker.retry() : maker.topUp().then(() => ruAudio.topUp())).catch(() => console.error('learn hourly tick failed')), 60 * 60_000)
  setTimeout(() => void ruAudio.topUp(), 5000)
  setTimeout(() => void ruStories.topUp(), 15_000)
  setInterval(() => void ruStories.topUp(), 60 * 60_000) // cards met through the bot or Jarvis get their story within the hour
}
const refreshTalkNames = async () => {
  const lamps = on('lights') ? await govee.lamps().then((l) => l.map((x) => x.name)).catch(() => lampNames) : lampNames
  lampsChanged(lampNames, lamps, phrases)
  lampNames = lamps
  void saveClips(() => deviceLines(lampNames, heaterNames)) // only lines not saved yet: a new lamp or heater costs one short TTS line each
  if (on('heaters')) void heater.status().then((h) => { heaterNames = h.map((x) => x.name); void saveClips(() => deviceLines(lampNames, heaterNames)) }).catch(() => {}) // not awaited: a slow heater must not hold up the room names
  if (on('hoover')) roomNames = await ingestDeps.hoover!.state().then((s) => s.rooms.map((r) => r.name)).catch(() => roomNames)
}
const prepare = createPrepare({
  jev: createTalkJev(fkey, fetch), jevOn: !!fkey, lamps: () => lampNames, rooms: () => roomNames, phrases,
  run: (a) => runDeviceAction(a, { ...ingestDeps, allowStack: true, source: 'talk' }),
  laptopReady: () => laptop.ready(),
  laptopOnline: () => laptop.online(),
  log: (rec) => talkLog({ prepare: true, ...rec }),
  weather: (norm) => weatherLine(norm, store, new Date().toISOString()),
  quick: createQuick(store),
  // Fast lanes by words: a shopping add (the same shoppingAddFor as Telegram and the app; its keys are what "undo that" points at next, as after a slow-path action) and the calendar card for today or tomorrow.
  shopKnown: (item) => knownItem(store, item),
  shop: (items) => { const r = shopAddCard(store, items, new Date().toISOString()); lastActKeys = r.keys; return { card: r.card, line: r.line } },
  calendar: (day) => calendarDayCard(day, { events: deskEvents, now: new Date().toISOString() }),
})
// On wake: fresh lamp and room names, and connections opened to the three hosts (no body; a failure is ignored).
const wake = () => {
  void refreshTalkNames()
  for (const u of ['https://api.typesafe.ai', 'https://api.elevenlabs.io', 'https://openapi.api.govee.com']) void fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(3000) }).catch(() => {})
}
void refreshTalkNames()
// Saved confirm and opener lines, recorded once per voice in the background. ElevenLabs spend: about 25 short lines, only for lines not saved yet.
saveAndSay(SAVED_LINES, 'clips recorded')
// Jarvis's rock paper scissors lines, in his talk voice: 26 short lines, recorded once per voice, only the ones not saved yet.
saveAndSay(GAME_LINE_TEXTS, 'game lines recorded')

const voiceMoodNow = (): VoiceMood => { const v = store.getSetting('brixo_mood', 'normal'); return VOICE_MOODS.find((m) => m === v) ?? 'normal' }
const moodPromptNow = (mood = voiceMoodNow()): string => {
  try { return moodPrompt(mood, store.moodExtras(mood, new Date().toISOString()), Math.random, currentLang(db)?.code === 'ru') }
  catch (e) { console.error('mood prompt extras failed', e instanceof Error ? e.message : 'error'); return moodPrompt(mood, {}, Math.random, currentLang(db)?.code === 'ru') }
}
const saveMoodLine = (mood: VoiceMood, text: string, at: string) => {
  try { store.addMoodLine(mood, text, at) }
  catch (e) { console.error('mood line not stored', e instanceof Error ? e.message : 'error') }
}

attachTalk(server, {
  wakeNamed: wakeCheck?.named,
  env: process.env,
  echoCapture: () => startEchoCapture('data/echo-capture', store.getSetting('echo_capture_until', '')),
  allowed: socketAllowed,
  name: () => assistantName(store),
  model: talkModel, modelName: TALK_MODEL(),
  prepare, wake,
  bubble: (answer) => answerBubbleCard(store, answer, new Date().toISOString()), // a bare yes / no with a bubble on the desk
  session: (open) => { talkSessions = Math.max(0, talkSessions + (open ? 1 : -1)) }, // the bubble tick waits while a talk session is open
  // Desk quiet mode ("Jarvis, quiet mode" / "talk mode"): a setting, so it survives a restart. Voice only: not in SETTING_DEFAULTS, so the app has no control for it.
  quiet: { get: () => store.getSetting('desk_quiet', 'off') === 'on', set: (on) => store.setSetting('desk_quiet', on ? 'on' : 'off') },
  // His voice mood ("be grumpy" / "back to normal", or the app's Settings): an unknown saved value reads as normal.
  voiceMood: { get: voiceMoodNow, set: (m) => store.setSetting('brixo_mood', m) },
  moodText: (m) => moodPromptNow(m),
  moodSaid: (m, text) => saveMoodLine(m, text, new Date().toISOString()),
  // Desk cooking mode: the recipe is saved in settings; the model writes it once, with his kitchen list and day targets.
  // look: "what's this" while cooking. The photo goes to ai.readLabel only: it is never written to disk and never reaches ingestPhoto, so a pack shown while cooking is not a meal.
  cook: { get: () => loadCook(db, new Date().toISOString()), state: () => loadCookState(db, new Date().toISOString()), set: (c) => saveCook(db, c), write: (dish, people) => writeRecipe(dish, people, recipeContext(db, new Date().toISOString())),
    started: (c) => void cookResearch(db, { run: runClaude, fetch, dir: 'data/cook', now: () => new Date().toISOString() }, c.id).catch((e) => console.error('cook research failed', e instanceof Error ? e.message : 'error')),
    food: createFoodCheck(), ask: createCookAsk(db, runClaude, () => new Date().toISOString()),
    missingAsk: createMissingAsk(), missingAdapt,
    kitchen: cookKitchen,
    finish: () => { const r = cookFinish(store, new Date().toISOString()); if (r.her) cookAlert(); return r },
    look: (jpeg) => cookLook(db, (j, items) => ai.readLabel(j, items), jpeg, () => new Date().toISOString()) },
  voice: clipVoice(clipVoice(rawVoice, clips), ruClips), // saved Russian clips play from disk, free
  cap: clipCap(clipCap({ reserve: (text) => tts.reserve(text, new Date().toISOString()), release: (text) => tts.release(text, new Date().toISOString()), force: (text) => tts.force(text, new Date().toISOString()) }, clips), ruClips),
  // Jarvis's Russian drill and object game (src/russianDrill.ts): a second Deepgram stream for his Russian answers, only while the drill listens.
  russian: on('language') && process.env.DEEPGRAM_API_KEY ? {
    next: () => {
      const n = ruNext(db, new Date().toISOString(), { skipLetters: true })
      if (!n) return null
      if (!ruAudio.has(n.card.say)) { void ruAudio.topUp(); return null } // no clip yet: it is being made
      const pic = ruShownPic(db, n.card.id)
      const good = (db.prepare("SELECT COUNT(*) AS n FROM ru_reviews WHERE card_id = ? AND grade = 'good' AND retry = 0").get(n.card.id) as { n: number }).n
      return { mode: n.mode, card: { id: n.card.id, en: n.card.en, ru: n.card.ru, say: n.card.say, sounds: n.card.sounds, kind: n.card.kind, known: good >= DRILL_KNOWN_GOOD, pic: pic && ruStories.picFile(pic) ? `/api/russian/pic/${pic}` : null } }
    },
    introduced: (id) => ruIntroduce(db, id, new Date().toISOString()),
    grade: (id, ok, heard) => { ruReview(db, { cardId: id, grade: ok ? 'good' : 'again', surface: 'jarvis', heard }, new Date().toISOString()); void ruAudio.topUp() },
    ear: () => ruEar(process.env.DEEPGRAM_API_KEY!),
    mic: () => learnSetting<LearnVoice>(db, 'learn_voice')?.mic !== false,
    picked: () => currentLang(db) !== null,
    object: async (jpeg) => { // the photo is never written to disk
      const L = lang()
      const o = await ai.nameObject(jpeg, L)
      const c = o && ruAddObject(db, o, L.code === 'ru' ? loadNounMap() : new Map(), store.getSetting('ru_say_form', 'plain'), new Date().toISOString())
      if (!c) return null
      await ruAudio.ensure([c.say])
      return ruAudio.has(c.say) ? c : null
    },
  } : undefined,
  context: (heard) => talkContext(store, heard, new Date().toISOString()),
  laptopRecent: laptop.recent,
  laptopHalt: laptop.halt,
  lastSaid,
  // The socket gate is the stack-control caller rule, so allowStack is right here. Only his words reach ingestText, never the model's text.
  timer: () => startTimer(db, randomUUID(), 'talk'),
  act: async (words, confirm, prev, lilyLast, timer, afterActionsOff, askName, part) => {
    const at = new Date().toISOString()
    const said = joinShortReply(prev, words, lilyLast)
    // shortcut: only what the last spoken action made can be undone or stopped, as a Telegram reply would give it. "Stop that session" for an older one finds nothing; list sessions here if he trips on it.
    const r = await ingestText(store, ai, said, at, resolveEntries(store, lastActKeys), { ...ingestDeps, allowStack: true, confirmStack: confirm, nameStack: askName, part, afterActionsOff, originalSpokenText: words, source: 'talk' })
    // One device action that the device answered ok: after the second time the phrase runs from the table. Joined replies are not his phrase, so they are not learned.
    if (r.deviceRan && !prev) phrases.learn(normalise(words), r.deviceRan, true)
    lastActKeys = r.entryKeys // for the next action's undo or stop only; the desk card gets this action's own keys below
    timer?.mark('act_ingest')
    const line = talkLine(r)
    timer?.mark('act_speak') // kept so old dashboards still read the stage; now about 0 ms
    return { line, keys: r.entryKeys, ...(r.deviceFailed ? { failed: true as const } : {}), ...(r.untrusted ? { answered: true as const } : {}), ...(r.saveOnly ? { plain: true as const } : {}) } // untrusted: the reply holds an answer (or other text beyond what was saved)
  },
  // The Engineer tile and call-back: code only, the same owner-gated socket.
  engineer: (io) => engineerTalk(store, { ...ingestDeps, allowStack: true }, io),
  // Lily's lines are untrusted: they can repeat what a page or image said.
  record: (who, text) => addTurn(db, { at: new Date().toISOString(), source: 'talk', who, text, untrusted: who === 'lily' }),
  recent: () => recentTurns(db, new Date().toISOString()),
  log: appendTalkLog('data/talk-test.jsonl'),
  // Desk cards: built here from real rows and fixed sources, from his words and what the action saved.
  card: (q) => cardFor(store, q, { events: deskEvents, fetch, now: new Date().toISOString(), pictures: deskPictures, cache: deskCardCache }),
  hooverCard: () => hooverCard(ingestDeps.hoover!),
  menuCard: (a) => menuAppCard(store, a, { hoover: ingestDeps.hoover, events: deskEvents, fetch, now: new Date().toISOString(), pictures: deskPictures, cache: deskCardCache }),
  screen: deskScreen,
  // "What's this?": the one photo the phone took, with his own words as its caption, through the same path as a photo sent from the app.
  look: async (words, jpeg, timer) => {
    const at = new Date().toISOString()
    const path = `data/photos/talk-${Date.now()}-${randomUUID().slice(0, 8)}.jpg`
    mkdirSync('data/photos', { recursive: true })
    writeFileSync(path, jpeg)
    const r = await ingestPhoto(store, ai, jpeg, words, path, at, { ...ingestDeps, allowStack: true, source: 'talk' })
    lastActKeys = r.entryKeys
    timer?.mark('act_ingest')
    try {
      const mood = voiceMoodNow()
      const spoken = await speakDeskLook({ ai, words, result: r, now: at, ...moodInput(mood, moodPromptNow(mood)) })
      if (mood !== 'normal' && spoken.trim()) saveMoodLine(mood, spoken, at)
      return spoken
    } catch (e) { console.error('mood speech failed', e instanceof Error ? e.message : 'error'); return normalizeSpoken(r.reply) } finally { timer?.mark('act_speak') }
  },
})

// Session names and last-activity times for the Sessions card: now, then every 5 min. Detached; skipped while the previous run is still going.
let refreshing = false
const refreshNames = () => {
  if (refreshing) return
  refreshing = true
  refreshSessions({ store, ai, exec: execReal, now: new Date().toISOString(), notesDir: '../vault/Lily' })
    .catch((e) => console.error('session refresh error', e instanceof Error ? e.message : 'error'))
    .finally(() => { refreshing = false })
}
if (on('work')) {
  refreshNames()
  setInterval(refreshNames, 5 * 60_000)
}
if (on('reading')) {
  setTimeout(() => void covers.run(), 60_000) // covers: a minute after start, then hourly
  setInterval(() => void covers.run(), 3_600_000)
}

// Meetings with other people, from 00:00 London today up to now, every 10 min (the calendar read is its own call: the watch only looks forward).
let meetingAt = ''
function meetingTick(now: string): void {
  if (!mail || (meetingAt && Date.parse(now) - Date.parse(meetingAt) < 10 * 60_000)) return
  meetingAt = now
  mail.events(londonToUtc(localDay(now), '00:00'), now)
    .then((events) => { if (events) meetingSpans(db, events, now) })
    .catch((e) => console.error('meeting spans error', e instanceof Error ? e.message : 'error'))
}

// A call nobody took, and a done file nobody saved, reach the phone once (partJobs.ts).
const sweepCalls = () => void partJobs.sweepCalls().catch((e) => console.error('part call tick failed', e instanceof Error ? e.message : 'error'))
sweepCalls()
// One tick at a time: a slow Telegram send must not let the next tick resend the same break.
let ticking = false
setInterval(() => {
  deskFirstTick(store, new Date().toISOString(), phone).catch((e) => console.error('desk note tick failed', e instanceof Error ? e.message : 'error')) // own guard: a slow chain never delays a note
  phone.tick(new Date().toISOString()).catch((e) => console.error('phone alert tick failed', e instanceof Error ? e.message : 'error')) // own guard: the ntfy fallback never waits for the chain below
  sweepCalls()
  if (ticking) return
  ticking = true
  const now = new Date().toISOString()
  weatherTick(store, now, fetch).catch(() => {}) // detached: the forecast is fetched here, never in a request
  forecastTick(store, now, fetch).catch(() => {}) // detached: the hourly 7-day forecast a spoken weather question is answered from
  if (on('reading')) audibleTick(db, now).catch(() => {}) // detached: once a day, silent without a login
  // A book he starts (Reading, by tap, photo or sync) gets whole-book research once, like the Research tap.
  if (on('work') && on('reading')) autoResearchTick(store, now, (text) => startSession({ store, ...ingestDeps.stack! }, { text, project: 'brixo', isNew: false, at: now, photos: [] }))
  if (on('reading')) releaseTick(store, now, (text, keys) => pushNamed('New book', text, keys)).catch(() => {}) // detached: once a day, only with a login
  // Live listening position every 10 min (silent without a login); a session starting after 4 h away pushes "previously on". Voice on = the announce clip carries it, so plain bot.push for the chat/Telegram text.
  if (on('reading')) audibleLiveTick(db, now)
    .then((listens) => pushBriefs(store, listens, now, defaultBriefWriter, async (text, keys) => {
      const voiced = (!!process.env.NTFY_TOPIC || phone.clips()) && store.getSetting('voice', 'on') === 'on' && await announce({ heard: 'previously on', reply: text, nowIso: now }).then(() => true, () => false)
      if (voiced) await bot.push(text, keys); else await pushNamed('Previously on', text, keys) // a failed voice alert falls back to the named push, so a brief is never counted without reaching him
    }))
    .catch((e) => console.error('audible live error', e instanceof Error ? e.message : 'error'))
  if (mail) calendarTick({ store, events: mail.events, say: (text) => pushNamed('Calendar', text) }, now).catch((e) => console.error('calendar watch error', e instanceof Error ? e.message : 'error')) // detached: reads the diary every 10 min, 07:00-22:00
  // Hub's own work-hours tracking (src/track.ts): transcript scan + check-in questions; meetings from today's diary. Detached, never holds up the tick.
  if (on('work')) trackTick(db, now, CLAUDE_PROJECTS, (text, keys) => pushNamed('Check-in', text, keys)).catch((e) => console.error('track error', e instanceof Error ? e.message : 'error'))
  if (mail) meetingTick(now)
  mail?.syncTick(now) // fire-and-forget: a slow Gmail sync must not hold up breaks or reminders
  // The transcript scan is slow: detached like mail, never awaited in the tick chain.
  if (on('work')) buildAskTick(store, now, (text, keys, alert) => bot.push(text, keys, alert), announce).catch((e) => console.error('build ask error', e instanceof Error ? e.message : 'error'))
  ensureSeasonIntro(db, ai, now).catch(() => {}) // detached: Lily writes a new season's intro once
  if (on('language') && phone.ready()) ruNudgeTick(db, now, (p) => ntfy.push(p)).catch((e) => console.error('russian nudge error', e instanceof Error ? e.message : 'error')) // detached: practice reminders, 08:00-21:00 London
  try { gameSync(db, now) } catch (e) { console.error('game sync error', e instanceof Error ? e.message : 'error') } // passive game points; never holds up a break
  drawNextMemory(db, store, engines, notifyPicture, now).catch((e) => console.error('memory draw error', e instanceof Error ? e.message : 'error')) // detached; one picture at a time
  // Breaks and reminders run independently: a failed break send must not hold up a due reminder.
  tick(db, now, breakNotifier(db, now, (text, keys, alert) => bot.push(text, keys, alert, lily), ringAnnounce))
    .catch((e) => console.error('tick error', e))
    .then(() => fireDue(db, now, async (text, o) => void (await bot.push(text, undefined, o?.water ? chatAlert : ringAlert, o?.water ? undefined : lily)), (t) => store.addTask({ ...t, estMinutes: null, firstStep: null }), () => behindOnWater(waterToday(store, now))))
    .catch((e) => console.error('reminder error', e))
    .then(() => waterNudgeTick(store, now, (text) => pushNamed('Water', text)))
    .catch((e) => console.error('water nudge error', e))
    .then(() => on('gym') ? gymSilenceTick(db, now, (text) => pushNamed('Gym app', text)) : undefined)
    .catch((e) => console.error('gym silence error', e instanceof Error ? e.message : 'error'))
    .then(() => on('health') ? burnChangeTick(db, now, (text) => pushNamed('Calorie target', text)) : undefined)
    .catch((e) => console.error('burn change error', e instanceof Error ? e.message : 'error'))
    .then(() => focusTick(store, now, (text) => pushNamed('Morning focus', text, undefined, lily)))
    .catch((e) => console.error('focus error', e))
    .then(() => { awakeTick(store, now) }) // records his wake time for the day plan
    .then(() => on('health') ? weighNudgeTick(store, now, (text) => pushNamed('Weigh in', text)) : undefined)
    .catch((e) => console.error('weigh nudge error', e))
    .then(() => sendMorning(store, now, (text, keys) => pushNamed('Morning briefing', text, keys), morningDeps))
    .catch((e) => console.error('morning error', e instanceof Error ? e.message : 'error'))
    .then(() => sendEvening(store, now, (text) => pushNamed('Evening update', text, undefined, lily)))
    .catch((e) => console.error('evening error', e))
    .then(() => chaseTick(store, now, (text, keys) => pushNamed('Check-in', text, keys)))
    .catch((e) => console.error('chase error', e instanceof Error ? e.message : 'error'))
    .then(() => on('mail') ? mailDatesTick(store, now, (text, keys) => pushNamed('Mail dates', text, keys)) : undefined)
    .catch((e) => console.error('mail dates error', e instanceof Error ? e.message : 'error'))
    .then(() => on('health') ? winddownTick(store, now, (text) => pushNamed('Wind down', text)) : undefined)
    .catch((e) => console.error('wind-down error', e instanceof Error ? e.message : 'error'))
    .then(() => reviewTick(store, ai, now, (text) => pushNamed('Weekly review', text)))
    .catch((e) => console.error('review error', e))
    .then(() => digestTick(store, ai, now))
    .catch((e) => console.error('day digest error', e instanceof Error ? e.message : 'error'))
    .then(() => mail?.digestTick(now, (d) => pushNamed('Mail digest', d.text, d.keys.map((k) => ({ text: k.label, data: k.data })))))
    .catch((e) => console.error('mail digest error', e))
    .finally(() => { ticking = false })
}, 30_000)
