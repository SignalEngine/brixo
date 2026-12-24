import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import QRCode from 'qrcode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { doctor, exitCode, type Row } from '../src/doctor.js'
import { orderPlace } from '../src/home.js'
import { BRIXO_REPO_URL } from '../src/project.js'
import { createSetupApp, pairLink } from '../src/setupPage.js'
import { applyServe, tailscale, type Run } from '../src/tailscaleState.js'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'hub-setup-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const TAILNET_SUFFIX = '.ts.net'
const NAME = `pc.tailnet-example${TAILNET_SUFFIX}`
const status = (o: object = {}) => JSON.stringify({ BackendState: 'Running', Self: { DNSName: `${NAME}.` }, CertDomains: [NAME], ...o })
const fake = (st: string, serve: object = {}, ran: string[] = []): Run => async (bin, args) => {
  ran.push([bin, ...args].join(' '))
  return { ok: true, stdout: args[0] === 'status' ? st : args[1] === 'status' ? JSON.stringify(serve) : '' }
}
const serving = (https: number, to: string) => ({ TCP: { [https]: { HTTPS: true } }, Web: { [`${NAME}:${https}`]: { Handlers: { '/': { Proxy: to } } } } })

describe('tailscale states', () => {
  it('names each state with its fix line', async () => {
    const gone: Run = async () => ({ ok: false, missing: true, stdout: '' })
    expect(await tailscale(8790, gone, 'linux')).toMatchObject({ state: 'missing', fix: expect.stringContaining('tailscale.com/download') })
    expect(await tailscale(8790, fake(status({ BackendState: 'NeedsLogin' })), 'linux')).toMatchObject({ state: 'loggedOut', fix: 'sudo tailscale up' })
    expect(await tailscale(8790, fake(status({ CertDomains: null })), 'linux')).toMatchObject({ state: 'httpsOff', fix: expect.stringContaining('admin/dns') })
    expect(await tailscale(8790, fake(status()), 'darwin')).toMatchObject({ state: 'serveOff', fix: 'tailscale serve --bg --https=443 http://127.0.0.1:8790' })
    expect(await tailscale(8790, fake(status(), serving(443, 'http://127.0.0.1:8790')), 'linux')).toEqual({ state: 'ok', url: `https://${NAME}` })
  })
  it('F6: a listener without HTTPS is not ok, and an unreadable Serve status is an error, never an empty config', async () => {
    const plain = { TCP: { 443: { HTTP: true } }, Web: { [`${NAME}:443`]: { Handlers: { '/': { Proxy: 'http://127.0.0.1:8790' } } } } }
    expect(await tailscale(8790, fake(status(), plain), 'linux')).toMatchObject({ state: 'serveOff', fix: 'sudo tailscale serve --bg --https=443 http://127.0.0.1:8790' })
    const broken: Run = async (bin, args) => (args[1] === 'status' ? { ok: false, stdout: '' } : fake(status())(bin, args))
    expect(await tailscale(8790, broken, 'linux')).toMatchObject({ state: 'error', problem: 'could not read Tailscale Serve', fix: 'sudo tailscale serve status' })
    const junk: Run = async (bin, args) => (args[1] === 'status' ? { ok: true, stdout: 'not json' } : fake(status())(bin, args))
    expect((await tailscale(8790, junk, 'linux')).state).toBe('error')
  })
  it('never takes a port that serves something else', async () => {
    expect(await tailscale(8790, fake(status(), serving(443, 'http://127.0.0.1:3000')), 'linux')).toMatchObject({ fix: expect.stringContaining('--https=8443') })
    const full = { TCP: { 443: {}, 8443: {}, 10000: {} } }
    const ran: string[] = []
    expect(await applyServe(8790, fake(status(), full, ran), 'linux')).toContain('Free one of them')
    expect(ran.filter((c) => c.includes('--bg'))).toEqual([])
    expect(await tailscale(8790, fake(status(), serving(8443, 'http://127.0.0.1:8790')), 'linux')).toEqual({ state: 'ok', url: `https://${NAME}:8443` })
  })
  it('uses the Mac app when tailscale is not on the PATH', async () => {
    const run: Run = async (bin, args) => (bin === 'tailscale' ? { ok: false, missing: true, stdout: '' } : fake(status({ BackendState: 'Stopped' }))(bin, args))
    expect(await tailscale(8790, run, 'darwin')).toMatchObject({ fix: '/Applications/Tailscale.app/Contents/MacOS/Tailscale up' })
  })
  it('sets serve up when that is all that is missing', async () => {
    const ran: string[] = []
    await applyServe(8790, fake(status(), {}, ran), 'linux')
    expect(ran).toContain('tailscale serve --bg --https=443 http://127.0.0.1:8790')
  })
})

const off = async () => ({ state: 'missing' as const, problem: 'Tailscale is not installed.', fix: 'get it' })
const answer = (by: Record<string, number>) => (async (url: string | URL | Request) => {
  const u = String(url instanceof Request ? url.url : url)
  if (u === 'http://127.0.0.1:1/') return new Response('<html><head><title>Life Hub</title></head></html>', { status: by.hubroot ?? 200, headers: { 'content-type': 'text/html' } })
  const hit = Object.keys(by).find((k) => u.includes(k))
  return new Response('{}', { status: hit ? by[hit] : 200, headers: { 'content-type': 'application/json' } })
}) as typeof fetch
const claudeOk: Run = async () => ({ ok: true, stdout: 'claude 1' })
const check = (env: Record<string, string>, by: Record<string, number> = {}, exec: Run = claudeOk) => doctor({ dataDir: dir, port: 1, env, fetch: answer(by), tailscale: off, node: '24.1.0', exec })
const row = (rows: Row[], name: string) => rows.find((r) => r.name === name)

describe('doctor', () => {
  const all = { HUB_AI_DRIVER: 'api_key', ANTHROPIC_API_KEY: 'a', DEEPGRAM_API_KEY: 'd', ELEVENLABS_API_KEY: 'e' }
  beforeEach(() => writeFileSync(join(dir, 'token'), 'a'.repeat(64)))

  it('keys not entered are pending and do not fail; Tailscale and the phone only warn', async () => {
    const rows = await check({ HUB_AI_DRIVER: 'api_key', HUB_FEATURES: '' })
    expect(rows.filter((r) => r.status === 'pending').map((r) => r.name)).toEqual(['Anthropic key', 'Deepgram key', 'ElevenLabs key', 'Phone alerts'])
    expect(rows.filter((r) => r.status === 'warn').map((r) => r.name)).toEqual(['Tailscale', 'Phone'])
    expect(exitCode(rows)).toBe(0)
  })
  it('a rejected key fails and shows its config set line', async () => {
    const rows = await check(all, { 'deepgram.com/v1/projects': 401 })
    expect(row(rows, 'Deepgram key')).toMatchObject({ status: 'fail', fix: 'Run: hub config set DEEPGRAM_API_KEY <value>' })
    expect(row(rows, 'Anthropic key')?.status).toBe('ok')
    expect(exitCode(rows)).toBe(1)
  })
  it('403 warns when the real job works and fails when it does not', async () => {
    const warns = await check(all, { 'deepgram.com/v1/projects': 403, 'elevenlabs.io/v1/user': 403 })
    expect(row(warns, 'Deepgram key')).toMatchObject({ status: 'warn', fix: expect.stringContaining('Member') })
    expect(row(warns, 'ElevenLabs key')).toMatchObject({ status: 'warn', fix: expect.stringContaining('user_read') })
    expect(exitCode(warns)).toBe(0)
    const fails = await check(all, { 'deepgram.com/v1': 403, 'elevenlabs.io/v1': 403 })
    expect([row(fails, 'Deepgram key')?.status, row(fails, 'ElevenLabs key')?.status]).toEqual(['fail', 'fail'])
  })
  it('old Node and a missing token fail; Azure and Govee rows show when their extra is on or a key is entered', async () => {
    rmSync(join(dir, 'token'))
    const rows = await doctor({ dataDir: dir, port: 1, env: {}, fetch: answer({}), tailscale: off, node: '22.22.0', exec: claudeOk })
    expect([row(rows, 'Node')?.status, row(rows, 'Pairing token')?.status, row(rows, 'Azure key')?.status, row(rows, 'Govee key')?.status]).toEqual(['fail', 'fail', 'pending', 'pending'])
    const none = await doctor({ dataDir: dir, port: 1, env: { HUB_FEATURES: 'none' }, fetch: answer({}), tailscale: off, node: '24.0.0', exec: claudeOk })
    expect([row(none, 'Azure key'), row(none, 'Govee key')]).toEqual([undefined, undefined])
    const lights = await doctor({ dataDir: dir, port: 1, env: { HUB_FEATURES: 'lights' }, fetch: answer({}), tailscale: off, node: '24.0.0', exec: claudeOk })
    expect([row(lights, 'Azure key'), row(lights, 'Govee key')?.status]).toEqual([undefined, 'pending'])
    const extras = await doctor({ dataDir: dir, port: 1, env: { HUB_FEATURES: 'mail,health,takeaway' }, fetch: answer({}), tailscale: off, node: '24.0.0', exec: claudeOk })
    // the order row follows orderPlace(): pending only where there is no built-in place
    const noPlace = orderPlace({}) ? undefined : 'pending'
    expect(['Google sign-in', 'Health link address', 'Order place'].map((n) => row(extras, n)?.status)).toEqual(['pending', 'pending', noPlace])
    const part = await doctor({ dataDir: dir, port: 1, env: { HUB_FEATURES: 'mail,takeaway', GMAIL_ADDRESS: 'a@example.com', HOME_LAT: ' ' }, fetch: answer({}), tailscale: off, node: '24.0.0', exec: claudeOk })
    expect(['Google sign-in', 'Order place'].map((n) => row(part, n)?.status)).toEqual(['pending', noPlace])
    expect(['Google sign-in', 'Health link address', 'Order place'].map((n) => row(none, n))).toEqual([undefined, undefined, undefined])
    const set = await doctor({ dataDir: dir, port: 1, env: { HUB_FEATURES: 'health', HC_MCP_URL: 'https://h.example' }, fetch: answer({}), tailscale: off, node: '24.0.0', exec: claudeOk })
    expect([row(set, 'Health link address'), row(set, 'Health link token')?.status]).toEqual([undefined, 'warn'])
    expect(row(await check({ AZURE_SPEECH_KEY: 'k', AZURE_SPEECH_REGION: 'evil.example/' }), 'Azure key')?.status).toBe('fail')
  })
  it('subscription driver: claude --version decides the AI row; the key is not asked for', async () => {
    const ok = await check({})
    expect(row(ok, 'Claude')).toMatchObject({ status: 'ok' })
    expect(row(ok, 'Anthropic key')).toBeUndefined()
    const bad = await check({}, {}, async () => ({ ok: false, missing: true, stdout: '' }))
    expect(row(bad, 'Claude')).toMatchObject({ status: 'fail', fix: 'Run: curl -fsSL https://claude.ai/install.sh | bash; claude' })
    expect(exitCode(bad)).toBe(1)
  })
  it('api_key driver: both a Claude row and an Anthropic key row; no login hint', async () => {
    const rows = await check({ HUB_AI_DRIVER: 'api_key', ANTHROPIC_API_KEY: 'k' })
    expect(row(rows, 'Claude')).toMatchObject({ status: 'ok' })
    expect(row(rows, 'Anthropic key')).toMatchObject({ status: 'ok' })
    const bad = await check({ HUB_AI_DRIVER: 'api_key', ANTHROPIC_API_KEY: 'k' }, {}, async () => ({ ok: false, missing: true, stdout: '' }))
    expect(row(bad, 'Claude')).toMatchObject({ status: 'fail', fix: 'Run: curl -fsSL https://claude.ai/install.sh | bash' })
    expect(row(bad, 'Anthropic key')).toMatchObject({ status: 'ok' })
  })
  it('F2: the Hub row asks for the page with no token and wants HTML', async () => {
    const seen: { url: string; auth?: string | null }[] = []
    const spy = (async (u: string | URL | Request, init?: RequestInit) => { seen.push({ url: String(u), auth: new Headers(init?.headers).get('authorization') }); return answer({})(u, init) }) as typeof fetch
    const rows = await doctor({ dataDir: dir, port: 1, env: {}, fetch: spy, tailscale: off, node: '24.1.0', exec: claudeOk })
    expect(row(rows, 'Hub')).toMatchObject({ status: 'ok' })
    expect(seen.filter((x) => x.url.startsWith('http://127.0.0.1:1')).map((x) => [x.url, x.auth])).toEqual([['http://127.0.0.1:1/', null]])
    expect(row(await check({}, { hubroot: 500 }), 'Hub')).toMatchObject({ status: 'fail', detail: 'port 1 answered HTTP 500' })
    const json = (async () => new Response('{}', { headers: { 'content-type': 'application/json' } })) as typeof fetch
    expect(row(await doctor({ dataDir: dir, port: 1, env: {}, fetch: json, tailscale: off, node: '24.1.0', exec: claudeOk }), 'Hub')?.status).toBe('fail')
  })
  it('F9: the claude row says installed, Azure defaults its region, Govee needs a device list', async () => {
    expect(row(await check({}), 'Claude')?.detail).toBe('installed (login is checked on the first talk)')
    const azure: string[] = []
    const spy = (async (u: string | URL | Request, init?: RequestInit) => { azure.push(String(u)); return answer({})(u, init) }) as typeof fetch
    const rows = await doctor({ dataDir: dir, port: 1, env: { AZURE_SPEECH_KEY: 'k' }, fetch: spy, tailscale: off, node: '24.1.0', exec: claudeOk })
    expect(row(rows, 'Azure key')?.status).toBe('ok')
    expect(azure.some((u) => u.startsWith('https://uksouth.api.cognitive.microsoft.com/'))).toBe(true)
    const govee = (body: object) => doctor({ dataDir: dir, port: 1, env: { GOVEE_API_KEY: 'k' }, tailscale: off, node: '24.1.0', exec: claudeOk,
      fetch: (async (u: string | URL | Request) => (String(u).includes('govee') ? new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } }) : answer({})(u))) as typeof fetch })
    expect(row(await govee({ code: 200, data: [] }), 'Govee key')?.status).toBe('ok')
    expect(row(await govee({ code: 200 }), 'Govee key')).toMatchObject({ status: 'fail', detail: 'Govee answered with no device list' })
  })
  it('F4: a bad token file is shown as a failed row with its fix line', async () => {
    rmSync(join(dir, 'token'))
    writeFileSync(join(dir, 'real'), 'a'.repeat(64)); symlinkSync(join(dir, 'real'), join(dir, 'token'))
    const t = row(await check({}), 'Pairing token')
    expect(t).toMatchObject({ status: 'fail' }); expect(t?.fix).toContain('remove')
  })
  it('the Phone row is ok when the Hub database saw the phone in the last 10 minutes', async () => {
    const file = join(dir, 'hub.db')
    const db = new DatabaseSync(file); db.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL)')
    db.prepare('INSERT INTO settings VALUES (?, ?)').run('phone_last_seen', new Date().toISOString()); db.close()
    expect(row(await check({}), 'Phone')).toMatchObject({ status: 'ok', detail: 'Phone connected' })
  })
})

describe('/setup', () => {
  const token = 'b'.repeat(64)
  const rows = async (): Promise<Row[]> => [{ name: 'Deepgram key', status: 'fail', detail: '<rejected>', fix: "add DEEPGRAM_API_KEY=... to the Hub's .env" }]
  const get = (app: ReturnType<typeof createSetupApp>, host = '127.0.0.1:8791') => app.request('/setup', { headers: { host } })

  it('is titled for the Hub, not Brixo', async () => {
    const html = await (await get(createSetupApp({ token, rows, tailscale: off, env: { APP_URL: 'https://x.example/' } }))).text()
    expect(html).toContain('<title>Set up your Hub</title>')
    expect(html).toContain('<h1>Set up your Hub</h1>')
  })
  it('/ redirects to /setup', async () => {
    const res = await createSetupApp({ token, rows, tailscale: off, env: { APP_URL: 'https://x.example/' } }).request('/', { headers: { host: 'localhost:8791' } })
    expect([res.status, res.headers.get('location')]).toEqual([302, '/setup'])
  })
  it('shows the pairing link, escaped checks and no caching', async () => {
    const res = await get(createSetupApp({ token, rows, tailscale: async () => ({ state: 'ok', url: `https://${NAME}` }), env: { APP_URL: 'https://x.example/' } }))
    const html = await res.text()
    expect(html).toContain(pairLink(`https://${NAME}`, token).replace('&', '&#38;'))
    expect(html).toContain('&#60;rejected&#62;')
    expect(res.headers.get('cache-control')).toBe('no-store')
  })
  const svg = (text: string) => QRCode.toString(text, { type: 'svg', width: 260 })
  it('draws the download QR in box 1 and the pairing QR in box 2', async () => {
    const html = await (await get(createSetupApp({ token, rows, tailscale: async () => ({ state: 'ok', url: `https://${NAME}` }), env: { APP_URL: 'https://x.example/' } }))).text()
    expect(html.split('<h2>2. Connect the app</h2>')[1]).toContain(await svg(pairLink(`https://${NAME}`, token)))
    expect(html.split('<h2>2. Connect')[0]).toContain(await svg(`${BRIXO_REPO_URL}/releases`))
    expect(html.match(/<svg/g)).toHaveLength(2)
  })
  it('names a real repository, never the OWNER placeholder', () => {
    expect(BRIXO_REPO_URL).toMatch(/^https:\/\/github\.com\/[A-Za-z0-9-]+\/brixo$/)
    expect(BRIXO_REPO_URL).not.toContain('OWNER')
  })
  it('offers the app download before the phone link is ready', async () => {
    const html = await (await get(createSetupApp({ token, rows, tailscale: off, env: { APP_URL: 'https://x.example/' } }))).text()
    const [app, pair] = html.split('<h2>2. Connect the app</h2>')
    expect(app).toContain(await svg(`${BRIXO_REPO_URL}/releases`))
    expect(app).toContain(`href="${BRIXO_REPO_URL}/releases"`)
    expect(pair).not.toContain('<svg')
  })
  it('shows the fix instead of a link without a Tailscale address', async () => {
    const html = await (await get(createSetupApp({ token, rows, tailscale: off, env: { APP_URL: 'https://x.example/' } }))).text()
    expect(html).toContain('get it')
    expect(html).not.toContain(token)
    expect(html.match(/<svg/g)).toHaveLength(1) // the download code only, never a pairing code
  })
  it('refuses any other host name', async () => {
    const res = await get(createSetupApp({ token, rows, tailscale: off, env: { APP_URL: 'https://x.example/' } }), 'evil.example')
    expect(res.status).toBe(403)
  })
})


describe('hub pair', () => {
  const run = async (env: Record<string, string>, ts: object) => {
    vi.resetModules()
    vi.doMock('../src/tailscaleState.js', async (orig) => ({ ...(await orig<typeof import('../src/tailscaleState.js')>()), tailscale: async () => ts }))
    const { pair } = await import('../src/cli.js')
    const out: string[] = [], err: string[] = []
    const code = await pair((s) => out.push(s), (s) => err.push(s), { APP_URL: 'https://x.example/', ...env })
    vi.doUnmock('../src/tailscaleState.js')
    return { code, out: out.join('\n'), err: err.join('\n') }
  }
  it('prints the pairing link as a terminal QR code and as text', async () => {
    const token = 'c'.repeat(64)
    writeFileSync(join(dir, 'token'), token)
    const r = await run({ HUB_DATA: dir }, { state: 'ok', url: `https://${NAME}` })
    const link = pairLink(`https://${NAME}`, token)
    expect(r.code).toBe(0)
    expect(r.out).toContain(await QRCode.toString(link, { type: 'terminal', small: true }))
    expect(r.out).toContain(link)
  })
  it('F4: a token file that is a link makes pair print the fix and exit 1', async () => {
    writeFileSync(join(dir, 'real'), 'e'.repeat(64)); symlinkSync(join(dir, 'real'), join(dir, 'token'))
    const r = await run({ HUB_DATA: dir }, { state: 'ok', url: `https://${NAME}` })
    expect(r.code).toBe(1)
    expect(r.err).toContain('remove')
    expect(r.out + r.err).not.toContain('e'.repeat(64))
  })
  it('Tailscale not ok: prints its problem and fix, exits 1, and never reads the token', async () => {
    const token = 'd'.repeat(64)
    writeFileSync(join(dir, 'token'), token)
    const r = await run({ HUB_DATA: dir }, { state: 'missing', problem: 'Tailscale is not installed.', fix: 'get it' })
    expect(r.code).toBe(1)
    expect(r.err).toContain('Tailscale is not installed.')
    expect(r.err).toContain('get it')
    expect(r.out + r.err).not.toContain(token)
  })
})
