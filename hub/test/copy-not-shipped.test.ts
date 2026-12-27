// Copy only: the spa, the cinema and the PC logger are not in this copy. Their doors are closed and the model hears nothing of them.
import { Hono } from 'hono'
import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { actionsSchema, ANSWER_PROMPT, TALK_PROMPT, UNDERSTAND_PROMPT, fillOwner, fillOwnerJson } from '../src/ai.js'
import * as aiAll from '../src/ai.js'
import { featureGate } from '../src/api.js'
import { NOT_SHIPPED, featureOn, featuresOn, offReply } from '../src/features.js'
import { normalise } from '../src/instant.js'
import { matchCard } from '../src/quickCards.js'
import { openDb } from '../src/db.js'
import { createApi } from '../src/api.js'
import { createDeskApi } from '../src/deskApi.js'
import { createStore } from '../src/store.js'
import { menuAppCard } from '../src/deskCards.js'
import { FEATURES } from '../src/features.js'

// The web files are loaded by a variable path: the hub's tsc config does not build the web sources.
const webFile = (p: string) => import(/* @vite-ignore */ p) as Promise<any> // eslint-disable-line @typescript-eslint/no-explicit-any
const { LIFE_PAGES, TILE_IDS, WORK_PAGES, cardsFor, tileShown } = await webFile('../web/src/homeView.ts')
const { MENU_NOW, MENU_TILES } = await webFile('../web/src/desk/menu.ts')

afterEach(() => vi.unstubAllEnvs())

describe('copy: spa, cinema and the PC logger are not shipped', () => {
  it('the list holds exactly those three, and nothing turns them on', () => {
    expect([...NOT_SHIPPED].sort()).toEqual(['cinema', 'pclog', 'spa'])
    vi.stubEnv('HUB_FEATURES', 'spa,cinema,pclog,work')
    for (const f of NOT_SHIPPED) expect(featureOn(f)).toBe(false)
    for (const f of NOT_SHIPPED) expect(featuresOn()).not.toContain(f)
  })
  it('their routes answer 404, with every shipped extra on', async () => {
    vi.stubEnv('HUB_FEATURES', FEATURES.filter((f) => !NOT_SHIPPED.includes(f)).join(','))
    const app = new Hono()
    app.use('/api/*', featureGate as never)
    app.use('/ingest/*', featureGate as never)
    app.use('/mcp/*', featureGate as never)
    for (const p of ['/api/spa', '/api/cinema', '/api/pc', '/ingest/pc']) app.all(p, (c) => c.json({ reached: true }))
    for (const p of ['/api/spa', '/api/cinema', '/api/pc', '/ingest/pc']) {
      const r = await app.request(p, { method: 'POST', headers: { 'x-hub-key': 'k' }, body: '{}' })
      expect([p, r.status]).toEqual([p, 404])
    }
  })
  it('the prompts and the action list name none of the three', () => {
    vi.stubEnv('HUB_FEATURES', undefined as unknown as string)
    const text = [UNDERSTAND_PROMPT, ANSWER_PROMPT, TALK_PROMPT].map((p) => fillOwner(p)).join('\n')
    expect(text.match(/.{0,40}(\bspa\b|cinema|\bpc_|PC logger).{0,20}/gi)).toBeNull()
    const enumNames = (JSON.parse(fillOwnerJson(JSON.stringify(actionsSchema))) as { properties: { actions: { items: { properties: { type: { enum: string[] } } } } } }).properties.actions.items.properties.type.enum
    expect(enumNames.filter((n) => /spa|cinema|pc_/.test(n))).toEqual([])
  })
  it('the whole schema text sent to the model names none of the three', () => {
    vi.stubEnv('HUB_FEATURES', undefined as unknown as string)
    const text = fillOwnerJson(JSON.stringify(actionsSchema))
    expect(text.match(/.{0,40}(\bspa\b|cinema|\bpc_|PC logger).{0,20}/gi)).toBeNull()
  })
  it('no shipped text holds the owner\'s waist example', () => {
    const old = String(100 + 4) // built, so this file does not match itself
    const re = new RegExp(`waist\\D{0,40}${old}|${old}\\s*cm|for example ${old}`, 'i')
    const hits: string[] = []
    const walk = (d: URL) => { for (const e of readdirSync(d, { withFileTypes: true })) { if (e.name === 'node_modules' || e.name === 'dist' || e.name === 'data') continue; const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d); if (e.isDirectory()) walk(u); else if (/\.(ts|tsx|md|yaml|html|json)$/.test(e.name) && re.test(readFileSync(u, 'utf8'))) hits.push(u.pathname) } }
    walk(new URL('../', import.meta.url))
    expect(hits).toEqual([])
  })
  it('no shipped prompt text holds the owner\'s age, height or weight', () => {
    const texts = Object.values(aiAll).filter((v): v is string => typeof v === 'string')
    expect(texts.length).toBeGreaterThan(5)
    const dirs = [new URL('../src/', import.meta.url), new URL('../web/src/', import.meta.url)]
    const files: URL[] = []
    const walk = (d: URL) => { for (const e of readdirSync(d, { withFileTypes: true })) { const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d); if (e.isDirectory()) walk(u); else if (/\.(ts|tsx)$/.test(e.name)) files.push(u) } }
    dirs.forEach(walk)
    expect(files.length).toBeGreaterThan(50)
    const text = [...texts, JSON.stringify(actionsSchema), ...files.map((f) => readFileSync(f, 'utf8'))].join('\n')
    for (const old of ["I'm 3" + '6', "I'm 17" + '1 cm', '37-' + 'year-old', '{owner} is 3' + '7', '98.' + '5 kg', '82.' + '1 kg', 'waist 10' + '4 cm']) expect(text.includes(old), old).toBe(false)
  })
  it('phone alerts sent to a push service carry no owner name, whatever the name is set to', async () => {
    const { namedAlert } = await import('../src/ntfy.js')
    const { setOwner } = await import('../src/ai.js')
    setOwner(() => 'Robin Example')
    try {
      for (const name of ['Water', 'Weigh in', 'Morning focus', 'Morning briefing', 'Evening update', 'Weekly review', 'Mail digest', 'Gym app'])
        for (const pick of [0, 0.34, 0.67, 0.999]) expect(namedAlert(name, pick), `${name} ${pick}`).not.toMatch(/Robin|\{owner\}|\s,|,\./)
    } finally { setOwner(() => 'friend') }
  })
  it('the privacy page names what leaves the machine and does not promise local only', () => {
    const page = readFileSync(new URL('../web/public/privacy.html', import.meta.url), 'utf8')
    for (const must of ['Mail bodies, senders and subjects', 'Claude', 'classifier service', 'Telegram']) expect(page, must).toContain(must)
    expect(page).not.toMatch(/stays on|local only|never leaves/i)
    for (const must of ['spoken and typed lines (including follow-ups)', 'owner name', 'lamp and room names', 'Pasted text and links', 'carries the full draft', 'Calendar and meeting titles', 'ntfy.sh']) expect(page, must).toContain(must)
  })
  it('every outside service the shipped code calls is named on the privacy page', () => {
    const page = readFileSync(new URL('../web/public/privacy.html', import.meta.url), 'utf8')
    // host -> the name the page must use; links that send no owner data map to null.
    const names: Record<string, string | null> = { 'googleapis.com': 'Google', 'elevenlabs.io': 'ElevenLabs', 'deepgram.com': 'Deepgram', 'govee.com': 'Govee', 'mail.google.com': null, 'typesafe.ai': 'classifier service', 'open-meteo.com': 'Open-Meteo', 'ubereats.com': 'Uber Eats', 'claude.ai': null, 'openai.com': 'OpenAI', 'spotify.com': 'Spotify', 'openfoodfacts.org': 'Open Food Facts', 'tailscale.com': null, 'openlibrary.org': 'Open Library', 'ntfy.sh': 'ntfy.sh', 'nodejs.org': null, 'github.com': null, 'wikipedia.org': 'Wikipedia', 'telegram.org': 'Telegram', 'audible.co.uk': 'Audible', 'anthropic.com': 'Claude', 'accounts.google.com': null, 'microsoft.com': 'Azure', 'azure.com': 'Azure' }
    const files: URL[] = []
    const walk = (d: URL) => { for (const e of readdirSync(d, { withFileTypes: true })) { const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d); if (e.isDirectory()) walk(u); else if (/\.ts$/.test(e.name)) files.push(u) } }
    walk(new URL('../src/', import.meta.url))
    const hosts = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/https:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)].map((m) => m[1])))
    expect(hosts.size).toBeGreaterThan(10)
    const unknown: string[] = []
    for (const h of hosts) {
      const key = Object.keys(names).sort((a, b) => b.length - a.length).find((k) => h === k || h.endsWith('.' + k))
      if (key === undefined) unknown.push(h)
      else if (names[key]) expect(page, `${h} -> ${names[key]}`).toContain(names[key] as string)
    }
    expect(unknown, 'new outside host: name it on privacy.html and in this map').toEqual([])
  })
  it('every shipped Python file and every destination set by an env value is named on the privacy page', () => {
    const page = readFileSync(new URL('../web/public/privacy.html', import.meta.url), 'utf8')
    // Python files ship too: any https host in them, and the Tuya cloud the code reaches through tinytuya (no URL in the source).
    const py = readdirSync(new URL('../../hoover/', import.meta.url)).filter((n) => n.endsWith('.py')).map((n) => readFileSync(new URL(`../../hoover/${n}`, import.meta.url), 'utf8'))
    expect(py.length).toBeGreaterThan(0)
    expect(py.some((t) => /tinytuya\.Cloud/.test(t))).toBe(true)
    expect(page, 'tinytuya.Cloud -> Tuya').toContain('Tuya')
    for (const t of py) for (const m of t.matchAll(/https?:\/\/([a-z0-9.-]+\.[a-z]{2,})/g)) expect.fail(`new host in a .py file: ${m[1]}: name it on privacy.html`)
    // Destinations that come from a setting, not a literal URL: setting -> the words the page must hold (null = the Hub's own address).
    const dest: Record<string, string | null> = { HC_MCP_URL: 'phone health endpoint', NTFY_URL: 'push service', FIRECRAWL_URL: 'Firecrawl', AZURE_SPEECH_REGION: 'Azure', APP_URL: null, HUB_URL: null }
    const files: URL[] = []
    const walk = (d: URL) => { for (const e of readdirSync(d, { withFileTypes: true })) { const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d); if (e.isDirectory()) walk(u); else if (/\.ts$/.test(e.name)) files.push(u) } }
    walk(new URL('../src/', import.meta.url))
    const seen = new Set(files.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(/env\.([A-Z_]*(?:URL|REGION|ENDPOINT|BASE|HOST))\b/g)].map((m) => m[1])))
    expect([...seen].filter((k) => !(k in dest)), 'new setting that points the Hub at a server: add it to this table and name it on privacy.html').toEqual([])
    for (const [k, name] of Object.entries(dest)) if (name) expect(page, `${k} -> ${name}`).toContain(name)
    // The link check and the health pull say what they send.
    for (const must of ['hoover and heater device IDs', 'health types and the dates', 'opens that page itself']) expect(page, must).toContain(must)
  })
  it('fix round 5 G: privacy.html and the two health questions name every record type the Hub requests (read from steps.ts), and say where page text goes', async () => {
    const { HEALTH_PLAIN, PULL_TYPES } = await import('../src/steps.js')
    expect(Object.keys(HEALTH_PLAIN).sort()).toEqual([...PULL_TYPES].sort())
    // Which names a text holds, longest first and each match cut out, so "resting heart rate" never counts as "heart rate".
    const names = (text: string): string[] => { let t = text.toLowerCase(); const out: string[] = []; for (const n of Object.values(HEALTH_PLAIN).sort((a, b) => b.length - a.length)) if (t.includes(n)) { out.push(n); t = t.split(n).join(' | ') } return out }
    expect(names('resting heart rate only')).not.toContain('heart rate') // the review's case: a longer name is not proof of the shorter one
    const page = readFileSync(new URL('../web/public/privacy.html', import.meta.url), 'utf8')
    const yaml = readFileSync(new URL('../setup/questions.yaml', import.meta.url), 'utf8')
    for (const key of ['HC_MCP_URL', 'HC_MCP_TOKEN']) {
      const why = new RegExp(`key: ${key}[\\s\\S]*?why: (.*)`).exec(yaml)?.[1] ?? ''
      for (const plain of Object.values(HEALTH_PLAIN)) expect(names(why), `${key} question names ${plain}`).toContain(plain)
    }
    for (const plain of Object.values(HEALTH_PLAIN)) expect(names(page), `privacy page names ${plain}`).toContain(plain)
    for (const must of ['sends the page text to Claude', 'sends the page title, an excerpt and the site name to the classifier service', 'Book fill sends the fetched book pages to Claude']) expect(page, must).toContain(must)
  })
  it('the classifier key question says what the key sends', () => {
    const yaml = readFileSync(new URL('../setup/questions.yaml', import.meta.url), 'utf8')
    const why = /key: TYPESAFE_API_KEY[\s\S]*?why: (.*)/.exec(yaml)?.[1] ?? ''
    for (const must of ['spoken and typed lines (including follow-ups)', 'owner name', 'lamp and room names', 'Pasted text and links']) expect(why, must).toContain(must)
  })
  it('the classifier key comes from the .env file only: the launch environment and a home key file turn nothing on', async () => {
    const { mkdtempSync, mkdirSync, writeFileSync } = await import('node:fs')
    const { tmpdir } = await import('node:os')
    const { join } = await import('node:path')
    const { jevKey } = await import('../src/mail/index.js')
    const { createTalkJev } = await import('../src/talk-jev.js')
    const home = mkdtempSync(join(tmpdir(), 'copy-home-'))
    mkdirSync(join(home, '.config')); writeFileSync(join(home, '.config/typesafe-key'), 'fake-key\n')
    vi.stubEnv('HOME', home); vi.stubEnv('USERPROFILE', home)
    vi.stubEnv('TYPESAFE_API_KEY', 'inherited-key')
    const hub = mkdtempSync(join(tmpdir(), 'copy-hub-'))
    const noKey = join(hub, '.env'); writeFileSync(noKey, 'HUB_FEATURES=\nHOME_NAME=x\n')
    // The same call server.ts makes (jevKey(process.env)), pointed at a temp .env.
    const key = jevKey(process.env, noKey)
    expect(key).toBeNull()
    expect(jevKey(process.env, join(hub, 'missing.env'))).toBeNull()
    writeFileSync(join(hub, 'bad.env'), 'TYPESAFE_API_KEY'); expect(jevKey(process.env, join(hub, 'bad.env'))).toBeNull()
    writeFileSync(join(hub, 'empty.env'), 'TYPESAFE_API_KEY=\n'); expect(jevKey(process.env, join(hub, 'empty.env'))).toBeNull()
    const doFetch = vi.fn()
    expect(await createTalkJev(key, doFetch as never).turn('i have a private appointment tomorrow', [], [])).toBeNull()
    expect(doFetch).not.toHaveBeenCalled()
    // The env object passed in is ignored whatever it holds.
    expect(jevKey({ TYPESAFE_API_KEY: 'from-env' }, noKey)).toBeNull()
    // Second case: the key is in the .env file, so the classifier is on.
    const withKey = join(hub, 'with.env'); writeFileSync(withKey, 'TYPESAFE_API_KEY=file-key\n')
    expect(jevKey(process.env, withKey)).toBe('file-key')
  })
  it('"how many in the spa" opens no card', () => {
    expect(matchCard(normalise('how many in the spa'))).toBeNull()
    expect(matchCard(normalise('how many people are in the spa right now'))).toBeNull()
  })
  it('the off reply says it is not part of this copy', () => {
    for (const f of NOT_SHIPPED) expect(offReply(f)).toMatch(/not part of this copy/)
  })
})

// Every shipped extra switched on, and HUB_FEATURES unset: the list the web page and the phone get must still leave the three out, and the pages built from it too.
describe.each([['every shipped extra listed', FEATURES.filter((f) => !NOT_SHIPPED.includes(f)).join(',')], ['HUB_FEATURES unset', undefined]])('copy: %s', (_n, env) => {
  const gone = /^(spa|cinema|pclog|pc)$/
  const features = async (): Promise<string[]> => {
    vi.stubEnv('HUB_FEATURES', env as string)
    if (env === undefined) delete process.env.HUB_FEATURES
    const web = (await (await createApi(openDb(':memory:')).request('/api/settings')).json()).features as string[]
    const phone = (await (await createDeskApi(createStore(openDb(':memory:')), { allowed: () => true, now: () => '2026-11-13T12:00:00.000Z' }).request('/api/desk/features')).json()).features as string[]
    expect(phone).toEqual(web)
    return web
  }
  it('the features list holds the other extras and none of the three', async () => {
    const f = await features()
    expect(f).toContain('hoover')
    expect(f.filter((x) => gone.test(x))).toEqual([])
  })
  it('no tile, card or menu entry is built for them', async () => {
    const f = await features()
    expect(TILE_IDS.life.filter((id: string) => tileShown(id, f))).not.toContain('spa')
    for (const pages of [LIFE_PAGES, WORK_PAGES]) for (const [tile, cards] of Object.entries(pages)) expect([tile, cardsFor(cards, f).filter((c: string) => gone.test(c))]).toEqual([tile, []])
    expect(cardsFor(LIFE_PAGES.spa, f)).toEqual([])
    expect(cardsFor(WORK_PAGES.hours, f)).not.toContain('pc')
    expect(MENU_NOW.filter((g: string) => gone.test(g))).toEqual([])
    const entry = MENU_TILES.find((t: { game: string }) => t.game === 'spa')
    expect(entry && MENU_NOW.includes(entry.game)).toBeFalsy()
    const c = await menuAppCard(createStore(openDb(':memory:')), 'spa', {} as never)
    expect(c).toMatchObject({ state: 'error', lines: ['Not available'] })
  })
})
