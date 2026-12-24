import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { saveAppUrl } from '../src/appUrl.js'
import { setConfig } from '../src/configKeys.js'
import { envGaps } from '../src/envGaps.js'
import { HUB_DIR, REPO_ROOT } from '../src/paths.js'

// Round 4, K: the Hub finds its own address at start.
const file = () => join(mkdtempSync(join(tmpdir(), 'appurl-')), '.env')

describe('K saveAppUrl', () => {
  it('never replaces a line', () => {
    const f = file(); expect(saveAppUrl(f, 'https://a.example')).toBe(true); expect(saveAppUrl(f, 'https://b.example')).toBe(false)
    expect(readFileSync(f, 'utf8')).toBe('APP_URL=https://a.example/\n')
  })
})

describe('K half-set pairs', () => {
  it('names a token without an address and Google keys without a mailbox; says nothing when complete', () => {
    expect(envGaps({ PATH: '/bin', HC_MCP_TOKEN: 't' }, () => true).map((g) => g.name)).toEqual(['Health link address'])
    expect(envGaps({ PATH: '/bin', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b' }, () => true).map((g) => g.name)).toEqual(['Mail address'])
    expect(envGaps({ PATH: '/bin', HC_MCP_TOKEN: 't', HC_MCP_URL: 'u', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', GMAIL_ADDRESS: 'm@example.com', TYPESAFE_API_KEY: 'k' }, () => true).map((g) => g.name)).toEqual(['Mail sorting key'])
    expect(envGaps({ PATH: '/bin', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', GMAIL_ADDRESS: 'm@example.com' }, () => true, '/nonexistent/typesafe-key').map((g) => g.name)).toEqual(['Mail sorting key'])
    expect(envGaps({ PATH: '/bin' }, () => true)).toEqual([])
    expect(envGaps({ PATH: '/bin' }, (p) => p !== '/bin/print-engineer').map((g) => g.name)).toContain('Print Engineer')
    expect(envGaps({ PATH: '/bin', HUB_FEATURES: 'mail' }, () => false).map((g) => g.name)).not.toContain('Print Engineer')
  })
  it('hub config set accepts both keys', () => {
    const f = file()
    expect(setConfig(f, 'HC_MCP_URL', 'https://hc.example/mcp')).toBeNull()
    expect(setConfig(f, 'GMAIL_ADDRESS', 'me@example.com')).toBeNull()
  })
})

describe('K doctor rows', () => {
  it('a half-set pair is a warn row with its fix', async () => {
    const { doctor } = await import('../src/doctor.js')
    const dir = mkdtempSync(join(tmpdir(), 'doc-'))
    const rows = await doctor({ dataDir: dir, port: 8790, env: { HC_MCP_TOKEN: 't', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b' }, tailscale: async () => ({ state: 'ok' as const, url: 'https://box.example.ts.net' }), fetch: (async () => new Response('{}')) as never })
    const warn = rows.filter((r) => r.status === 'warn' && /HC_MCP_URL|GMAIL_ADDRESS/.test(`${r.detail}${r.fix}`))
    expect(warn.map((r) => r.name)).toEqual(['Health link address', 'Mail address'])
  })
})

describe('fix round 2 item F: the hoover tools are named when missing', () => {
  it('hoover or heaters on and no .venv-hoover: one row with the command; present or both off: none', () => {
    const on = { HUB_FEATURES: 'hoover' } as NodeJS.ProcessEnv
    const rows = envGaps(on, () => false)
    expect(rows.map((g) => g.name)).toEqual(['Hoover and heater tools'])
    expect(rows[0]!.fix).toContain('pip install -r hoover/requirements.txt')
    expect(envGaps(on, () => true)).toEqual([])
    expect(envGaps({ HUB_FEATURES: '' } as NodeJS.ProcessEnv, () => false)).toEqual([])
  })
  it('the fix names the folder the runners look in, and a custom or PATH python is judged as the runners judge it', () => {
    const on = { HUB_FEATURES: 'hoover' } as NodeJS.ProcessEnv
    const fix = envGaps(on, () => false)[0]!.fix
    expect(fix).toContain(REPO_ROOT)
    expect(fix).not.toContain('Hub folder')
    const bin = resolve(HUB_DIR, tmpdir(), 'y') // absolute, and joined with this OS's separators
    expect(envGaps({ ...on, HOOVER_PYTHON: 'python3', PATH: [resolve(tmpdir(), 'x'), bin].join(delimiter) }, (p) => p === join(bin, 'python3'))).toEqual([]) // on PATH is fine
    const custom = envGaps({ ...on, HOOVER_PYTHON: '/opt/py/bin/python' }, () => false)[0]!
    expect(custom.fix).toContain('hub config set HOOVER_PYTHON')
    expect(custom.fix).not.toContain('python3 -m venv')
  })
})
