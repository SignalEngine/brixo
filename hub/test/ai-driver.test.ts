// HUB_AI_DRIVER: how every `claude` child gets its credentials. G1 env table, G2 fake binary, G3 spawn sweep.
import { chmodSync, cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { aiDriver, checkAiDriver, claudeEnv, markSubLimited, resetAiWarn, runClaude, subscriptionEnv } from '../src/ai.js'
import { runSubscription } from '../src/russianStories.js'

const reset = () => { markSubLimited(-Infinity); resetAiWarn(); vi.restoreAllMocks() }

describe('G1: the driver setting', () => {
  afterEach(reset)
  it('is api_key only for exactly that; anything else reads as subscription', () => {
    expect(aiDriver({ HUB_AI_DRIVER: 'api_key' })).toBe('api_key')
    for (const v of [undefined, '', 'subscription', 'foo']) expect(aiDriver({ HUB_AI_DRIVER: v })).toBe('subscription')
  })
  it('start-up check passes unset, empty and the two values, and throws one plain line for anything else', () => {
    for (const v of [undefined, '', 'subscription', 'api_key']) expect(() => checkAiDriver({ HUB_AI_DRIVER: v })).not.toThrow()
    for (const v of ['foo', 'api key', 'apikey']) expect(() => checkAiDriver({ HUB_AI_DRIVER: v })).toThrow(/^HUB_AI_DRIVER must be subscription or api_key$/)
  })

  const now = 10 * 3600_000
  const rows: { driver?: string; key: boolean; limited: boolean; until: boolean; claude: boolean; sub: boolean }[] = []
  for (const driver of [undefined, 'subscription', 'api_key']) for (const key of [true, false]) for (const limited of [true, false]) for (const until of [true, false]) {
    rows.push({ driver, key, limited, until, claude: key && (driver === 'api_key' || limited || until), sub: key && driver === 'api_key' })
  }
  it.each(rows)('driver=$driver key=$key limited=$limited until=$until', (r) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    if (r.limited) markSubLimited(now - 60_000)
    const env = { PATH: '/bin', ...(r.driver ? { HUB_AI_DRIVER: r.driver } : {}), ...(r.key ? { ANTHROPIC_API_KEY: 'k' } : {}), ...(r.until ? { HUB_CLAUDE_API_UNTIL: new Date(now + 60_000).toISOString() } : {}) }
    expect('ANTHROPIC_API_KEY' in claudeEnv(env, now)).toBe(r.claude)
    expect('ANTHROPIC_API_KEY' in subscriptionEnv(env)).toBe(r.sub)
    expect(claudeEnv(env, now).PATH).toBe('/bin')
    expect(subscriptionEnv(env).PATH).toBe('/bin')
  })

  it('api_key with no key warns once per process, across both doors; subscription never warns', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    claudeEnv({}); subscriptionEnv({})
    expect(warn).not.toHaveBeenCalled()
    const env = { HUB_AI_DRIVER: 'api_key' }
    expect(claudeEnv(env)).not.toHaveProperty('ANTHROPIC_API_KEY')
    subscriptionEnv(env); claudeEnv(env)
    expect(warn.mock.calls).toEqual([['[ai] HUB_AI_DRIVER=api_key but ANTHROPIC_API_KEY is not set']])
    resetAiWarn(); subscriptionEnv(env)
    expect(warn).toHaveBeenCalledTimes(2)
  })

  it('api_key with an empty key leaves the blank variable out of the child env', () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const env = { HUB_AI_DRIVER: 'api_key', ANTHROPIC_API_KEY: '' }
    expect(claudeEnv(env)).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(subscriptionEnv(env)).not.toHaveProperty('ANTHROPIC_API_KEY')
  })
})

describe('G2: a fake claude on PATH sees the key only when the driver says so', () => {
  const VARS = ['PATH', 'FAKE_CLAUDE_LOG', 'HUB_AI_DRIVER', 'ANTHROPIC_API_KEY', 'HUB_CLAUDE_API_UNTIL', 'GEMINI_API_KEY']
  let dir = '', log = '', old: Record<string, string | undefined> = {}
  beforeEach(() => {
    old = Object.fromEntries(VARS.map((k) => [k, process.env[k]]))
    dir = mkdtempSync(join(tmpdir(), 'fake-claude-'))
    log = join(dir, 'log')
    writeFileSync(log, '')
    writeFileSync(join(dir, 'claude'), `#!/bin/sh
cat >/dev/null
if [ -n "\${ANTHROPIC_API_KEY+x}" ]; then echo key=yes >> "$FAKE_CLAUDE_LOG"; else echo key=no >> "$FAKE_CLAUDE_LOG"; fi
echo '{"type":"result","subtype":"success","is_error":false,"result":"ok"}'
`)
    chmodSync(join(dir, 'claude'), 0o755)
    for (const k of VARS) delete process.env[k]
    Object.assign(process.env, { PATH: `${dir}:${old.PATH}`, FAKE_CLAUDE_LOG: log, ANTHROPIC_API_KEY: 'sk-test' }) // gitleaks:allow
  })
  afterEach(() => {
    for (const k of VARS) if (old[k] === undefined) delete process.env[k]; else process.env[k] = old[k]
    rmSync(dir, { recursive: true, force: true })
    reset()
  })
  const seen = async () => {
    await runClaude(['-p'], 'x', 10_000)
    await runSubscription(['-p'], 'x', 10_000)
    return readFileSync(log, 'utf8').trim().split('\n') // [runClaude, runSubscription]
  }

  it('unset driver = subscription: neither gets the key', async () => {
    expect(await seen()).toEqual(['key=no', 'key=no'])
  })
  it('subscription: neither gets the key', async () => {
    process.env.HUB_AI_DRIVER = 'subscription'
    expect(await seen()).toEqual(['key=no', 'key=no'])
  })
  it('subscription after a usage limit: only runClaude gets the key', async () => {
    markSubLimited()
    expect(await seen()).toEqual(['key=yes', 'key=no'])
  })
  it('subscription with HUB_CLAUDE_API_UNTIL ahead: only runClaude gets the key', async () => {
    process.env.HUB_CLAUDE_API_UNTIL = new Date(Date.now() + 3600_000).toISOString()
    expect(await seen()).toEqual(['key=yes', 'key=no'])
  })
  it('api_key: both get the key', async () => {
    process.env.HUB_AI_DRIVER = 'api_key'
    expect(await seen()).toEqual(['key=yes', 'key=yes'])
  })
})

// Only literal direct spawns count (herdr and wrappers do not). Returns what breaks the rule under `root`.
const ALLOWED = ['ai.ts', 'russianStories.ts', 'conversation.ts']
const SPAWN = /\b(execFile|spawn|run)\(\s*(['"`])claude\2/
function sweep(root: string): { sites: string[]; bad: string[] } {
  const sites: string[] = [], bad: string[] = []
  for (const file of readdirSync(root, { recursive: true, encoding: 'utf8' })) {
    if (!file.endsWith('.ts') || file.endsWith('.test.ts')) continue
    const text = readFileSync(join(root, file), 'utf8'), lines = text.split('\n')
    for (const m of text.matchAll(new RegExp(SPAWN, 'g'))) {
      const i = text.slice(0, m.index).split('\n').length - 1
      sites.push(file)
      if (!ALLOWED.includes(file)) bad.push(`${file}: not an allowed file`)
      else if (!/\b(claudeEnv|subscriptionEnv)\(/.test(lines.slice(Math.max(0, i - 3), i + 1).join('\n'))) bad.push(`${file}: env not from claudeEnv/subscriptionEnv`)
    }
  }
  return { sites: sites.sort(), bad }
}

describe('G3: every claude spawn takes its env from the choke point', () => {
  const src = fileURLToPath(new URL('../src', import.meta.url))
  it('holds on hub/src', () => {
    expect(sweep(src)).toEqual({ sites: [...ALLOWED].sort(), bad: [] })
  })
  const onCopy = (edit: (dir: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), 'sweep-'))
    try { cpSync(src, dir, { recursive: true }); edit(dir); return sweep(dir).bad } finally { rmSync(dir, { recursive: true, force: true }) }
  }
  it('control: a fourth site fails it, in any quote style', () => {
    for (const site of [`execFile('claude', [])`, `spawn("claude", [])`, 'run(`claude`, [])']) {
      expect(onCopy((d) => writeFileSync(join(d, 'mail', 'fourth.ts'), `const env = claudeEnv()\n${site}\n`))).toEqual(['mail/fourth.ts: not an allowed file'])
    }
  })
  it('control: an allowed file whose spawn skips the choke point fails it', () => {
    expect(onCopy((d) => writeFileSync(join(d, 'russianStories.ts'), `const env = process.env\n\n\n\nexecFile('claude', [], { env })\n`))).toEqual(['russianStories.ts: env not from claudeEnv/subscriptionEnv'])
  })

  it('reads the driver word without case or spaces', () => {
    expect(aiDriver({ HUB_AI_DRIVER: ' API_KEY ' })).toBe('api_key')
    expect(() => checkAiDriver({ HUB_AI_DRIVER: 'Subscription' })).not.toThrow()
  })
})
