// Brixo 2b A7: the new setup keys, their extras, the pair checks and the "still switched off" line.
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { configCommand } from '../src/cli.js'
import { ENV_KEYS, KEY_FEATURE, TYPESAFE_NOTE } from '../src/configKeys.js'
import { envGaps } from '../src/envGaps.js'
import { FEATURES } from '../src/features.js'

const yaml = readFileSync(new URL('../setup/questions.yaml', import.meta.url), 'utf8')
const blocks = yaml.split(/^- key: /m).slice(1).map((b) => ({ key: b.split('\n')[0]!, feature: /^  feature: (\S+)$/m.exec(b)?.[1] }))

// Never the operator's ~/.config/typesafe-key: every envGaps call names a key file that does not exist.
const NO_KEY_FILE = join(tmpdir(), 'no-such-typesafe-key')

describe('setup keys', () => {
  it('the seven new keys are whitelisted, in order, after GMAIL_ADDRESS', () => {
    expect(ENV_KEYS.slice(ENV_KEYS.indexOf('GMAIL_ADDRESS'))).toEqual(['GMAIL_ADDRESS', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TYPESAFE_API_KEY', 'HC_MCP_TOKEN', 'HOME_NAME', 'HOME_LAT', 'HOME_LON', 'UBER_LAT', 'UBER_LNG', 'BODY_SEX'])
  })
  it('every question has the same feature in the yaml as in KEY_FEATURE (HOME_* are core: none)', () => {
    for (const b of blocks) expect(b.feature, b.key).toBe(KEY_FEATURE[b.key])
    expect(Object.keys(KEY_FEATURE).every((k) => (ENV_KEYS as readonly string[]).includes(k))).toBe(true)
    expect(Object.values(KEY_FEATURE).every((f) => (FEATURES as readonly string[]).includes(f))).toBe(true)
    expect(blocks.find((b) => b.key === 'HOME_LAT')?.feature).toBeUndefined()
    expect(blocks.find((b) => b.key === 'GOOGLE_CLIENT_ID')?.feature).toBe('mail')
    expect(blocks.find((b) => b.key === 'HC_MCP_TOKEN')?.feature).toBe('health')
    expect(blocks.find((b) => b.key === 'BODY_SEX')?.feature).toBe('health')
  })
  it('the classifier key says in all three places that it also sorts Talk and checks pasted text and links', async () => {
    const f = join(mkdtempSync(join(tmpdir(), 'cfg-')), '.env'); writeFileSync(f, '')
    const o: string[] = []
    await configCommand((s) => o.push(s), () => undefined, 'TYPESAFE_API_KEY', 'k', f, () => 'R')
    expect(o).toContain(TYPESAFE_NOTE)
    const fix = envGaps({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', GMAIL_ADDRESS: 'g@x' }, () => true, NO_KEY_FILE).find((g) => g.name === 'Mail sorting key')!.fix
    expect(fix).toContain(TYPESAFE_NOTE)
    expect(yaml).toContain(TYPESAFE_NOTE)
  })
  it('envGaps names a half pair either way round', () => {
    const names = (e: NodeJS.ProcessEnv) => envGaps(e, () => true, NO_KEY_FILE).map((g) => g.name)
    expect(names({ HC_MCP_URL: 'http://x' })).toContain('Health link token')
    expect(names({ HC_MCP_TOKEN: 't' })).toContain('Health link address')
    expect(names({ GOOGLE_CLIENT_ID: 'a' })).toContain('Google sign-in')
    expect(names({ GOOGLE_CLIENT_SECRET: 'a' })).toContain('Google sign-in')
    expect(names({ PATH: '/bin', HC_MCP_URL: 'http://x', HC_MCP_TOKEN: 't', GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: 'b', GMAIL_ADDRESS: 'g@x', TYPESAFE_API_KEY: 'k' })).toEqual(['Mail sorting key'])
    expect(envGaps({ GOOGLE_CLIENT_ID: 'a' }, () => true, NO_KEY_FILE).map((g) => g.detail + g.fix).join()).not.toContain('a,')
  })
  it('config set for a key whose extra is off ends with how to turn it on; on, or core, says nothing extra', async () => {
    const run = async (envText: string, key: string, value: string) => {
      const f = join(mkdtempSync(join(tmpdir(), 'cfg-')), '.env'); writeFileSync(f, envText)
      const o: string[] = []
      expect(await configCommand((s) => o.push(s), () => undefined, key, value, f, () => 'R')).toBe(0)
      return o
    }
    expect(await run('HUB_FEATURES=work\n', 'GOOGLE_CLIENT_ID', 'abc')).toEqual(['saved GOOGLE_CLIENT_ID', 'R', 'Saved. Email and calendar is still switched off. Turn it on with: hub features on mail'])
    expect(await run('HUB_FEATURES=work,mail\n', 'GOOGLE_CLIENT_ID', 'abc')).toEqual(['saved GOOGLE_CLIENT_ID', 'R'])
    expect(await run('HUB_FEATURES=work\n', 'HOME_LAT', '51.5')).toEqual(['saved HOME_LAT', 'R'])
    expect(await run('', 'BODY_SEX', 'female')).toEqual(['saved BODY_SEX', 'R']) // no HUB_FEATURES: everything on
  })
})
