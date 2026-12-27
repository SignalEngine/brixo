// Every doctor fix names one command that works; the summary line; "Restart needed" when .env changed under a running Hub.
import { mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { manualStart, restartCommand, restartService, shellPath } from '../src/configKeys.js'
import { doctor, restartFix, summary, type Row } from '../src/doctor.js'
import { envGaps } from '../src/envGaps.js'
import { settingsChanged, writeRunning } from '../src/running.js'

let dir = '', envFile = ''
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'fix-')); envFile = join(dir, '.env') })
const page = (ok: boolean) => (async (url: string | URL | Request) => {
  if (String(url).startsWith('http://127.0.0.1')) { if (!ok) throw new Error('refused'); return new Response('<title>Life Hub</title>', { headers: { 'content-type': 'text/html' } }) }
  return new Response('{}', { status: 401 })
}) as typeof fetch
const check = (env: Record<string, string>, over: Partial<Parameters<typeof doctor>[0]> = {}) => doctor({ dataDir: dir, port: 1, env, fetch: page(true), node: '24.0.0', exec: async () => ({ ok: true, stdout: '' }), tailscale: async () => ({ state: 'ok', url: 'https://hub.example.ts.net' }), ...over })
const row = (rows: Row[], name: string) => rows.find((r) => r.name === name)

describe('fix lines', () => {
  it('a missing or rejected key is one config set command', async () => {
    const rows = await check({ HUB_FEATURES: 'none', ELEVENLABS_API_KEY: 'k' })
    expect(row(rows, 'Deepgram key')?.fix).toBe('Run: hub config set DEEPGRAM_API_KEY <value>')
    expect(row(rows, 'ElevenLabs key')?.fix).toBe('Run: hub config set ELEVENLABS_API_KEY <value>')
  })
  it('two settings are two commands joined by then', async () => {
    const rows = await check({ HUB_FEATURES: 'health,mail,takeaway' })
    expect(row(rows, 'Health link address')?.fix).toBe('Run: hub config set HC_MCP_URL <value>; hub config set HC_MCP_TOKEN <value>')
    expect(row(rows, 'Google sign-in')?.fix).toBe('Run: hub config set GOOGLE_CLIENT_ID <value>; hub config set GOOGLE_CLIENT_SECRET <value>; hub config set GMAIL_ADDRESS <value>')
    expect(envGaps({ HOME_LAT: '51' }).find((g) => g.name === 'Home place')?.fix).toBe('Run: hub config set HOME_LAT <latitude>; hub config set HOME_LON <longitude>')
    expect(envGaps({ UBER_LAT: '51' }).find((g) => g.name === 'Order place')?.fix).toContain('<latitude>; hub config set UBER_LNG <longitude>, or remove both lines from .env')
  })
  it('a Hub that does not answer: the start command', async () => {
    const rows = await check({ HUB_FEATURES: 'none' }, { fetch: page(false) })
    expect(row(rows, 'Hub')?.fix).toBe(`Run: ${restartCommand()}`)
    expect(row(rows, 'Pairing token')?.fix).toBe(`Run: ${restartCommand()}`)
  })
  it('the restart row: a service restarts in one command, a terminal Hub is stopped first', () => {
    expect(restartFix('systemctl --user restart brixo')).toBe('Run: systemctl --user restart brixo')
    expect(restartFix(manualStart('/srv/hub'))).toBe(`Stop the Hub in its terminal, then run: ${manualStart('/srv/hub')}`)
  })
  it('the summary counts what is not OK, by name', () => {
    expect(summary([{ name: 'A', status: 'ok', detail: '' }])).toBe('All set.')
    expect(summary([{ name: 'A', status: 'ok', detail: '' }, { name: 'B', status: 'warn', detail: '' }, { name: 'C', status: 'pending', detail: '' }, { name: 'D', status: 'fail', detail: '' }])).toBe('Still to do: 3 (B, C, D)')
  })
})

describe('the start command', () => {
  it('the installed service from this folder restarts it; any other gives the start by hand', () => {
    const home = mkdtempSync(join(tmpdir(), 'home-')), unit = join(home, '.config/systemd/user')
    expect(restartCommand('/srv/hub', 'linux', home)).toBe(manualStart('/srv/hub'))
    mkdirSync(unit, { recursive: true }); writeFileSync(join(unit, 'brixo.service'), 'WorkingDirectory=/srv/hub\n')
    expect(restartCommand('/srv/hub', 'linux', home)).toBe('systemctl --user restart brixo')
    expect(restartCommand('/srv/other', 'linux', home)).toBe(manualStart('/srv/other'))
  })
  it('manualStart quotes a folder with a space, and the restart line gives it', () => {
    expect(manualStart('/a b/hub')).toBe('cd /a\\ b/hub && PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start')
    expect(restartService('/srv/hub', 'linux', dir)).toBe(`Restart the Hub to use the new value: stop it, then run: ${manualStart('/srv/hub')}`)
  })
})

describe('running.json', () => {
  const start = (env: Record<string, string>) => { writeFileSync(envFile, Object.entries(env).map(([k, v]) => `${k}=${v}`).join('\n') + '\n'); writeRunning(dir, envFile, env) }
  it('no file, or nothing changed: no restart', () => {
    writeFileSync(envFile, 'DEEPGRAM_API_KEY=a\n')
    expect(settingsChanged(dir, envFile)).toBe(false)
    start({ DEEPGRAM_API_KEY: 'secret-one' })
    expect(settingsChanged(dir, envFile)).toBe(false)
    expect(statSync(join(dir, 'running.json')).mode & 0o777).toBe(0o600)
    expect(readFileSync(join(dir, 'running.json'), 'utf8')).not.toContain('secret-one')
  })
  it.each([['changed', 'DEEPGRAM_API_KEY=b\n'], ['removed', '\n'], ['added', 'DEEPGRAM_API_KEY=a\nGOVEE_API_KEY=g\n']])('a %s key counts', (_n, after) => {
    start({ DEEPGRAM_API_KEY: 'a' })
    writeFileSync(envFile, after)
    expect(settingsChanged(dir, envFile)).toBe(true)
  })
  it('a value the service environment set over .env never counts', () => {
    writeFileSync(envFile, 'DEEPGRAM_API_KEY=file\n')
    writeRunning(dir, envFile, { DEEPGRAM_API_KEY: 'service', HUB_FEATURES: 'none' })
    expect(settingsChanged(dir, envFile)).toBe(false)
    writeFileSync(envFile, 'DEEPGRAM_API_KEY=other\nHUB_FEATURES=lights\n')
    expect(settingsChanged(dir, envFile)).toBe(false)
  })
  it.each(['APP_URL', 'HUB_AI_DRIVER'])('%s counts too, though hub config set does not take it', (k) => {
    start({ HUB_FEATURES: 'none' })
    writeFileSync(envFile, `HUB_FEATURES=none\n${k}=x\n`)
    expect(settingsChanged(dir, envFile)).toBe(true)
  })
  it('an APP_URL the Hub started with counts only once it changes', () => {
    writeFileSync(envFile, 'APP_URL=a\n')
    writeRunning(dir, envFile, { APP_URL: 'a' })
    expect(settingsChanged(dir, envFile)).toBe(false)
    writeFileSync(envFile, 'APP_URL=b\n')
    expect(settingsChanged(dir, envFile)).toBe(true)
  })
  it('doctor shows the row only while the Hub answers', async () => {
    start({ HUB_FEATURES: 'none' })
    writeFileSync(envFile, 'HUB_FEATURES=lights\n')
    const on = await check({ HUB_FEATURES: 'lights' }, { envFile })
    expect(row(on, 'Restart needed')).toMatchObject({ status: 'warn', fix: expect.stringContaining(restartCommand()) })
    expect(row(await check({ HUB_FEATURES: 'lights' }, { envFile, fetch: page(false) }), 'Restart needed')).toBeUndefined()
    expect(row(await check({ HUB_FEATURES: 'lights' }), 'Restart needed')).toBeUndefined()
  })
})

it('shellPath keeps an emoji in a folder name whole', () => expect(shellPath('/home/a b/😀')).toBe('/home/a\\ b/\\😀'))

describe('the Print Engineer row', () => {
  const rows = async (answer: { ok: boolean; stdout: string }, features = 'engineer') => {
    const bin = mkdtempSync(join(tmpdir(), 'pe-bin-'))
    writeFileSync(join(bin, 'print-engineer'), '', { mode: 0o755 })
    const exec = async (b: string) => (b === 'print-engineer' ? answer : { ok: true, stdout: '' })
    return (await check({ HUB_FEATURES: features, PATH: bin }, { exec })).filter((r) => r.name === 'Print Engineer')
  }
  const fix = 'Run: hub install engineer'
  it('ok when nothing is missing', async () => {
    expect(await rows({ ok: true, stdout: 'found   OrcaSlicer: 2.4.2\nmissing cad viewer: x\n' })).toEqual([{ name: 'Print Engineer', status: 'ok', detail: 'installed, with OrcaSlicer and its helpers' }])
  })
  it('names the missing tools', async () => {
    expect(await rows({ ok: true, stdout: 'missing OrcaSlicer: x\nmissing f3d: y\n' })).toEqual([{ name: 'Print Engineer', status: 'warn', detail: 'OrcaSlicer, f3d missing, so print files cannot be made', fix }])
  })
  it('its Python packages', async () => {
    expect(await rows({ ok: true, stdout: 'missing Python 3.12 and packages: nothing runs\n' })).toEqual([{ name: 'Print Engineer', status: 'warn', detail: 'its Python packages are missing, so print files cannot be made', fix }])
  })
  it('a doctor that fails is not read', async () => {
    expect(await rows({ ok: false, stdout: 'found   OrcaSlicer: 2.4.2\n' })).toEqual([{ name: 'Print Engineer', status: 'warn', detail: 'could not be checked', fix }])
  })
  it('no row with engineer off, and the absent command keeps the one envGaps row', async () => {
    expect(await rows({ ok: true, stdout: '' }, 'none')).toEqual([])
    const absent = (await check({ HUB_FEATURES: 'engineer', PATH: '/nonexistent' })).filter((r) => r.name === 'Print Engineer')
    expect(absent).toHaveLength(1)
    expect(absent[0]).toMatchObject({ status: 'warn', fix })
  })
})

describe('Computer control', () => {
  const on = { HUB_FEATURES: 'laptop', LAPTOP_KEY: 'k' }
  const asked: (string | null)[] = []
  const hubSays = (answer: () => Response) => (async (url: string | URL | Request, init?: RequestInit) => {
    if (!String(url).endsWith('/laptop/status')) return page(true)(url)
    asked.push(new Headers(init?.headers).get('authorization'))
    return answer()
  }) as typeof fetch
  const it_ = async (env: Record<string, string>, answer: () => Response) => row(await check(env, { fetch: hubSays(answer) }), 'Computer control')
  it('no key yet is pending, with the command', async () => {
    expect(await it_({ HUB_FEATURES: 'laptop' }, () => Response.json({ online: true }))).toMatchObject({ status: 'pending', fix: 'Run: hub laptop' })
  })
  it('asks the running Hub with the key', async () => {
    expect((await it_(on, () => Response.json({ online: true })))?.status).toBe('ok')
    expect(asked.at(-1)).toBe('Bearer k')
    expect(await it_(on, () => Response.json({ online: false }))).toMatchObject({ status: 'warn', detail: 'The computer is not connected' })
    expect(await it_(on, () => { throw new Error('refused') })).toMatchObject({ status: 'warn', detail: 'The Hub is not running' })
  })
  it('no row while the extra is off', async () => {
    expect(await it_({ HUB_FEATURES: 'none', LAPTOP_KEY: 'k' }, () => Response.json({ online: true }))).toBeUndefined()
  })
})
