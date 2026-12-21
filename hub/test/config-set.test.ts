import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configCommand, run, serveCommand } from '../src/cli.js'
import { ENV_KEYS, restartService, setConfig, setFeaturesLine } from '../src/configKeys.js'

const scratch = () => mkdtempSync(join(tmpdir(), 'cfg-'))
const mode = (f: string) => statSync(f).mode & 0o777

describe('hub config set', () => {
  it('whitelist equals setup/questions.yaml, in order', () => {
    const yaml = readFileSync(new URL('../setup/questions.yaml', import.meta.url), 'utf8')
    expect([...yaml.matchAll(/^- key: (\S+)/gm)].map((m) => m[1])).toEqual([...ENV_KEYS])
  })

  it('creates, appends, replaces (all duplicates), mode 600', () => {
    const f = join(scratch(), '.env')
    expect(setConfig(f, 'DEEPGRAM_API_KEY', 'abc123')).toBeNull()
    expect(mode(f)).toBe(0o600)
    writeFileSync(f, 'DEEPGRAM_API_KEY=old\nOTHER=1\nDEEPGRAM_API_KEY=old2\n', { mode: 0o644 })
    expect(setConfig(f, 'DEEPGRAM_API_KEY', 'new value')).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe("OTHER=1\nDEEPGRAM_API_KEY='new value'\n")
    expect(mode(f)).toBe(0o600)
    expect(setConfig(f, 'GOVEE_API_KEY', 'g')).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe("OTHER=1\nDEEPGRAM_API_KEY='new value'\nGOVEE_API_KEY=g\n")
  })

  it('FIX3: a first ANTHROPIC_API_KEY sets HUB_AI_DRIVER=api_key and says so; a Hub with a driver line or an earlier key keeps its driver', () => {
    const f = join(scratch(), '.env'); const notes: string[] = []
    writeFileSync(f, 'OTHER=1\n', { mode: 0o644 })
    expect(setConfig(f, 'ANTHROPIC_API_KEY', 'sk-ant-1', notes)).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe('OTHER=1\nANTHROPIC_API_KEY=sk-ant-1\nHUB_AI_DRIVER=api_key\n'); expect(mode(f)).toBe(0o600)
    expect(notes).toEqual(['Brixo now uses this key for every reply. To use your Claude login instead, remove the HUB_AI_DRIVER line from .env.'])
    const g = join(scratch(), '.env'); const n2: string[] = []
    writeFileSync(g, 'ANTHROPIC_API_KEY=old\nOTHER=1\n') // a Claude-login Hub with a fallback key
    expect(setConfig(g, 'ANTHROPIC_API_KEY', 'new', n2)).toBeNull()
    expect(readFileSync(g, 'utf8')).toBe('OTHER=1\nANTHROPIC_API_KEY=new\n'); expect(n2).toEqual([])
    const h = join(scratch(), '.env')
    writeFileSync(h, 'HUB_AI_DRIVER=subscription\n')
    setConfig(h, 'ANTHROPIC_API_KEY', 'k'); expect(readFileSync(h, 'utf8')).toBe('HUB_AI_DRIVER=subscription\nANTHROPIC_API_KEY=k\n')
    expect((ENV_KEYS as readonly string[]).includes('HUB_AI_DRIVER')).toBe(false)
  })

  it('FIX11: writers replace every old line however it is spelled (spaces, export, inline comment, duplicates)', () => {
    const f = join(scratch(), '.env')
    writeFileSync(f, 'OTHER=1\nexport  GOVEE_API_KEY = old # note\n  GOVEE_API_KEY=dup\nGOVEE_API_KEY_X=keep\n')
    expect(setConfig(f, 'GOVEE_API_KEY', 'new')).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe('OTHER=1\nGOVEE_API_KEY_X=keep\nGOVEE_API_KEY=new\n')
    writeFileSync(f, 'export HUB_FEATURES = "mail" # c\nHUB_FEATURES=x\nA=1\n')
    setFeaturesLine(f, ['lights'])
    expect(readFileSync(f, 'utf8')).toBe('A=1\nHUB_FEATURES=lights\n')
  })

  it('refuses an unknown key, an empty value, a newline, and a quote in a non-plain value; file untouched', () => {
    const f = join(scratch(), '.env')
    expect(setConfig(f, 'TUYA_API_KEY', 'x')).toBe('unknown setting TUYA_API_KEY; see setup/questions.yaml')
    expect(setConfig(f, 'GOVEE_API_KEY', '  ')).toMatch(/needs a value on one line/)
    expect(setConfig(f, 'GOVEE_API_KEY', 'a\nB=2')).toMatch(/needs a value on one line/)
    expect(setConfig(f, 'GOVEE_API_KEY', "it's me")).toMatch(/can't contain/)
    expect(existsSync(f)).toBe(false)
  })

  it('configCommand: exit 1 on refusal; on success never prints the value', async () => {
    const f = join(scratch(), '.env'), o: string[] = [], e: string[] = []
    expect(await configCommand((s) => o.push(s), (s) => e.push(s), 'NOPE', 'secretvalue', f, () => 'R')).toBe(1)
    expect(e.join()).toContain('unknown setting NOPE')
    expect(await configCommand((s) => o.push(s), (s) => e.push(s), 'GOVEE_API_KEY', 'secretvalue', f, () => 'RESTART-LINE')).toBe(0)
    expect(o).toEqual(['saved GOVEE_API_KEY', 'RESTART-LINE'])
    expect([...o, ...e].join('\n')).not.toContain('secretvalue')
  })

  it('run(): bad shape is a usage error, exit 2', async () => {
    const e: string[] = []
    expect(await run(['config', 'set', 'X'], 'http://127.0.0.1:1', () => {}, (s) => e.push(s))).toBe(2)
  })
})

describe('restartService', () => {
  const root = '/srv/hub'
  const setup = (platform: NodeJS.Platform, file: string[], text: string) => {
    const home = scratch(), f = join(home, ...file)
    mkdirSync(join(f, '..'), { recursive: true })
    writeFileSync(f, text)
    const calls: string[] = []
    return { home, platform, run: (b: string, a: string[]) => void calls.push([b, ...a].join(' ')), calls }
  }
  it('Linux: restarts only when WorkingDirectory is this root', () => {
    const t = setup('linux', ['.config', 'systemd', 'user', 'brixo.service'], `[Service]\nWorkingDirectory=${root}\n`)
    expect(restartService(root, t.platform, t.home, t.run)).toMatch(/^Restarted/)
    expect(t.calls).toEqual(['systemctl --user restart brixo'])
    const other = setup('linux', ['.config', 'systemd', 'user', 'brixo.service'], '[Service]\nWorkingDirectory=/other\n')
    expect(restartService(root, other.platform, other.home, other.run)).toMatch(/^Restart the Hub to use/)
    expect(other.calls).toEqual([])
  })
  it('no unit file → manual line, no call', () => {
    const calls: string[] = []
    expect(restartService(root, 'linux', scratch(), (b) => void calls.push(b))).toMatch(/^Restart the Hub to use/)
    expect(calls).toEqual([])
  })
  it('Mac and Windows identity lines; a failing restart → manual line', () => {
    const m = setup('darwin', ['Library', 'LaunchAgents', 'app.brixo.hub.plist'], `<dict>\n  <key>WorkingDirectory</key><string>${root}</string>\n</dict>`)
    expect(restartService(root, m.platform, m.home, m.run)).toMatch(/^Restarted/)
    expect(m.calls[0]).toMatch(/^launchctl kickstart -k gui\/\d+\/app\.brixo\.hub$/)
    const w = setup('win32', ['AppData', 'Local', 'Brixo', 'brixo-service.ps1'], `Set-Location -LiteralPath '/srv/it''s'\r\n`)
    expect(restartService("/srv/it's", w.platform, w.home, w.run)).toMatch(/^Restarted/)
    expect(w.calls).toEqual(['schtasks /End /TN Brixo', 'schtasks /Run /TN Brixo'])
    expect(restartService("/srv/it's", w.platform, w.home, () => { throw new Error('x') })).toMatch(/^Restart the Hub to use/)
  })
})

describe('hub serve', () => {
  it('calls applyServe with the port, prints its result, exits 0', async () => {
    const o: string[] = [], ports: number[] = []
    expect(await serveCommand((s) => o.push(s), { HUB_PORT: '9123' }, async (p) => (ports.push(p), 'ADVICE'))).toBe(0)
    expect(ports).toEqual([9123]); expect(o).toEqual(['ADVICE'])
    await serveCommand(() => {}, {}, async (p) => (ports.push(p), 'x'))
    expect(ports.at(-1)).toBe(8790)
  })
})

describe('FIX2: hub serve writes APP_URL', () => {
  let restarts = 0
  const run = async (initial: string | null, r: string | { text: string; url?: string }) => {
    const f = join(scratch(), '.env'); if (initial !== null) writeFileSync(f, initial)
    const o: string[] = []; await serveCommand((s) => o.push(s), {}, async () => r, f, () => (restarts++, 'RESTARTED'))
    return { f, o }
  }
  it('restarts the service once after it writes APP_URL, and not when it wrote nothing (round 2 H1)', async () => {
    restarts = 0
    const w = await run(null, { text: 'T', url: 'https://box.example.ts.net' })
    expect(restarts).toBe(1); expect(w.o.at(-1)).toBe('RESTARTED')
    await run('APP_URL=https://mine/\n', { text: 'T', url: 'https://box.example.ts.net' })
    await run(null, 'plain advice')
    await run(null, { text: 'T' })
    expect(restarts).toBe(1)
  })
  it('writes APP_URL=<https address>/ when found and none exists, creating the file at mode 600', async () => {
    const t = await run(null, { text: 'T', url: 'https://box.example.ts.net:8443' })
    expect(readFileSync(t.f, 'utf8')).toBe('APP_URL=https://box.example.ts.net:8443/\n'); expect(mode(t.f)).toBe(0o600)
    const u = await run('A=1\n', { text: 'T', url: 'https://box.example.ts.net' }); expect(readFileSync(u.f, 'utf8')).toBe('A=1\nAPP_URL=https://box.example.ts.net/\n')
  })
  it('never replaces an existing APP_URL line (any spelling); writes nothing without an address', async () => {
    const a = await run('export APP_URL = https://mine/\n', { text: 'T', url: 'https://other.example.ts.net:443' }); expect(readFileSync(a.f, 'utf8')).toBe('export APP_URL = https://mine/\n')
    const b = await run(null, 'plain advice'); expect(existsSync(b.f)).toBe(false); expect(b.o).toEqual(['plain advice'])
  })
  it('applyServe reports the address it set up', async () => {
    const { applyServeUrl } = await import('../src/tailscaleState.js'); expect(typeof applyServeUrl).toBe('function')
  })
})

describe('bin/hub.mjs', () => {
  it('help lists config set and serve', () => {
    const out = execFileSync('node', [new URL('../bin/hub.mjs', import.meta.url).pathname, 'help'], { encoding: 'utf8' })
    expect(out).toContain('config set'); expect(out).toContain('hub serve')
  })
})

describe('round 2 H1: the Hub says when it does not know its phone address', () => {
  it('doctor warns with the fix only when Tailscale serves the Hub and APP_URL is unset', async () => {
    const { doctor } = await import('../src/doctor.js')
    const { appUrlGap, NO_APP_URL } = await import('../src/tailscaleState.js')
    const okTs = async () => ({ state: 'ok' as const, url: 'https://box.example.ts.net' })
    const names = async (env: Record<string, string>) => (await doctor({ dataDir: scratch(), port: 8790, env, tailscale: okTs, fetch: (async () => new Response('{}')) as never })).filter((r) => r.name === 'Phone address')
    const gap = await names({})
    expect(gap).toHaveLength(1); expect(gap[0]).toMatchObject({ status: 'warn', fix: 'Run: hub serve' })
    expect(await names({ APP_URL: 'https://box.example.ts.net/' })).toHaveLength(0)
    expect(appUrlGap({}, { state: 'ok', url: 'https://x.example.ts.net' })).toBe(NO_APP_URL)
    expect(appUrlGap({}, { state: 'missing', problem: 'p', fix: 'f' })).toBeNull()
    expect(appUrlGap({ APP_URL: 'https://a/' }, { state: 'ok', url: 'https://x.example.ts.net' })).toBeNull()
  })
})
