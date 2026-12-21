import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Path C stage 2c: no fixed /root paths. Defaults on Robin's box (HOME=/root, repo /root/brixo) must not change.
const REPO = fileURLToPath(new URL('../..', import.meta.url))
const SRC = fileURLToPath(new URL('../src', import.meta.url))

const fsMock = vi.hoisted(() => ({ exists: true }))
vi.mock('node:fs', async (importOriginal) => ({ ...(await importOriginal<typeof import('node:fs')>()), existsSync: () => fsMock.exists }))

const ENV = ['HOOVER_PYTHON', 'WHISPER_BIN', 'WHISPER_MODEL', 'SPA_CHECK', 'CINEMA_WATCH', 'RESEARCH_ROOTS']

beforeEach(() => {
  fsMock.exists = true
  for (const name of ENV) vi.stubEnv(name, undefined)
  vi.resetModules()
})
afterEach(() => vi.unstubAllEnvs())

async function paths() {
  const hoover = await import('../src/hoover.js')
  const heater = await import('../src/heater.js')
  const voice = await import('../src/voice.js')
  const sessionInfo = await import('../src/sessionInfo.js')
  const track = await import('../src/track.js')
  const research = await import('../src/research.js')
  const spa = await import('../src/spa.js')
  const cinema = await import('../src/cinema.js')
  return { ...hoover, ...heater, ...voice, ...sessionInfo, ...track, ...research, ...spa, ...cinema }
}

describe('G1: resolved paths', () => {




  it('env-supplied research roots are never filtered', async () => {
    fsMock.exists = false
    vi.stubEnv('RESEARCH_ROOTS', '/nowhere/a:/nowhere/b')
    const { RESEARCH_ROOTS } = await import('../src/research.js')
    expect(RESEARCH_ROOTS).toEqual(['/nowhere/a', '/nowhere/b'])
  })
})

// Features that need a private setup.
const ALLOWED = ['stack.ts', 'mail/questions.ts', 'gym.ts']
// Comments are dropped line by line, so a "/*" inside a string cannot swallow the code after it.
const rootLines = (source: string): string[] => source.split('\n').filter((line) =>
  /\/root\b/.test(line.replace(/\/\*.*?\*\//g, '').replace(/(^|\s)\/\/.*$/, '')))

describe('G2: no /root literal in hub/src', () => {
  it('catches every quote style and ignores comments', () => {
    expect(rootLines("const a = '/root/x'")).toHaveLength(1)
    expect(rootLines('const a = "/root"')).toHaveLength(1)
    expect(rootLines('const a = `/root/${x}`')).toHaveLength(1)
    expect(rootLines("get('https://x', '/root/y') // note")).toHaveLength(1)
    expect(rootLines('// works in /root/lily\nconst a = 1 // was /root\n/* /root */')).toEqual([])
  })

  it('only the Robin-only files still name /root', () => {
    const hits = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
      .map((file) => relative(SRC, join(SRC, file)).split(sep).join('/'))
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.split('/').includes('__fixtures__') && !ALLOWED.includes(file))
      .flatMap((file) => rootLines(readFileSync(join(SRC, file), 'utf8')).map((line) => `${file}: ${line.trim()}`))
    expect(hits).toEqual([])
  })
})
