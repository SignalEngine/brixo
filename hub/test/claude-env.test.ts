import { afterEach, describe, expect, it } from 'vitest'
import { claudeEnv, markSubLimited, withApiFallback } from '../src/ai.js'

describe('claudeEnv', () => {
  const until = '2026-11-22T00:00:00Z', t = Date.parse(until)
  it('keeps the API key before the end time', () => {
    expect(claudeEnv({ ANTHROPIC_API_KEY: 'k', HUB_CLAUDE_API_UNTIL: until }, t - 1).ANTHROPIC_API_KEY).toBe('k')
  })
  it('drops the key at the end time, with no end time, or a bad one', () => {
    expect(claudeEnv({ ANTHROPIC_API_KEY: 'k', HUB_CLAUDE_API_UNTIL: until }, t)).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(claudeEnv({ ANTHROPIC_API_KEY: 'k' }, 0)).not.toHaveProperty('ANTHROPIC_API_KEY')
    expect(claudeEnv({ ANTHROPIC_API_KEY: 'k', HUB_CLAUDE_API_UNTIL: 'soon' }, 0)).not.toHaveProperty('ANTHROPIC_API_KEY')
  })
  it('keeps the rest of the env', () => {
    expect(claudeEnv({ ANTHROPIC_API_KEY: 'k', PATH: '/bin' }, 0).PATH).toBe('/bin')
  })
})

describe('subscription first, API key as fallback (Robin 11-22)', () => {
  afterEach(() => markSubLimited(-Infinity))
  const LIMIT = JSON.stringify({ type: 'result', is_error: true, result: "You've hit your usage limit" })
  const OK = JSON.stringify({ type: 'result', is_error: false, result: 'hi' })
  const env = { ANTHROPIC_API_KEY: 'k' }
  it('after a subscription limit the key is passed for 30 minutes, then the subscription is tried again', () => {
    markSubLimited(1000)
    expect(claudeEnv(env, 1000 + 29 * 60_000).ANTHROPIC_API_KEY).toBe('k')
    expect(claudeEnv(env, 1000 + 30 * 60_000)).not.toHaveProperty('ANTHROPIC_API_KEY')
  })
  it('a subscription limit retries the same call once on the key', async () => {
    const used: (string | undefined)[] = []
    const run = async () => { const k = claudeEnv(env).ANTHROPIC_API_KEY; used.push(k); return k ? OK : LIMIT }
    expect(await withApiFallback(run, () => env, () => {})(['-p'], 'x', 1000)).toBe(OK)
    expect(used).toEqual([undefined, 'k'])
  })
  it('a limit on the key itself is not retried (Gemini takes it); no key, no retry; exit 1 with the envelope counts', async () => {
    markSubLimited()
    let n = 0
    expect(await withApiFallback(async () => { n++; return LIMIT }, () => env, () => {})([], 'x', 1000)).toBe(LIMIT)
    markSubLimited(-Infinity)
    expect(await withApiFallback(async () => { n++; return LIMIT }, () => ({}), () => {})([], 'x', 1000)).toBe(LIMIT)
    expect(n).toBe(2)
    const calls: number[] = []
    const fails = async () => { calls.push(1); if (calls.length === 1) throw Object.assign(new Error('exit 1'), { stdout: LIMIT }); return OK }
    expect(await withApiFallback(fails, () => env, () => {})([], 'x', 1000)).toBe(OK)
  })
})
