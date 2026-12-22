import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { aiDriver } from './ai.js'
import { readToken } from './auth.js'
import { TALK_MODEL } from './conversation.js'
import { MIN_NODE } from './project.js'
import { appUrlGap, run, tailscale, type Run, type Tailscale } from './tailscaleState.js'
import { envGaps } from './envGaps.js'
import { orderPlace } from './home.js'
import { featureOn, featuresOn, type Feature } from './features.js'

export type Row = { name: string; status: 'ok' | 'warn' | 'fail' | 'pending'; detail: string; fix?: string }
export type DoctorDeps = {
  dataDir: string // holds the pairing token
  dbFile?: string // the Hub database, read-only; default: hub.db in dataDir
  port: number
  exec?: Run
  env?: Record<string, string | undefined>
  fetch?: typeof fetch
  node?: string
  now?: number
  tailscale?: () => Promise<Tailscale>
}

// The rows that belong to an extra (setup/extras.yaml names the same rows; a test keeps them equal). A row listed here shows only
// while one of its extras is on. A row not listed is core and always shows.
export const ROW_FEATURE: Readonly<Record<string, readonly Feature[]>> = {
  'Govee key': ['lights'], 'Azure key': ['language'], 'Hoover and heater tools': ['hoover', 'heaters'],
  'Mail address': ['mail'], 'Mail sorting key': ['mail'], 'Google sign-in': ['mail'],
  'Health link address': ['health'], 'Health link token': ['health'], 'Order place': ['takeaway'],
}
const extrasRow = (env: Record<string, string | undefined>): Row => ({ name: 'Extras on', status: 'ok', detail: env.HUB_FEATURES === undefined ? 'all (HUB_FEATURES not set)' : featuresOn(env).join(', ') || 'none' })

export const exitCode = (rows: Row[]): number => (rows.some((r) => r.status === 'fail') ? 1 : 0)
const setLine = (key: string) => `add ${key}=... to the Hub's .env`
const SILENCE = new URL('../assets/silence-500ms.wav', import.meta.url)
export const DEEPGRAM_PERMISSION = 'Give the Deepgram key the Member role.'
export const ELEVENLABS_PERMISSION = 'Give the ElevenLabs key the user_read and text-to-speech permissions.'
export const PHONE_FRESH_MS = 10 * 60_000

function setting(file: string, key: string): string {
  if (!existsSync(file)) return ''
  const db = new DatabaseSync(file, { readOnly: true })
  try { return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value ?? '' } catch { return '' } finally { db.close() }
}

export async function doctor(d: DoctorDeps): Promise<Row[]> {
  const env = d.env ?? process.env
  const get = d.fetch ?? fetch
  const limit = () => AbortSignal.timeout(15_000)
  const failed = (name: string, key: string, why: string): Row => ({ name, status: 'fail', detail: why, fix: setLine(key) })
  const pending = (name: string, key: string): Row => ({ name, status: 'pending', detail: 'not entered yet', fix: setLine(key) })
  const check = async (name: string, key: string, probe: () => Promise<Row>): Promise<Row> => {
    if (!env[key]) return pending(name, key)
    try { return await probe() } catch (e) {
      const status = (e as { status?: number }).status
      return failed(name, key, status ? `rejected (HTTP ${status})` : "couldn't reach the service")
    }
  }
  // 403 can mean a restricted key that still does the one job the Hub needs: try that job.
  const restricted = async (name: string, key: string, first: Response, job: () => Promise<Response>, line: string): Promise<Row> => {
    if (first.ok) return { name, status: 'ok', detail: 'works' }
    if (first.status === 403 && (await job()).ok) return { name, status: 'warn', detail: 'speech works, but the key is restricted', fix: line }
    return failed(name, key, `rejected (HTTP ${first.status})`)
  }

  const major = Number((d.node ?? process.versions.node).split('.')[0])
  const node: Row = major >= MIN_NODE
    ? { name: 'Node', status: 'ok', detail: `version ${major}` }
    : { name: 'Node', status: 'fail', detail: `version ${major} is too old`, fix: `Install Node ${MIN_NODE} or newer from https://nodejs.org` }

  let tokenFault = '' // a link, a foreign owner or damage: shown as the token row's fix
  let hasToken = false
  try { hasToken = readToken(d.dataDir) !== null } catch (e) { tokenFault = (e as Error).message }

  const readCapped = async (body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array> => {
    const out = new Uint8Array(max)
    let n = 0
    if (!body) return out.subarray(0, 0)
    const reader = body.getReader()
    while (n < max) {
      const { done, value } = await reader.read()
      if (done) break
      const take = value.subarray(0, max - n)
      out.set(take, n); n += take.length
    }
    await reader.cancel().catch(() => {})
    return out.subarray(0, n)
  }
  const hub = async (): Promise<Row> => {
    try {
      // The page itself, with no code: the token never goes to this port, and no desk card is used up.
      const r = await get(`http://127.0.0.1:${d.port}/`, { signal: limit() })
      if (r.ok && (r.headers.get('content-type') ?? '').startsWith('text/html')) {
        // Any HTML server answers "/": the Hub's own page names itself in its title (read at most 64 KB).
        const page = new TextDecoder().decode(await readCapped(r.body, 65_536))
        if (page.includes('<title>Life Hub</title>')) return { name: 'Hub', status: 'ok', detail: `running on port ${d.port}` }
        return { name: 'Hub', status: 'fail', detail: `port ${d.port} answered, but not with the Hub page`, fix: 'Stop whatever else uses the port, then start the Hub again.' }
      }
      return { name: 'Hub', status: 'fail', detail: `port ${d.port} answered HTTP ${r.status}`, fix: 'Stop whatever else uses the port, then start the Hub again.' }
    } catch {
      return { name: 'Hub', status: 'fail', detail: `nothing answers on port ${d.port}`, fix: 'Start the Hub (hub.service).' }
    }
  }

  // The Hub's AI runs on the Claude subscription (the claude CLI) or on an Anthropic API key.
  const ai = async (): Promise<Row[]> => {
    const keyed = aiDriver(env) === 'api_key'
    const r = await (d.exec ?? run)('claude', ['--version'])
    const install = 'Install Claude Code: curl -fsSL https://claude.ai/install.sh | bash'
    const row: Row = r.ok ? { name: 'Claude', status: 'ok', detail: keyed ? 'installed' : 'installed (login is checked on the first talk)' } : { name: 'Claude', status: 'fail', detail: 'the claude command did not run', fix: keyed ? install : `${install}, then log in: claude` }
    return keyed ? [row, await anthropic()] : [row]
  }
  const anthropic = () =>
    check('Anthropic key', 'ANTHROPIC_API_KEY', async () => {
      // The Hub has no Anthropic SDK: one plain request, 1 token.
      const r = await get('https://api.anthropic.com/v1/messages', {
        method: 'POST', headers: { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: env.TALK_MODEL || TALK_MODEL(), max_tokens: 1, messages: [{ role: 'user', content: 'hi' }] }), signal: limit(),
      })
      if (!r.ok) return failed('Anthropic key', 'ANTHROPIC_API_KEY', `rejected (HTTP ${r.status})`)
      return { name: 'Anthropic key', status: 'ok', detail: 'works' }
    })
  const keys = [
    ai(),
    check('Deepgram key', 'DEEPGRAM_API_KEY', async () => {
      const headers = { authorization: `Token ${env.DEEPGRAM_API_KEY}` }
      const first = await get('https://api.deepgram.com/v1/projects', { headers, signal: limit() })
      return restricted('Deepgram key', 'DEEPGRAM_API_KEY', first, () => get('https://api.deepgram.com/v1/listen?model=nova-3', {
        method: 'POST', headers: { ...headers, 'content-type': 'audio/wav' }, body: new Uint8Array(readFileSync(SILENCE)), signal: limit(),
      }), DEEPGRAM_PERMISSION)
    }),
    check('ElevenLabs key', 'ELEVENLABS_API_KEY', async () => {
      const headers = { 'xi-api-key': env.ELEVENLABS_API_KEY! }
      const first = await get('https://api.elevenlabs.io/v1/user', { headers, signal: limit() })
      const voice = env.ELEVENLABS_VOICE_ID || 'fBD19tfE58bkETeiwUoC'
      return restricted('ElevenLabs key', 'ELEVENLABS_API_KEY', first, () => get(`https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voice)}`, {
        method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify({ text: 'ok', model_id: env.ELEVENLABS_MODEL || 'eleven_v4_turbo' }), signal: limit(),
      }), ELEVENLABS_PERMISSION)
    }),
  ]
  // Azure is optional (pronunciation scores): a row once language is on or a key is entered.
  if (env.AZURE_SPEECH_KEY || featureOn('language', env)) keys.push(check('Azure key', 'AZURE_SPEECH_KEY', async () => {
    const region = env.AZURE_SPEECH_REGION || 'uksouth' // the same default as server.ts
    if (!/^[a-z0-9]+$/.test(region)) return failed('Azure key', 'AZURE_SPEECH_REGION', 'the region is missing or not a region name')
    const r = await get(`https://${region}.api.cognitive.microsoft.com/sts/v1.0/issueToken`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': env.AZURE_SPEECH_KEY! }, signal: limit() })
    return r.ok ? { name: 'Azure key', status: 'ok', detail: 'works' } : failed('Azure key', 'AZURE_SPEECH_KEY', `rejected (HTTP ${r.status})`)
  }))

  // Govee is optional (lamps): a row once lights is on or a key is entered. The key is never printed.
  if (env.GOVEE_API_KEY || featureOn('lights', env)) keys.push(check('Govee key', 'GOVEE_API_KEY', async () => {
    const r = await get('https://openapi.api.govee.com/router/api/v1/user/devices', { headers: { 'Govee-API-Key': env.GOVEE_API_KEY! }, redirect: 'error', signal: limit() })
    if (r.status === 429 || r.status >= 500) return failed('Govee key', 'GOVEE_API_KEY', `not checked: Govee is busy (HTTP ${r.status}). Try again later`)
    if (!r.ok) return failed('Govee key', 'GOVEE_API_KEY', `rejected (HTTP ${r.status})`)
    const j = (await r.json().catch(() => null)) as { code?: unknown; data?: unknown } | null // HTTP ok is not enough: Govee puts its refusal in the body
    if (!j || typeof j !== 'object' || Array.isArray(j)) return failed('Govee key', 'GOVEE_API_KEY', 'rejected (unreadable answer)')
    const code = typeof j.code === 'number' || typeof j.code === 'string' ? Number(j.code) : NaN
    if (code === 429 || code >= 500) return failed('Govee key', 'GOVEE_API_KEY', `not checked: Govee is busy (code ${code}). Try again later`)
    if ('code' in j && j.code !== 200 && j.code !== '200') return failed('Govee key', 'GOVEE_API_KEY', typeof j.code === 'number' && Number.isInteger(j.code) || typeof j.code === 'string' && /^\d+$/.test(j.code) ? `rejected (code ${j.code})` : 'rejected (unreadable answer)')
    if (!Array.isArray(j.data)) return failed('Govee key', 'GOVEE_API_KEY', 'Govee answered with no device list')
    return { name: 'Govee key', status: 'ok', detail: 'works' }
  }))

  const tokenRow: Row = hasToken
    ? { name: 'Pairing token', status: 'ok', detail: 'exists' }
    : { name: 'Pairing token', status: 'fail', detail: tokenFault ? 'cannot be trusted' : 'missing', fix: tokenFault || 'Start the Hub once (the first start makes it).' }

  const net = async (): Promise<Row[]> => {
    const t = await (d.tailscale ?? (() => tailscale(d.port)))()
    const row: Row = t.state === 'ok' ? { name: 'Tailscale', status: 'ok', detail: t.url } : { name: 'Tailscale', status: 'warn', detail: t.problem, fix: t.fix }
    const gap = appUrlGap(env, t)
    return gap ? [row, { name: 'Phone address', status: 'warn', detail: 'APP_URL is not set', fix: 'Run: hub serve' }] : [row]
  }

  const seen = Date.parse(setting(d.dbFile ?? join(d.dataDir, 'hub.db'), 'phone_last_seen'))
  const phone: Row = (d.now ?? Date.now()) - seen < PHONE_FRESH_MS
    ? { name: 'Phone', status: 'ok', detail: 'Phone connected' }
    : { name: 'Phone', status: 'warn', detail: 'no phone in the last 10 minutes', fix: 'Pair your phone (hub pair), then open the app on it.' }

  const gaps: Row[] = envGaps(env).map((g) => ({ ...g, status: 'warn' as const }))
  // An extra that is on but has none of its keys yet gets a PENDING row, so setup has a row to check (a half-set pair is a gap above).
  const unset = (name: string, keys: string[], fix: string): Row[] => keys.some((k) => env[k]) || gaps.some((g) => g.name === name) ? [] : [{ name, status: 'pending', detail: 'not entered yet', fix }]
  const todo: Row[] = [
    ...unset('Google sign-in', ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'], 'Run: hub config set GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET and GMAIL_ADDRESS'),
    ...unset('Health link address', ['HC_MCP_URL', 'HC_MCP_TOKEN'], 'Run: hub config set HC_MCP_URL and HC_MCP_TOKEN'),
    ...(orderPlace(env) || gaps.some((g) => g.name === 'Home place') ? [] : unset('Order place', [], 'Run: hub config set HOME_LAT and HOME_LON (or UBER_LAT and UBER_LNG for a different order place)')),
  ]
  const rows = [node, extrasRow(env), ...(await Promise.all([hub(), ...keys])).flat(), tokenRow, ...(await net()), ...gaps, ...todo, phone]
  return rows.filter((r) => !ROW_FEATURE[r.name] || ROW_FEATURE[r.name]!.some((f) => featureOn(f, env)))
}
