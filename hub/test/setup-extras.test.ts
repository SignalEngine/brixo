import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { setConfig } from '../src/configKeys.js'
import { featureOn, featuresOn, checkFeatures } from '../src/features.js'

describe('HUB_FEATURES=none', () => {
  it('none is all off, empty is all off, unset is all on', () => {
    expect(featuresOn({ HUB_FEATURES: 'none' })).toEqual([])
    expect(featuresOn({ HUB_FEATURES: ' None ' })).toEqual([])
    expect(featuresOn({ HUB_FEATURES: '' })).toEqual([])
    expect(featureOn('lights', {})).toBe(true)
    expect(() => checkFeatures({ HUB_FEATURES: 'none' })).not.toThrow()
  })
  it('hub config set HUB_FEATURES takes none or a list of shipped ids, and refuses the rest', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ex-')), '.env')
    expect(setConfig(f, 'HUB_FEATURES', 'lights, Language')).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe('HUB_FEATURES=lights,language\n')
    expect(setConfig(f, 'HUB_FEATURES', 'none')).toBeNull()
    expect(readFileSync(f, 'utf8')).toBe('HUB_FEATURES=none\n')
    expect(setConfig(f, 'HUB_FEATURES', 'lights,toaster')).toContain('toaster')
    expect(setConfig(f, 'HUB_FEATURES', 'none,lights')).toContain('none')
    expect(readFileSync(f, 'utf8')).toBe('HUB_FEATURES=none\n')
  })
})

import { mkdtempSync as mk } from 'node:fs'
import { doctor, type Row } from '../src/doctor.js'

describe('hub doctor and the extras', () => {
  const dir = mk(join(tmpdir(), 'ex-doc-'))
  const off = async () => ({ state: 'missing' as const, problem: 'x', fix: 'x' })
  const ok = async () => new Response('<title>Life Hub</title>', { headers: { 'content-type': 'text/html' } }) as Response
  const answer = (async (url: string) => (String(url).includes('127.0.0.1') ? ok() : new Response('{"code":200,"data":[]}'))) as unknown as typeof fetch
  const rows = (env: Record<string, string>) => doctor({ dataDir: dir, port: 1, env, fetch: answer, tailscale: off as never, node: '24.1.0', exec: async () => ({ ok: true, stdout: '' }) })
  const names = (r: Row[]) => r.map((x) => x.name)
  // Keys set for several extras: only the rows of extras that are on may show.
  const keys = { GOVEE_API_KEY: 'g', AZURE_SPEECH_KEY: 'a', HC_MCP_TOKEN: 't', GOOGLE_CLIENT_ID: 'i' }

  it('HUB_FEATURES=lights,language: those two rows, the Extras line, nothing for mail or health', async () => {
    const r = await rows({ ...keys, HUB_FEATURES: 'lights,language' })
    expect(r.find((x) => x.name === 'Extras on')?.detail).toBe('lights, language')
    expect(names(r)).toEqual(expect.arrayContaining(['Govee key', 'Azure key']))
    expect(names(r).filter((n) => /^(Mail|Google|Health|Hoover)/.test(n))).toEqual([])
  })
  it('none: Extras on: none and no extra row', async () => {
    const r = await rows({ ...keys, HUB_FEATURES: 'none' })
    expect(r.find((x) => x.name === 'Extras on')?.detail).toBe('none')
    expect(names(r)).not.toContain('Govee key'); expect(names(r)).not.toContain('Azure key'); expect(names(r)).not.toContain('Google sign-in')
  })
  it('unset: all on, every row as before', async () => {
    const r = await rows(keys)
    expect(r.find((x) => x.name === 'Extras on')?.detail).toBe('all (HUB_FEATURES not set)')
    expect(names(r)).toEqual(expect.arrayContaining(['Govee key', 'Azure key', 'Health link address', 'Google sign-in']))
  })
  it('a row named by two extras shows when either is on', async () => {
    const env = { HOOVER_PYTHON: '/no/such/python' }
    expect(names(await rows({ ...env, HUB_FEATURES: 'heaters' }))).toContain('Hoover and heater tools')
    expect(names(await rows({ ...env, HUB_FEATURES: 'lights' }))).not.toContain('Hoover and heater tools')
  })
})
