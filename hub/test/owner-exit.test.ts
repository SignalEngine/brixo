// Path C 2a: every way text leaves for a model puts the owner's name in place of {owner}.
// One assertion per fill call, so removing any single one turns this red.
import { EventEmitter } from 'node:events'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { ownerSetting, runClaude, setOwner } from '../src/ai.js'
import { claudeModel } from '../src/conversation.js'
import { openDb } from '../src/db.js'
import { geminiCall, geminiTalk } from '../src/gemini.js'
import { runSubscription } from '../src/russianStories.js'
import { createStore } from '../src/store.js'

// A fake `claude` first on PATH records what runClaude and runSubscription really send. No real model is called.
const bin = mkdtempSync(join(tmpdir(), 'fake-claude-'))
const SENT = join(bin, 'sent.json')
writeFileSync(join(bin, 'claude'), `#!/usr/bin/env node
let stdin = ''
process.stdin.on('data', (d) => { stdin += d }).on('end', () => {
  require('node:fs').writeFileSync(${JSON.stringify(SENT)}, JSON.stringify({ args: process.argv.slice(2), stdin }))
  process.stdout.write('{"result":"ok"}')
})
`, { mode: 0o755 })
const realPath = process.env.PATH
beforeAll(() => { process.env.PATH = `${bin}:${realPath}` })
afterAll(() => { process.env.PATH = realPath })

// The real talk prompt has no {owner} yet, so the launch argument gets one here.
vi.mock('../src/ai.js', async (original) => ({ ...(await original<typeof import('../src/ai.js')>()), TALK_PROMPT: 'talk {owner}' }))

const ARGS = ['--system-prompt', 'sys {owner}', '--json-schema', JSON.stringify({ description: 'schema {owner}' })]
const PROMPT = 'hi {owner}'

beforeEach(() => {
  const db = openDb(':memory:')
  createStore(db).setSetting('owner_name', 'Sam')
  setOwner(() => ownerSetting(db))
  rmSync(SENT, { force: true })
})

describe('owner name at the exits', () => {
  it.each([['runClaude', runClaude], ['runSubscription', runSubscription]])('%s fills args, schema and stdin', async (_name, run) => {
    await run(ARGS, PROMPT, 10_000)
    const sent = JSON.parse(readFileSync(SENT, 'utf8')) as { args: string[]; stdin: string }
    expect(sent.args[1]).toBe('sys Sam')
    expect(JSON.parse(sent.args[3]!).description).toBe('schema Sam')
    expect(sent.stdin).toBe('hi Sam')
  })

  it('claudeModel fills the launch args and stdin', () => {
    let args: string[] = [], stdin = ''
    const child = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end: (s: string) => { stdin = s } }), kill: () => {} })
    const spawn = (_cmd: string, a: string[]) => { args = a; return child }
    const turn = claudeModel('haiku', spawn as never).start(PROMPT, { text: () => {}, end: () => {} })
    turn.kill()
    expect(args[args.indexOf('--system-prompt') + 1]).toBe('talk Sam')
    expect(JSON.parse(stdin).message.content).toBe('hi Sam')
  })

  const capture = () => {
    const got: { body?: any } = {}
    const fetch = async (_url: unknown, init?: RequestInit) => { got.body = JSON.parse(String(init?.body)); throw new Error('stop here') }
    return { got, deps: { fetch: fetch as typeof globalThis.fetch, key: () => 'test', log: () => {} } }
  }

  it('gemini call fills system, prompt and schema', async () => {
    const { got, deps } = capture()
    await geminiCall(ARGS, PROMPT, 1000, deps).catch(() => {})
    expect(got.body.systemInstruction.parts[0].text).toBe('sys Sam')
    expect(got.body.contents[0].parts[0].text).toBe('hi Sam')
    expect(got.body.generationConfig.responseJsonSchema.description).toBe('schema Sam')
  })

  it('gemini talk fills system and input', async () => {
    const { got, deps } = capture()
    geminiTalk('sys {owner}', deps)(PROMPT, { text: () => {}, end: () => {} })
    await vi.waitFor(() => expect(got.body).toBeDefined())
    expect(got.body.systemInstruction.parts[0].text).toBe('sys Sam')
    expect(got.body.contents[0].parts[0].text).toBe('hi Sam')
  })
})
