// `hub`: a small command over the Hub HTTP API, for Claude Code sessions. No DB access; titles and notes only ever travel as JSON bodies.
type Side = 'work' | 'life'

export type Parsed =
  | { cmd: 'today' }
  | { cmd: 'tasks'; side: Side | null }
  | { cmd: 'add'; title: string; side: Side; lane: 'client' | 'own' | null; guess: number | null; important: boolean }
  | { cmd: 'done' | 'drop'; id: number }
  | { cmd: 'note'; text: string; side: Side }
  | { cmd: 'remind'; text: string; at: string; side: Side }
  | { cmd: 'energy'; level: 'low' | 'ok' | 'high' }
  | { cmd: 'event'; title: string; date: string; time?: string; minutes?: number; notes?: string }
  | { cmd: 'say'; text: string; link?: string; file?: string; appOnly?: boolean }
  | { cmd: 'book-recaps'; bookId: number; file: string }
  | { cmd: 'book-research'; file: string }
  | { cmd: 'pair' | 'doctor' | 'serve' | 'install' | 'laptop' }
  | { cmd: 'config'; key: string; value: string }
  | { cmd: 'features'; mode?: 'on' | 'off'; id?: string }
  | { cmd: 'learn'; action: 'list' }
  | { cmd: 'learn'; action: 'status' }
  | { cmd: 'learn'; action: 'start'; language: string; level: string; reasons: string[]; letters?: string; note: string }
  | { cmd: 'help' }
  | { usage: string }

export const USAGE = `hub — talk to the Hub from a terminal
  hub today                                   one-screen summary
  hub tasks [work|life]                       open tasks        e.g. hub tasks work
  hub add "<title>" [--work client|own | --life] [--guess <min>] [--important]
                                              e.g. hub add "Send invoice" --work client --guess 15
  hub done <id>                               e.g. hub done 12
  hub drop <id>                               e.g. hub drop 12
  hub note "<text>" [--work | --life]         e.g. hub note "try the new pricing"
  hub remind "<text>" --at "YYYY-MM-DD HH:MM" [--work | --life]
                                              London time, e.g. hub remind "call mum" --at "2026-11-01 09:00"
  hub energy low|ok|high                      e.g. hub energy ok
  hub event "<title>" --date YYYY-MM-DD [--time HH:MM] [--minutes N] [--notes "..."]
                                              on the owner's Hub calendar (London time; no --time = all day; no invites)
                                              e.g. hub event "Dentist: 3pm" --date 2026-11-18
  hub say "<text>" [--link <url>] [--file <path>] [--app-only]
                                              into the owner's Hub chat, spoken on the phone; --link adds a link, --file sends an image/file
                                              --app-only: Hub chat + text-only phone alert, no voice; exits non-zero if the alert isn't accepted
                                              e.g. hub say "Research is done" --link https://claude.ai/artifact/x
  hub book-research <file.json>               import a whole-book research file (chapters, characters, places) for the book named inside it
  hub book-recaps <bookId> <file.json>        file chapter notes [{"chapter":3,"note":"..."}] for a book (research sessions); only chapters before his place, none that already have a note
  hub pair                                    show the pairing QR code and link for a phone (this computer only)
  hub doctor                                  check the Hub's setup, with a fix line for each problem
  hub config set <key> <value>                save a setting (a key from setup/questions.yaml) in the Hub's .env; the value is never printed
                                              e.g. hub config set DEEPGRAM_API_KEY <your key>
  hub features [on|off <id>]                  list the parts of Hub that are on, or switch one on or off (restarts Hub)
  hub learn                                   list the languages you can learn
  hub learn "<language>" [--level none|some] [--for travel,family,work,chat] [--letters yes|no] [--note "<text>"]
                                              make the lessons with your own AI, e.g. hub learn "French" --for travel
  hub learn status                            how the lessons are getting on
  hub laptop                                  connect your Windows computer (extra "laptop"): shows a short line and a one-use code
  hub install engineer    install the free tools the Engineer extra needs (Linux; may ask for your computer password)
  hub serve                                   let your phone reach the Hub over Tailscale (sets up 'tailscale serve', or prints the fix)
  hub help`

const bad = (msg: string) => ({ usage: msg })
const posInt = (s: string | undefined) => (s !== undefined && /^[1-9]\d*$/.test(s) ? Number(s) : null)
const AT = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/

const LEARN_USAGE = 'usage: hub learn ["<language>" [--level none|some] [--for travel,family,work,chat] [--letters yes|no] [--note "<text>"] | status]'
function parseLearn(rest: string[]): Parsed {
  if (!rest.length) return { cmd: 'learn', action: 'list' }
  if (rest.length === 1 && rest[0] === 'status') return { cmd: 'learn', action: 'status' }
  const [language, ...flags] = rest
  const o: Record<string, string> = {}
  for (let i = 0; i < flags.length; i += 2) {
    const k = flags[i].replace(/^--/, '')
    if (!['level', 'for', 'letters', 'note'].includes(k) || !flags[i].startsWith('--') || flags[i + 1] === undefined) return bad(LEARN_USAGE)
    o[k] = flags[i + 1]
  }
  const reasons = o.for === undefined ? ['chat'] : o.for.split(',').map((r) => r.trim())
  if (language.startsWith('--') || (o.level && o.level !== 'none' && o.level !== 'some') || (o.letters && o.letters !== 'yes' && o.letters !== 'no') || !reasons.every((r) => ['travel', 'family', 'work', 'chat'].includes(r))) return bad(LEARN_USAGE)
  return { cmd: 'learn', action: 'start', language, level: o.level ?? 'none', reasons, letters: o.letters, note: o.note ?? '' }
}

type ApiLearn = { language: string | null; languages: { code: string; name: string; letters: boolean }[]; state: string | null; made: number; why: string | null; sound: boolean; mic: boolean; note: string | null }
function formatLearn(s: ApiLearn): string {
  const name = s.languages.find((l) => l.code === s.language)?.name
  if (!name) return 'No language is picked yet. See the list: hub learn'
  return [`${name}: ${s.state}, ${s.made} cards.`, s.why, s.note].filter(Boolean).join('\n')
}

export async function learnCommand(out: (s: string) => void, err: (s: string) => void, p: Extract<Parsed, { cmd: 'learn' }>, call: <T>(method: string, path: string, body?: unknown) => Promise<T>): Promise<number> {
  try {
    const now = await call<ApiLearn>('GET', '/api/learn')
    if (p.action === 'status') { out(formatLearn(now)); return 0 }
    const names = now.languages.map((l) => l.name)
    if (p.action === 'list') { out(names.join('\n')); return 0 }
    const want = p.language.trim().toLowerCase()
    const L = now.languages.find((l) => l.code.toLowerCase() === want || l.name.toLowerCase() === want)
    if (!L) {
      const two = names.filter((n) => n.toLowerCase().startsWith(`${want} (`))
      err(two.length ? `Pick one:\n${two.join('\n')}` : `I can't teach that one yet. These work: ${names.join(', ')}.`)
      return 1
    }
    const s = await call<ApiLearn>('POST', '/api/learn/start', { code: L.code, level: p.level, reasons: p.reasons, letters: L.letters && p.letters !== 'no', note: p.note })
    out(`${formatLearn(s)}\nLook at it any time: hub learn status`)
    return 0
  } catch (e) { err((e as Error).message); return 1 }
}

export function parseArgs(argv: string[]): Parsed {
  const [cmd, ...rest] = argv
  if (cmd === undefined || cmd === 'help' || cmd === '--help' || cmd === '-h') return { cmd: 'help' }
  if (cmd === 'pair' || cmd === 'doctor' || cmd === 'serve' || cmd === 'laptop') return rest.length ? bad(`${cmd} takes no arguments`) : { cmd }
  if (cmd === 'install') return rest.length === 1 && rest[0] === 'engineer' ? { cmd: 'install' } : bad('usage: hub install engineer')
  if (cmd === 'config') return rest.length === 3 && rest[0] === 'set' ? { cmd: 'config', key: rest[1], value: rest[2] } : bad('usage: hub config set <key> <value>')
  if (cmd === 'features') return rest.length === 0 ? { cmd: 'features' } : rest.length === 2 && (rest[0] === 'on' || rest[0] === 'off') ? { cmd: 'features', mode: rest[0], id: rest[1] } : bad('usage: hub features [on|off <id>]')
  if (cmd === 'learn') return parseLearn(rest)
  if (cmd === 'today') return rest.length ? bad('today takes no arguments') : { cmd: 'today' }
  if (cmd === 'tasks') {
    if (rest.length > 1 || (rest[0] !== undefined && rest[0] !== 'work' && rest[0] !== 'life')) return bad('usage: hub tasks [work|life]')
    return { cmd: 'tasks', side: (rest[0] as Side | undefined) ?? null }
  }
  if (cmd === 'done' || cmd === 'drop') {
    const id = posInt(rest[0])
    return id === null || rest.length !== 1 ? bad(`usage: hub ${cmd} <id>  (id is a positive whole number)`) : { cmd, id }
  }
  if (cmd === 'energy') {
    const l = rest[0]
    return rest.length === 1 && (l === 'low' || l === 'ok' || l === 'high') ? { cmd: 'energy', level: l } : bad('usage: hub energy low|ok|high')
  }
  if (cmd === 'book-recaps') {
    const id = posInt(rest[0])
    return id === null || !rest[1] || rest.length !== 2 ? bad('usage: hub book-recaps <bookId> <file.json>') : { cmd: 'book-recaps', bookId: id, file: rest[1] }
  }
  if (cmd === 'book-research') return rest.length === 1 && rest[0] ? { cmd: 'book-research', file: rest[0] } : bad('usage: hub book-research <file.json>')
  if (cmd === 'say') {
    let text: string | undefined, link: string | undefined, file: string | undefined
    let appOnly = false
    let flagsDone = false // after "--" everything is text, so a sentence may start with "--"
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]
      if (a === '--' && !flagsDone) flagsDone = true
      else if (flagsDone) { if (text === undefined) text = a; else return bad(`unexpected argument ${a} (quote the text)`) }
      else if (a === '--app-only') appOnly = true
      else if (a === '--link' || a === '--file') {
        const v = rest[++i]
        if (v === undefined || !v.trim()) return bad(`${a} takes a value`)
        if (a === '--link') { if (link !== undefined) return bad('--link given twice'); link = v } else { if (file !== undefined) return bad('--file given twice (run hub say again for a second file)'); file = v }
      } else if (a.startsWith('--')) return bad(`unknown flag ${a}`)
      else if (text === undefined) text = a
      else return bad(`unexpected argument ${a} (quote the text)`)
    }
    if (!text?.trim()) return bad('usage: hub say "<text>" [--link <url>] [--file <path>] [--app-only]')
    return { cmd: 'say', text, ...(link ? { link } : {}), ...(file ? { file } : {}), ...(appOnly ? { appOnly } : {}) }
  }
  if (cmd === 'event') {
    const usage = 'usage: hub event "<title>" --date YYYY-MM-DD [--time HH:MM] [--minutes N] [--notes "..."]'
    let title: string | undefined, date: string | undefined, time: string | undefined, minutes: number | undefined, notes: string | undefined
    for (let i = 0; i < rest.length; i++) {
      const a = rest[i]
      if (a === '--date' || a === '--time' || a === '--minutes' || a === '--notes') {
        const v = rest[++i]
        if (v === undefined) return bad(`${a} takes a value`)
        if (a === '--date') { if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return bad('--date takes YYYY-MM-DD'); date = v }
        else if (a === '--time') { if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return bad('--time takes HH:MM'); time = v }
        else if (a === '--minutes') { const n = posInt(v); if (n === null || n > 1440) return bad('--minutes takes 1-1440'); minutes = n }
        else notes = v
      } else if (a.startsWith('--')) return bad(`unknown flag ${a}`)
      else if (title === undefined) title = a
      else return bad(`unexpected argument ${a} (quote the title)`)
    }
    if (!title?.trim() || !date) return bad(usage)
    if (minutes !== undefined && !time) return bad('--minutes needs --time (no --time = all day)')
    return { cmd: 'event', title, date, ...(time ? { time } : {}), ...(minutes ? { minutes } : {}), ...(notes ? { notes } : {}) }
  }
  if (cmd !== 'add' && cmd !== 'note' && cmd !== 'remind') return bad(`unknown command ${cmd}`)

  let text: string | undefined
  let side: Side | null = null
  let lane: 'client' | 'own' | null = null
  let guess: number | null = null
  let important = false
  let at: string | null = null
  let flagsDone = false // after "--" everything is text, so a title may start with "--"
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i]
    if (a === '--' && !flagsDone) flagsDone = true
    else if (flagsDone) { if (text === undefined) text = a; else return bad(`unexpected argument ${a} (quote the text)`) }
    else if (a === '--life') side = 'life'
    else if (a === '--work') {
      if (cmd !== 'add') { side = 'work'; continue }
      const l = rest[++i]
      if (l !== 'client' && l !== 'own') return bad('--work takes client or own')
      side = 'work'; lane = l
    } else if (a === '--guess' && cmd === 'add') {
      guess = posInt(rest[++i])
      if (guess === null) return bad('--guess takes whole minutes, 1 or more')
    } else if (a === '--important' && cmd === 'add') {
      important = true
    } else if (a === '--at' && cmd === 'remind') {
      at = rest[++i] ?? null
      if (at === null || !AT.test(at)) return bad('--at takes "YYYY-MM-DD HH:MM"')
    } else if (a.startsWith('--')) return bad(`unknown flag ${a}`)
    else if (text === undefined) text = a
    else return bad(`unexpected argument ${a} (quote the text)`)
  }
  if (!text?.trim()) return bad(`usage: hub ${cmd} "<text>"`)
  if (cmd === 'add') return { cmd, title: text, side: side ?? 'work', lane: side === 'life' ? null : lane ?? 'own', guess, important }
  if (cmd === 'note') return { cmd, text, side: side ?? 'life' }
  if (at === null) return bad('hub remind needs --at "YYYY-MM-DD HH:MM"')
  return { cmd, text, at, side: side ?? 'life' }
}

// ---- formatting (pure, from the API's JSON) ----
export interface ApiTask { id: number; title: string; side: Side; lane: 'client' | 'own' | null; estMinutes: number | null; pinned: boolean; parentId: number | null; parentTitle: string | null; important?: boolean }
export interface ApiReminder { text: string; at: string | null; repeat: string | null; repeatSpec: { time: string } | null }
export interface ApiToday {
  side: Side; lanes: { client: number; own: number }; targets: { client: number; own: number }; kcalToday: number
  kcalTarget?: { target: number } | null; energy: string | null; tasks: ApiTask[]; reminders: ApiReminder[]
}

const tag = (t: ApiTask) => (t.side === 'life' ? 'life' : t.lane ? `work/${t.lane}` : 'work')
const line = (t: ApiTask) => `${t.important ? '★ ' : ''}#${t.id} [${tag(t)}] ${t.title}${t.pinned ? ' (pinned)' : ''}${t.estMinutes ? ` ~${t.estMinutes}m` : ''}`

// The API hides a task that has open steps, so a step's parent shows as a header line (tagged like its steps).
export function formatTasks(tasks: ApiTask[]): string {
  const out: string[] = []
  const seen = new Set<number>()
  for (const t of tasks) {
    if (t.parentId === null) { out.push(line(t)); continue }
    if (!seen.has(t.parentId)) {
      seen.add(t.parentId)
      out.push(`#${t.parentId} [${tag(t)}] ${t.parentTitle ?? ''}`)
    }
    out.push(`  ${line(t)}`)
  }
  return out.length ? out.join('\n') : 'No open tasks.'
}

const when = (r: ApiReminder) => r.at ?? (r.repeat ? `${r.repeat} ${r.repeatSpec?.time ?? ''}`.trim() : '')
const nextThree = (side: string, rs: ApiReminder[]) => `  ${side}: ${rs.length ? rs.slice(0, 3).map((r) => `${when(r)} ${r.text}`).join('; ') : 'none'}`

export function formatToday(work: ApiToday, life: ApiToday): string {
  const pinned = [...work.tasks, ...life.tasks].filter((t) => t.pinned)
  return [
    `Work: client ${work.lanes.client}/${work.targets.client} min, own ${work.lanes.own}/${work.targets.own} min`,
    `Life: ${Math.round(life.kcalToday)} / ${life.kcalTarget ? life.kcalTarget.target : 'no target'} kcal`,
    `Energy: ${work.energy ?? 'not set'}`,
    'Pinned:', ...(pinned.length ? pinned.map((t) => `  ${line(t)}`) : ['  none']),
    'Next reminders:', nextThree('work', work.reminders), nextThree('life', life.reminders),
  ].join('\n')
}

// ---- running ----
const MARK = { ok: 'OK     ', warn: 'WARN   ', fail: 'FAIL   ', pending: 'PENDING' } as const

// pair and doctor read this computer's files, not the HTTP API. The Hub's own .env gives them the keys and data paths.
const HUB_ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)))
function localEnv(): NodeJS.ProcessEnv {
  const file = resolve(HUB_ROOT, '.env')
  if (process.env.HUB_ENV_FILE !== 'none' && existsSync(file)) try { process.loadEnvFile(file) } catch { /* an unreadable .env just means pending rows */ }
  return process.env
}

/** Prints the pairing QR and link. The token appears only here, in the terminal. */
export async function pair(out: (s: string) => void, err: (s: string) => void, env: NodeJS.ProcessEnv = localEnv(), lookup?: () => Promise<import('./tailscaleState.js').Tailscale>): Promise<number> {
  const { dataDirFor } = await import('./pairing.js')
  const { readToken } = await import('./auth.js')
  const { pairLink } = await import('./setupPage.js')
  const { tailscale, appUrlGap } = await import('./tailscaleState.js')
  const t = await (lookup ?? (() => tailscale(Number(env.HUB_PORT ?? 8790))))()
  if (t.state !== 'ok') { err(`No pairing link yet. ${t.problem}\nFix: ${t.fix}`); return 1 }
  const gap = appUrlGap(env, t)
  if (gap) { err(`No pairing link yet. ${gap}`); return 1 }
  let token: string | null = null
  try { token = readToken(dataDirFor(env)) } catch (e) { err((e as Error).message); return 1 }
  if (!token) { err('No pairing token yet. Fix: start the Hub once; the first start makes it.'); return 1 }
  const link = pairLink(t.url, token)
  const QRCode = (await import('qrcode')).default
  out(await QRCode.toString(link, { type: 'terminal', small: true }))
  out(`Your phone needs Tailscale on. Open the app, press "Scan QR" and point it at this code.\nOr paste this link:\n\n${link}\n\nAnyone with the code or the link can use your Hub. Share them with no one.\nAfter pairing, run: hub doctor`)
  return 0
}

export async function doctorCommand(out: (s: string) => void, env: NodeJS.ProcessEnv = localEnv(), envFile = env.HUB_ENV_FILE === 'none' ? undefined : resolve(HUB_ROOT, '.env')): Promise<number> {
  const { dataDirFor, dbFileFor } = await import('./pairing.js')
  const { doctor, exitCode, summary } = await import('./doctor.js')
  const rows = await doctor({ dataDir: dataDirFor(env), dbFile: dbFileFor(env), port: Number(env.HUB_PORT ?? 8790), env, envFile })
  for (const r of rows) out(`${MARK[r.status]} ${r.name}: ${r.detail}${r.fix && r.status !== 'ok' ? `\n        Fix: ${r.fix}` : ''}`)
  out(summary(rows))
  return exitCode(rows)
}

/** `hub serve`: the installer's Tailscale step. It prints advice, so it always exits 0. */
export async function serveCommand(out: (s: string) => void, env: NodeJS.ProcessEnv = localEnv(), apply?: (port: number) => Promise<string | { text: string; url?: string }>, envFile = resolve(HUB_ROOT, '.env'), restart: () => string = () => restartService(HUB_ROOT)): Promise<number> {
  const go = apply ?? (await import('./tailscaleState.js')).applyServeUrl
  const r = await go(Number(env.HUB_PORT ?? 8790))
  out(typeof r === 'string' ? r : r.text)
  // The links the Hub sends (reminders, mail, Spotify sign-in) need the address your phone uses. Never replace one the owner set.
  if (typeof r !== 'string' && r.url) {
    if (saveAppUrl(envFile, r.url)) {
      out('Saved APP_URL in .env (the Hub reads it when it starts).')
      if (!env.HUB_INSTALLING) out(restart()) // same as hub config: the running Hub reads .env only at start. The installer starts the Hub after this step.
    } else {
      const have = parseEnv(existsSync(envFile) ? readFileSync(envFile, 'utf8') : '').APP_URL ?? ''
      const origin = (u: string) => { try { return new URL(u).origin } catch { return null } }
      if (origin(have) !== origin(r.url)) out(`.env has APP_URL ${have}, but Tailscale reports ${r.url}.\nTo use the new one, remove the APP_URL line from .env and run: hub serve`)
    }
  }
  return 0
}

/** `hub config set`: writes the Hub's own .env, then restarts the installed service if it runs from this folder. Never prints the value. */
export async function configCommand(out: (s: string) => void, err: (s: string) => void, key: string, value: string, envFile = resolve(HUB_ROOT, '.env'), restart: () => string = () => restartService(HUB_ROOT)): Promise<number> {
  const notes: string[] = []
  const bad = setConfig(envFile, key, value, notes)
  if (bad) { err(bad); return 1 }
  out(`saved ${key}`)
  for (const n of notes) out(n)
  out(restart())
  const f = KEY_FEATURE[key]
  if (f && !featureOn(f, existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {})) out(`Saved. ${FEATURE_NAME[f]} is still switched off. Turn it on with: hub features on ${f}`)
  return 0
}

/** `hub features`: list, or switch one part on or off in the Hub's own .env. HUB_FEATURES missing = everything on. */
export function featuresCommand(out: (s: string) => void, err: (s: string) => void, mode?: 'on' | 'off', id?: string, envFile = resolve(HUB_ROOT, '.env'), restart: () => string = () => restartService(HUB_ROOT), notShipped: readonly Feature[] = NOT_SHIPPED): number {
  const env = existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}
  try { checkFeatures(env, notShipped) } catch (e) { err((e as Error).message); return 1 }
  const on = featuresOn(env, notShipped)
  if (!mode) { for (const f of shippedFeatures(notShipped)) out(`${f}  ${on.includes(f) ? 'on' : 'off'}  ${FEATURE_NAME[f]}`); return 0 }
  const want = (id ?? '').trim().toLowerCase()
  if (!(shippedFeatures(notShipped) as readonly string[]).includes(want)) { err(`unknown feature "${id}". Valid ids: ${shippedFeatures(notShipped).join(', ')}`); return 1 }
  const f = want as Feature
  if (on.includes(f) === (mode === 'on')) { out(`${FEATURE_NAME[f]} is already ${mode}`); return 0 }
  setFeaturesLine(envFile, shippedFeatures(notShipped).filter((x) => (x === f ? mode === 'on' : on.includes(x))))
  out(`${FEATURE_NAME[f]} is now ${mode}`)
  out(restart())
  return 0
}

// With no HUB_OWNER_LOGIN the Hub's owner is the pairing code, so this computer's own command sends it (read from the data folder the server uses).
// Never printed; unreadable = send none. With HUB_OWNER_LOGIN set the rule is the login and nothing new is sent.
// The code goes ONLY to this install's own Hub: loopback on HUB_PORT, or exactly the origin of an https APP_URL. Any other address gets none, and the file is not read.
export function hubBase(env: NodeJS.ProcessEnv = localEnv()): string { return env.HUB_URL ?? `http://127.0.0.1:${env.HUB_PORT ?? 8790}` }
export function isOwnHub(base: string, env: NodeJS.ProcessEnv): boolean {
  try {
    const u = new URL(base), port = u.port || (u.protocol === 'https:' ? '443' : '80')
    if (u.protocol === 'http:' && u.hostname === '127.0.0.1' && port === String(env.HUB_PORT ?? 8790)) return true
    const a = env.APP_URL ? new URL(env.APP_URL) : null
    return !!a && a.protocol === 'https:' && u.protocol === 'https:' && u.origin === a.origin
  } catch { return false }
}
/** The pairing code goes only over https to this install's own APP_URL origin (TLS proves the host). The loopback `hub` command uses the private socket and sends no code. */
export async function ownerHeadersAsync(env: NodeJS.ProcessEnv, base: string): Promise<Record<string, string>> {
  if (env.HUB_OWNER_LOGIN || !isOwnHub(base, env) || new URL(base).protocol !== 'https:') return {}
  let t: string | null = null
  try {
    const { dataDirFor } = await import('./pairing.js')
    const { readToken } = await import('./auth.js')
    t = readToken(dataDirFor(env))
  } catch { return {} }
  return t ? { authorization: `Bearer ${t}` } : {}
}

const HUB_DOWN = 'The Hub is not running. Start it, then run hub laptop again.'
const NO_LAPTOP_ADDRESS = 'Your Windows computer cannot reach this Hub yet. 1. Run: hub serve (it gives your Hub a private address that only your own Tailscale devices can open; it is not on the internet). 2. Run: hub laptop'

/** `hub laptop`: makes the link key once, then shows the short line and a one-use code. Never prints the key. */
export async function laptopCommand(out: (s: string) => void, err: (s: string) => void, env: NodeJS.ProcessEnv, askCode: () => Promise<{ code: string }>, envFile = resolve(HUB_ROOT, '.env'), restart: () => string = () => restartService(HUB_ROOT), wait: (ms: number) => Promise<unknown> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<number> {
  if (!featureOn('laptop', existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {})) { err('Turn it on first: hub features on laptop'); return 1 }
  const address = laptopAddress(env)
  if (!address) { out(NO_LAPTOP_ADDRESS); return 1 }
  let tries = 1
  if (!envIsSet(envFile, 'LAPTOP_KEY')) {
    setEnvLine(envFile, 'LAPTOP_KEY', `LAPTOP_KEY=${randomBytes(32).toString('base64url')}`)
    if (restart() !== RESTARTED) { err(HUB_DOWN); return 1 }
    tries = 40 // 20 s for the restarted Hub to open its socket
  }
  let code = ''
  while (!code) {
    try { code = (await askCode()).code } catch (e) {
      const why = (e as Error).message
      // 'not configured' = the running Hub started before the key was saved
      const refused = (e as { cause?: { code?: string } }).cause?.code === 'ECONNREFUSED' // fetch, with HUB_OWNER_LOGIN set
      if (!refused && !/^The Hub (is not running|did not answer)|^not configured$/.test(why)) { err(why); return 1 }
      if (--tries <= 0) { err(HUB_DOWN); return 1 }
      await wait(500)
    }
  }
  out(`On your Windows computer, press Start, type PowerShell, press Enter, then type this and press Enter:\nirm ${address}/laptop | iex\nIt asks for a code. Type:\n${code}\nThe code works once, for 10 minutes. Red text instead of a question? Check that Tailscale is on, on that computer.`)
  return 0
}

/** `hub install engineer`: the setup script asks, prints and explains by itself. */
export function installEngineer(out: (s: string) => void, err: (s: string) => void, spawn: (cmd: string, args: string[], o: { stdio: 'inherit' }) => { status: number | null } = spawnSync, envFile = resolve(HUB_ROOT, '.env'), platform: NodeJS.Platform = process.platform): number {
  if (platform !== 'linux') { err('Brixo Engineer needs Linux: Ubuntu 24.04 or newer, or Debian 13 or newer.'); return 1 }
  const code = spawn('bash', [resolve(HUB_ROOT, 'setup/engineer.sh')], { stdio: 'inherit' }).status ?? 1 // null: killed by a signal
  if (code === 0 && !featureOn('engineer', existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {})) out('Engineer is switched off in Brixo. To switch it on, run: hub features on engineer')
  return code
}

export async function run(argv: string[], base: string, out: (s: string) => void, err: (s: string) => void, env: NodeJS.ProcessEnv = localEnv()): Promise<number> {
  const p = parseArgs(argv)
  if ('usage' in p) { err(`${p.usage}\n\n${USAGE}`); return 2 }
  if (p.cmd === 'help') { out(USAGE); return 0 }
  if (p.cmd === 'pair') return pair(out, err)
  if (p.cmd === 'doctor') return doctorCommand(out)
  if (p.cmd === 'serve') return serveCommand(out)
  if (p.cmd === 'install') return installEngineer(out, err)
  if (p.cmd === 'features') return featuresCommand(out, err, p.mode, p.id)
  if (p.cmd === 'config') return configCommand(out, err, p.key, p.value)
  const call = async <T>(method: string, path: string, body?: unknown): Promise<T> => {
    const payload = body === undefined ? undefined : JSON.stringify(body)
    let ok: boolean, status: number, text: string
    if (!env.HUB_OWNER_LOGIN && new URL(base).protocol === 'http:' && isOwnHub(base, env)) { // this computer's own Hub: the private socket, no code
      const { dataDirFor } = await import('./pairing.js'), { socketCall } = await import('./ownerSocket.js')
      const r = await socketCall(dataDirFor(env), method, new URL(base).pathname.replace(/\/$/, '') + path, payload)
      ;({ status, text } = r); ok = status >= 200 && status < 300
    } else {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(await ownerHeadersAsync(env, base)) }, redirect: 'manual', body: payload })
      ;({ ok, status } = res); text = await res.text().catch(() => '')
    }
    let j: { error?: string } | null = null
    try { j = JSON.parse(text) } catch { /* not JSON */ }
    if (!ok) throw new Error(j?.error ?? `${path} ${status}`)
    return j as T
  }
  if (p.cmd === 'learn') return learnCommand(out, err, p, call)
  if (p.cmd === 'laptop') return laptopCommand(out, err, env, () => call<{ code: string }>('POST', '/api/laptop/setup-code', {}))
  const today = (side: Side) => call<ApiToday>('GET', `/api/today?side=${side}`)
  const find = async (id: number) => [...(await today('work')).tasks, ...(await today('life')).tasks].find((t) => t.id === id)
  try {
    switch (p.cmd) {
      case 'today': out(formatToday(await today('work'), await today('life'))); break
      case 'tasks': out(formatTasks((await Promise.all((p.side ? [p.side] : ['work', 'life'] as Side[]).map(today))).flatMap((t) => t.tasks))); break
      case 'add': {
        const t = await call<{ id: number; title: string }>('POST', '/api/tasks', { title: p.title, side: p.side, lane: p.lane, estMinutes: p.guess, ...(p.important ? { important: true } : {}) })
        out(`Added #${t.id}: ${t.title}`); break
      }
      case 'done': case 'drop': {
        const title = (await find(p.id))?.title
        const r = await call<{ title?: string }>('POST', `/api/tasks/${p.id}/${p.cmd}`)
        out(`${p.cmd === 'done' ? 'Done' : 'Dropped'}: ${r.title ?? title ?? `#${p.id}`}`); break
      }
      case 'note': await call('POST', '/api/logs', { kind: 'note', name: p.text, side: p.side }); out(`Noted (${p.side}).`); break
      case 'remind': await call('POST', '/api/reminders', { text: p.text, side: p.side, lane: null, kind: 'ping', at: p.at }); out(`Reminder set for ${p.at}: ${p.text}`); break
      case 'say': {
        const r = await call<{ alerted?: boolean }>('POST', '/api/say', { text: p.text, ...(p.link ? { link: p.link } : {}), ...(p.file ? { file: resolve(p.file) } : {}), ...(p.appOnly ? { appOnly: true } : {}) })
        out(r.alerted === false ? 'In the Hub chat, but the phone alert was refused: he was not pinged. Do not resend; tell him another way if it is urgent.' : p.appOnly ? 'Sent to the Hub app. Phone alert accepted.' : 'Sent to the Hub app. Voice queued.')
        break
      }
      case 'book-recaps': {
        let recaps: unknown
        try { recaps = JSON.parse(readFileSync(resolve(p.file), 'utf8')) } catch { throw new Error(`${p.file} is not readable JSON`) }
        if (!Array.isArray(recaps) || !recaps.every((r) => r && Number.isInteger(r.chapter) && typeof r.note === 'string')) throw new Error('the file must be a JSON list of {"chapter": number, "note": text}')
        const r = await call<{ added: number; title: string }>('POST', `/api/books/${p.bookId}/recaps`, { recaps })
        out(`Added ${r.added}`)
        break
      }
      case 'book-research': {
        let file: unknown
        try { file = JSON.parse(readFileSync(resolve(p.file), 'utf8')) } catch { throw new Error(`${p.file} is not readable JSON`) }
        const r = await call<{ title: string; chapters: number; characters: number; places: number }>('POST', '/api/book-research', file)
        out(`Book ${r.title}: ${r.chapters} chapters, ${r.characters} characters, ${r.places} places`)
        await call('POST', '/api/say', { text: `${r.title}: research is in (${r.chapters} chapters, ${r.characters} characters, ${r.places} places).`, quiet: true }).catch(() => out('(saved; the chat message did not send)'))
        break
      }
      case 'energy': await call('POST', '/api/energy', { level: p.level }); out(`Energy today: ${p.level}`); break
      case 'event': {
        const { cmd: _c, ...ev } = p
        const r = (await call('POST', '/api/events', ev)) as { calendar: string }
        out(r.calendar)
        if (r.calendar !== 'added') return 1
        break
      }
    }
    return 0
  } catch (e) {
    err((e as Error).message)
    return 1
  }
}

import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { spawnSync } from 'node:child_process'
import { laptopAddress, saveAppUrl } from './appUrl.js'
import { envIsSet, KEY_FEATURE, RESTARTED, restartService, setConfig, setEnvLine, setFeaturesLine } from './configKeys.js'
import { randomBytes } from 'node:crypto'
import { checkFeatures, FEATURE_NAME, featureOn, featuresOn, NOT_SHIPPED, shippedFeatures, type Feature } from './features.js'
import { existsSync, readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  run(process.argv.slice(2), hubBase(), console.log, console.error).then((c) => process.exit(c))
}
