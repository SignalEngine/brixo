// A new owner's first start: no voice key and no Russian practice. Then the setup page and the app words.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { USAGE } from '../src/cli.js'
import { REPO_ROOT } from '../src/paths.js'
import { createSetupApp } from '../src/setupPage.js'
import type { Row } from '../src/doctor.js'

const hubDir = fileURLToPath(new URL('..', import.meta.url))

/** Starts the real server with an empty database and returns what it printed in the first seconds. */
async function start(features: string): Promise<string> {
  const data = mkdtempSync(join(tmpdir(), 'new-'))
  const env = { ...process.env, HUB_DB: join(data, 'hub.db'), HUB_DATA: data, HUB_PORT: String(20000 + Math.floor(Math.random() * 20000)), HUB_SETUP: '', HUB_ENV_FILE: 'none', HUB_FEATURES: features } as NodeJS.ProcessEnv
  for (const k of ['VITEST', 'ELEVENLABS_API_KEY', 'TELEGRAM_BOT_TOKEN']) delete env[k]
  const p = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], { cwd: hubDir, env })
  let out = ''
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (out += d))
  for (let i = 0; i < 300 && !out.includes('Voice clips:'); i++) await new Promise((r) => setTimeout(r, 100))
  await new Promise((r) => setTimeout(r, 1500))
  p.kill('SIGKILL')
  return out
}

describe('first start', () => {
  it('no voice key: one waiting line, nothing recorded, and no Russian cards while language is off', async () => {
    const out = await start('none')
    expect(out.match(/Voice clips: waiting for ELEVENLABS_API_KEY/g)).toHaveLength(1)
    expect(out).not.toMatch(/clips recorded|lines recorded|clip record failed|tts: no key/)
    expect(out).not.toContain('Russian cards')
  }, 40000)
  it('language on: no Russian cards by themselves; the owner picks a language first', async () => {
    const out = await start('language')
    expect(out).toContain('Voice clips:') // it did start
    expect(out).not.toContain('Russian cards')
  }, 40000)
})

describe('setup page words', () => {
  const rows = (...r: Row[]) => async () => r
  const page = async (r: Row[], service: boolean) => (await createSetupApp({ token: 'c'.repeat(64), rows: rows(...r), tailscale: async () => ({ state: 'ok', url: 'https://hub.example.ts.net' }), env: { APP_URL: 'https://x.example/' }, service }).request('/setup', { headers: { host: '127.0.0.1:8791' } })).text()

  it('before a phone: headings, install steps, what is left, the line for another day, and it reloads itself', async () => {
    const html = await page([{ name: 'Phone', status: 'pending', detail: 'not seen', fix: 'Run: hub pair' }], false)
    for (const t of ['1. Get the app', '2. Connect the app', 'Android warns about every app that does not come from the Play Store.', 'tap Download anyway', 'More details, then Install anyway', 'Auto Blocker', 'Button names differ a little between phones.', 'Check that Tailscale is on', 'or tell Claude: continue setting up my Brixo', 'Still to do: 1 (Phone)', 'Keep the Hub terminal running while you use Brixo.']) expect(html).toContain(t)
    expect(html).toContain(`cd ${REPO_ROOT.replace(/\/$/, "")} &#38;&#38; claude`)
    expect(html).toContain('<meta http-equiv="refresh" content="10; url=/setup?wait">')
    expect(html).not.toContain('starts at login')
    expect(html).not.toContain('Phone connected.')
  })
  it('its own reloads look for the phone only; Check again runs every check', async () => {
    let full = 0, seen: Row = { name: 'Phone', status: 'warn', detail: 'no phone' }
    const app = createSetupApp({ token: 'c'.repeat(64), rows: async () => { full++; return [{ name: 'Deepgram key', status: 'ok', detail: 'works' }, seen] }, phone: () => seen, tailscale: async () => ({ state: 'ok', url: 'https://hub.example.ts.net' }), env: {}, service: true })
    const get = async (path: string) => (await app.request(path, { headers: { host: '127.0.0.1:8791' } })).text()
    await get('/setup'); await get('/setup?wait'); await get('/setup?wait')
    expect(full).toBe(1)
    seen = { name: 'Phone', status: 'ok', detail: 'Phone connected' }
    const html = await get('/setup?wait')
    expect(html).toContain('Phone connected. Go back to Claude')
    expect(html).toContain('Deepgram key')
    expect(full).toBe(2) // connected: one full check, and no more reloads
    expect(html).not.toContain('http-equiv="refresh"')
    await get('/setup')
    expect(full).toBe(3)
  })
  it('phone connected, service installed', async () => {
    const html = await page([{ name: 'Phone', status: 'ok', detail: 'Phone connected' }], true)
    expect(html).toContain('Phone connected. Go back to Claude and type: done.')
    expect(html).toContain('All set.')
    expect(html).toContain('starts at login')
    expect(html).not.toContain('http-equiv="refresh"')
    expect(html).not.toContain('Keep the Hub terminal running')
  })
})

describe('app and terminal words', () => {
  it('hub help speaks of the owner and the phone', () => {
    expect(USAGE).toContain("into the owner's Hub chat, spoken on the phone")
    expect(USAGE).toContain("on the owner's Hub calendar")
  })
})
