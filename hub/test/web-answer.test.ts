import { describe, it, expect, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'
import { ingestText } from '../src/ingest.js'
import { createClaudeCliAi, normalizeActions, UNDERSTAND_PROMPT, ANSWER_PROMPT, WEB_PROMPT, type RunClaude } from '../src/ai.js'
import { fakeAi } from './fakes.js'

const AT = '2026-10-29T10:00:00.000Z'
const store = () => createStore(openDb(':memory:'))

describe('web_question in chat', () => {
  it('replies with the web answer, marks it untrusted, and passes the London time', async () => {
    const asked: [string, string][] = []
    const ai = fakeAi({ actions: [{ type: 'web_question', text: 'when is Dexter out?' }], webAnswer: async (q, now) => { asked.push([q, now]); return 'Series 3 lands 12 Dec 2026 (as of 29 Oct).\nhttps://example.com/dexter' } })
    const r = await ingestText(store(), ai, "when's the next Dexter season out", AT)
    expect(r.reply).toBe('Series 3 lands 12 Dec 2026 (as of 29 Oct).\nhttps://example.com/dexter')
    expect(r.untrusted).toBe(true)
    expect(asked).toEqual([['when is Dexter out?', 'Thu 2026-10-29 10:00']])
  })

  it('a failed or timed-out search gives the session hint and is still untrusted', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ai = fakeAi({ actions: [{ type: 'web_question', text: 'x' }], webAnswer: async () => { throw new Error('timed out') } })
    const r = await ingestText(store(), ai, 'what time does Asda close', AT)
    expect(r.reply).toBe('I couldn\'t check that just now. Say "get a session on it" and one will dig in.')
    expect(r.untrusted).toBe(true)
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })

  it('normalizeActions keeps web_question text and drops an empty one', () => {
    expect(normalizeActions({ actions: [{ type: 'web_question', text: ' price of X ' }, { type: 'web_question', text: '' }] }, new Set())).toEqual([{ type: 'web_question', text: 'price of X' }])
  })

  it('prompts: web_question offered, stack_start no longer takes lookups, answer prompt keeps the session hint', () => {
    expect(UNDERSTAND_PROMPT).toContain('- web_question {text}')
    expect(UNDERSTAND_PROMPT).not.toContain('check the price of X on Amazon')
    expect(ANSWER_PROMPT).toContain('answered separately')
    expect(ANSWER_PROMPT).toContain('get a session on it')
  })
})

describe('ai.webAnswer', () => {
  it('sonnet, only WebSearch and WebFetch, no settings or MCP, 120 s, question and time as JSON', async () => {
    const calls: string[][] = []; const ms: number[] = []
    const run: RunClaude = async (args, prompt, t) => { calls.push([...args, prompt]); ms.push(t); return JSON.stringify({ is_error: false, result: ' Answer.\nhttps://a.b ' }) }
    expect(await createClaudeCliAi(run).webAnswer('q?', 'Thu 2026-10-29 10:00')).toBe('Answer.\nhttps://a.b')
    const a = calls[0]
    expect(a[a.indexOf('--model') + 1]).toBe('claude-sonnet-5-5')
    expect(a[a.indexOf('--tools') + 1]).toBe('WebSearch,WebFetch')
    expect(a[a.indexOf('--allowedTools') + 1]).toBe('WebSearch,WebFetch') // without it -p denies both tools
    expect(a[a.indexOf('--setting-sources') + 1]).toBe('')
    expect(a).toContain('--strict-mcp-config')
    expect(a[a.indexOf('--system-prompt') + 1]).toBe(WEB_PROMPT)
    expect(a.at(-1)).toBe(JSON.stringify({ question: 'q?', now: 'Thu 2026-10-29 10:00' }))
    expect(ms).toEqual([120_000])
  })

  it('an error envelope or empty text throws', async () => {
    await expect(createClaudeCliAi(async () => JSON.stringify({ is_error: true, result: 'x' })).webAnswer('q', 'n')).rejects.toThrow()
    await expect(createClaudeCliAi(async () => JSON.stringify({ is_error: false, result: '  ' })).webAnswer('q', 'n')).rejects.toThrow()
  })
})
