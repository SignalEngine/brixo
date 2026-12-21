import { describe, it, expect } from 'vitest'
import { EventEmitter } from 'node:events'
import { createClaudeCliAi, markSubLimited, runClaude, withApiFallback, type RunClaude } from '../src/ai.js'
import { mkdtempSync, writeFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { claudeModel } from '../src/conversation.js'
import { GEMINI_MODEL, geminiTalk, isLimitEnvelope, withGeminiFallback } from '../src/gemini.js'

const LIMIT = JSON.stringify({ type: 'result', subtype: 'success', is_error: true, result: "You've hit your weekly limit · resets Nov 17, 9am (Europe/London)" })
const ORG_BLOCK = JSON.stringify({ type: 'result', is_error: true, api_error_code: 'oauth_not_allowed_for_organization', api_error_status: 403, result: "Claude Code can't use your Claude subscription, usually because a payment is past due" })
const CREDIT_LIMIT = JSON.stringify({ type: 'result', is_error: true, api_error_code: 'insufficient_quota', api_error_status: 400, result: 'Credit balance is too low' })
const OK = JSON.stringify({ type: 'result', is_error: false, result: 'fine', structured_output: { actions: [] } })
const log = () => {}

const gem = (texts: (string | { status: number })[]) => {
  const calls: { url: string; init: any; body: any }[] = []
  const fetch: any = async (url: string, init: any) => {
    calls.push({ url, init, body: JSON.parse(init.body) })
    const t = texts[Math.min(calls.length - 1, texts.length - 1)]
    if (typeof t !== 'string') return { status: t.status, json: async () => ({}) }
    return { status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'hidden', thought: true }, { text: t }] } }] }) }
  }
  return { fetch, calls }
}
const SCHEMA = { type: 'object', properties: { actions: { type: 'array' } } }
const args = (extra: string[] = []) => ['-p', '--model', 'm', '--json-schema', JSON.stringify(SCHEMA), '--system-prompt', 'SYS PROMPT', ...extra]

describe('withGeminiFallback', () => {
  it('subscription billing block retries the API key, then structured AI falls back to Gemini on API limit', async () => {
    markSubLimited(-Infinity)
    const calls: string[] = []
    const g = gem(['{"actions":[{"type":"habit","name":"walk"}]}'])
    const env = { ANTHROPIC_API_KEY: 'sk-test' } // gitleaks:allow
    const run = withGeminiFallback(withApiFallback((async () => calls.push(calls.length ? 'api' : 'subscription') === 1 ? ORG_BLOCK : CREDIT_LIMIT) as RunClaude, () => env, () => {}), { fetch: g.fetch, key: () => 'g', log })
    try {
      const acts = await createClaudeCliAi(run).understand({ message: 'did walk', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00' })
      expect(calls).toEqual(['subscription', 'api'])
      expect(acts).toEqual([{ type: 'habit', name: 'walk' }])
      expect(g.calls).toHaveLength(1)
    } finally { markSubLimited(-Infinity) }
  })

  it('1: limit on stdout + key → Gemini once; ai adapter returns the structured object', async () => {
    const g = gem([JSON.stringify({ actions: [{ type: 'habit', name: 'legs' }] })])
    const run = withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log })
    const acts = await createClaudeCliAi(run).understand({ message: 'did legs', entries: [], replyTo: null, now: 'Thu 2026-10-29 10:00' })
    expect(acts).toEqual([{ type: 'habit', name: 'legs' }])
    expect(g.calls).toHaveLength(1)
    expect(g.calls[0].url).toBe(`https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`)
    expect(g.calls[0].init.headers['x-goog-api-key']).toBe('k')
    expect(g.calls[0].body.systemInstruction.parts[0].text).toContain('remove / undo')
    expect(g.calls[0].body.generationConfig.responseMimeType).toBe('application/json')
    expect(g.calls[0].body.generationConfig.responseJsonSchema.properties.actions).toBeTruthy()
  })
  it('2: limit via a rejected run (err.stdout) → same fallback', async () => {
    const g = gem(['{"actions":[]}'])
    const run = withGeminiFallback((async () => { throw Object.assign(new Error('exit 1'), { stdout: LIMIT }) }) as RunClaude, { fetch: g.fetch, key: () => 'k', log })
    const env = JSON.parse(await run(args(), 'p', 1000))
    expect(env).toEqual({ type: 'result', is_error: false, result: '{"actions":[]}', structured_output: { actions: [] }, via: 'gemini' })
    expect(g.calls).toHaveLength(1)
  })
  it('3: a non-limit error is rethrown, fetch not called', async () => {
    const g = gem(['x'])
    const bad = JSON.stringify({ type: 'result', is_error: true, result: 'Overloaded' })
    const orig = Object.assign(new Error('exit 1'), { stdout: bad })
    await expect(withGeminiFallback((async () => { throw orig }) as RunClaude, { fetch: g.fetch, key: () => 'k', log })(args(), 'p', 1000)).rejects.toBe(orig)
    expect(await withGeminiFallback((async () => bad) as RunClaude, { fetch: g.fetch, key: () => 'k', log })(args(), 'p', 1000)).toBe(bad)
    const plain = new Error('spawn failed')
    await expect(withGeminiFallback((async () => { throw plain }) as RunClaude, { fetch: g.fetch, key: () => 'k', log })(args(), 'p', 1000)).rejects.toBe(plain)
    expect(g.calls).toHaveLength(0)
  })
  it('4: a success envelope is returned untouched, fetch not called', async () => {
    const g = gem(['x'])
    expect(await withGeminiFallback((async () => OK) as RunClaude, { fetch: g.fetch, key: () => 'k', log })(args(), 'p', 1000)).toBe(OK)
    expect(g.calls).toHaveLength(0)
  })
  it('5: no key → the original limit output / error, fetch not called, logged', async () => {
    const g = gem(['x']); const lines: string[] = []
    expect(await withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => undefined, log: (m) => lines.push(m) })(args(), 'p', 1000)).toBe(LIMIT)
    const orig = Object.assign(new Error('exit 1'), { stdout: LIMIT })
    await expect(withGeminiFallback((async () => { throw orig }) as RunClaude, { fetch: g.fetch, key: () => undefined, log })(args(), 'p', 1000)).rejects.toBe(orig)
    expect(g.calls).toHaveLength(0)
    expect(lines[0]).toBe('[gemini-fallback] claude limit hit, no GEMINI_API_KEY')
  })
  it('6: stream-json image prompt → inlineData; output is a result line', async () => {
    const g = gem(['{"ok":true}'])
    const prompt = JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'look' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }] } }) + '\n'
    const run = withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log })
    const out = await run(args(['--tools', '', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose']), prompt, 1000)
    expect(g.calls[0].body.contents[0].parts).toEqual([{ text: 'look' }, { inlineData: { mimeType: 'image/png', data: 'QUJD' } }])
    expect(g.calls[0].body.tools).toBeUndefined()
    expect(JSON.parse(out.trim().split('\n').at(-1)!)).toMatchObject({ type: 'result', is_error: false, structured_output: { ok: true } })
  })
  it('7: tools map to googleSearch/urlContext; no --tools gives none', async () => {
    const g = gem(['hi', 'hi'])
    const run = withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log })
    const plain = ['-p', '--system-prompt', 's']
    await run([...plain, '--tools', 'WebSearch,WebFetch'], 'p', 1000)
    expect(g.calls[0].body.tools).toEqual([{ googleSearch: {} }, { urlContext: {} }])
    expect(JSON.parse(await run(plain, 'p', 1000))).toEqual({ type: 'result', is_error: false, result: 'hi', via: 'gemini' })
    expect(g.calls[1].body.tools).toBeUndefined()
  })
  it('8: web tools + schema refused with 400 → fails, never answers without the web', async () => {
    const g = gem([{ status: 400 }, '{"a":1}'])
    const run = withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log })
    await expect(run(args(['--tools', 'WebSearch']), 'p', 1000)).rejects.toThrow(/^gemini fallback failed:/)
    expect(g.calls).toHaveLength(1)
  })
  it('local-file calls (Read/Grep/Glob, --add-dir) are not sent to Gemini', async () => {
    const g = gem(['hi']); const lines: string[] = []
    const run = withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log: (m) => lines.push(m) })
    expect(await run(['-p', '--system-prompt', 's', '--tools', 'Read,Grep,Glob', '--add-dir', '/x'], 'p', 1000)).toBe(LIMIT)
    expect(await run(['-p', '--system-prompt', 's', '--add-dir', '/x'], 'p', 1000)).toBe(LIMIT)
    const err = Object.assign(new Error('exit 1'), { stdout: LIMIT })
    await expect(withGeminiFallback((async () => { throw err }) as RunClaude, { fetch: g.fetch, key: () => 'k', log })(['-p', '--tools', 'Read'], 'p', 1000)).rejects.toBe(err)
    expect(g.calls).toHaveLength(0)
    expect(lines[0]).toMatch(/needs local files/)
  })
  it('a Gemini failure throws "gemini fallback failed:" and logs', async () => {
    const g = gem([{ status: 503 }]); const lines: string[] = []
    await expect(withGeminiFallback((async () => LIMIT) as RunClaude, { fetch: g.fetch, key: () => 'k', log: (m) => lines.push(m) })(args(), 'p', 1000)).rejects.toThrow(/^gemini fallback failed:/)
    expect(lines[0]).toMatch(/^\[gemini-fallback\] SYS PROMPT failed: HTTP 503/)
  })
})

const sse = (chunks: string[]) => async () => ({ status: 200, body: (async function* () { for (const c of chunks) yield new TextEncoder().encode(c) })() }) as any
const data = (t: string, thought = false) => `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: t, ...(thought ? { thought: true } : {}) }] } }] })}\n\n`

describe('real runClaude', () => {
  it('a real claude that prints the limit and exits 1 still falls back (stdout rides on the execFile error)', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'fakeclaude-'))
    writeFileSync(join(dir, 'claude'), `#!/bin/sh\ncat >/dev/null\necho '${LIMIT.replace(/'/g, `'"'"'`)}'\nexit 1\n`)
    chmodSync(join(dir, 'claude'), 0o755)
    const g = gem(['{"actions":[]}'])
    const env = { PATH: process.env.PATH, KEY: process.env.GEMINI_API_KEY, fetch: globalThis.fetch }
    process.env.PATH = `${dir}:${env.PATH}`; process.env.GEMINI_API_KEY = 'k'; globalThis.fetch = g.fetch
    try {
      const out = await runClaude(args(), 'hi', 10_000)
      expect(JSON.parse(out).structured_output).toEqual({ actions: [] })
      expect(g.calls).toHaveLength(1)
    } finally {
      process.env.PATH = env.PATH; globalThis.fetch = env.fetch
      if (env.KEY === undefined) delete process.env.GEMINI_API_KEY; else process.env.GEMINI_API_KEY = env.KEY
    }
  })
})

describe('Talk fallback', () => {
  const kid = () => { const c: any = new EventEmitter(); c.stdout = new EventEmitter(); c.stdin = Object.assign(new EventEmitter(), { end() {} }); c.kill = () => {}; return c }
  it('OAuth organization billing block retries Talk on the API key, then sends an API limit to Gemini', () => {
    const oldKey = process.env.ANTHROPIC_API_KEY, oldUntil = process.env.HUB_CLAUDE_API_UNTIL
    process.env.ANTHROPIC_API_KEY = 'sk-test' // gitleaks:allow
    delete process.env.HUB_CLAUDE_API_UNTIL
    markSubLimited(-Infinity)
    const kids: any[] = [], text: string[] = [], ends: boolean[] = [], fallbackInputs: string[] = []
    const fb = (input: string, h: any) => { fallbackInputs.push(input); h.text('Gemini reply'); h.end(true); return { kill() {} } }
    const run = ((_cmd: string, _args: string[], opts: any) => { const c = kid(); c.opts = opts; kids.push(c); return c }) as any
    const model = claudeModel('m', run, fb)
    try {
      model.start('Robin: hi', { text: (s) => text.push(s), end: (ok) => ends.push(ok) })
      kids[0].stdout.emit('data', Buffer.from(ORG_BLOCK + '\n'))
      expect(kids).toHaveLength(2)
      expect(kids.map((c) => c.opts.env.ANTHROPIC_API_KEY)).toEqual([undefined, 'sk-test'])
      kids[1].stdout.emit('data', Buffer.from(CREDIT_LIMIT + '\n'))
      expect(fallbackInputs).toEqual(['Robin: hi'])
      expect(text).toEqual(['Gemini reply'])
      expect(ends).toEqual([true])
    } finally {
      markSubLimited(-Infinity)
      if (oldKey === undefined) delete process.env.ANTHROPIC_API_KEY; else process.env.ANTHROPIC_API_KEY = oldKey
      if (oldUntil === undefined) delete process.env.HUB_CLAUDE_API_UNTIL; else process.env.HUB_CLAUDE_API_UNTIL = oldUntil
    }
  })
  it('9: a limit result before any text → fallback gets the input; h.end(true) once; child exit does not end', () => {
    const c = kid(); const text: string[] = []; const ends: boolean[] = []; const got: string[] = []
    const fb = (input: string, h: any) => { got.push(input); h.text('Gemini says hi'); h.end(true); return { kill() {} } }
    claudeModel('m', (() => c) as any, fb).start('Robin: hi', { text: (t) => text.push(t), end: (v) => ends.push(v) })
    c.stdout.emit('data', Buffer.from(LIMIT + '\n'))
    c.emit('close', 1)
    expect(got).toEqual(['Robin: hi'])
    expect(text).toEqual(['Gemini says hi'])
    expect(ends).toEqual([true])
  })
  it('10: text already sent, then a limit result → no fallback, normal finish', () => {
    const c = kid(); const ends: boolean[] = []; let called = 0
    claudeModel('m', (() => c) as any, () => { called++; return { kill() {} } }).start('x', { text() {}, end: (v) => ends.push(v) })
    c.stdout.emit('data', Buffer.from(JSON.stringify({ type: 'stream_event', event: { type: 'content_block_delta', delta: { text: 'Hi' } } }) + '\n' + LIMIT + '\n'))
    c.emit('close', 1)
    expect(called).toBe(0)
    expect(ends).toEqual([false])
  })
  it('kill after a hand-off kills the fallback too', () => {
    const c = kid(); let killed = false
    const m = claudeModel('m', (() => c) as any, () => ({ kill() { killed = true } })).start('x', { text() {}, end() {} })
    c.stdout.emit('data', Buffer.from(LIMIT + '\n'))
    m.kill()
    expect(killed).toBe(true)
  })
  it('11: geminiTalk SSE split across reads → ordered text, thoughts skipped, end(true)', async () => {
    const a = data('Hel'), b = data('lo.'), t = data('think', true)
    const joined = a + t + b
    const chunks = [joined.slice(0, 20), joined.slice(20, joined.length - 7), joined.slice(joined.length - 7)]
    const text: string[] = []
    await new Promise<void>((res) => { geminiTalk('SYS', { fetch: sse(chunks), key: () => 'k', log })('hi', { text: (x) => text.push(x), end: (ok) => { expect(ok).toBe(true); res() } }) })
    expect(text.join('')).toBe('Hello.')
  })
  it('geminiTalk: HTTP error → end(false); kill() stays silent', async () => {
    const ok = await new Promise<boolean>((res) => { geminiTalk('S', { fetch: (async () => ({ status: 500 })) as any, key: () => 'k', log })('hi', { text() {}, end: res }) })
    expect(ok).toBe(false)
    let ended = false
    const k = geminiTalk('S', { fetch: sse([data('x')]), key: () => 'k', log })('hi', { text() {}, end: () => { ended = true } })
    k.kill()
    await new Promise((r) => setTimeout(r, 20))
    expect(ended).toBe(false)
  })
})

describe('isLimitEnvelope: API-key failures fall back too', () => {
  const env = (result: string) => ({ type: 'result', is_error: true, result })
  it('matches a bad key and an empty credit balance, not other errors', () => {
    expect(isLimitEnvelope(env('Invalid API key · Fix external API key'))).toBe(true)
    expect(isLimitEnvelope(env('Credit balance is too low'))).toBe(true)
    expect(isLimitEnvelope(env('Prompt is too long'))).toBe(false)
    expect(isLimitEnvelope({ type: 'result', is_error: true, api_error_code: 'oauth_not_allowed_for_organization', api_error_status: 403, result: 'billing text can change' })).toBe(true)
    expect(isLimitEnvelope({ type: 'result', is_error: true, api_error_code: 'forbidden', api_error_status: 403, result: 'Forbidden' })).toBe(false)
  })
})
