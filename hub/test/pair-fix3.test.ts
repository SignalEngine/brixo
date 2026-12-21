import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { readToken } from '../src/auth.js'
import { openDb } from '../src/db.js'
import { doctor } from '../src/doctor.js'
import { ingestBrixoSleep } from '../src/night.js'
import { startSetup } from '../src/pairing.js'
import { parseHealth } from '../src/pairHealth.js'

describe('H1: the setup page stays off where the asker cannot be checked', () => {
  it.each(['darwin', 'win32'] as const)('%s: no listener, one log line, null', (platform) => {
    const log: string[] = []
    const s = startSetup({ env: { HUB_SETUP: '1', HUB_SETUP_PORT: '29990' }, token: 'a'.repeat(64), rows: async () => [], platform, log: (l) => log.push(l) })
    expect(s).toBeNull()
    expect(log).toEqual(['setup page off: it needs Linux to check who is asking; run "hub pair" instead'])
  })
})

describe('H2: a named pipe at the token path is refused, not waited on', () => {
  it.skipIf(process.platform !== 'linux')('throws the unsafe message within 5 s', () => {
    const d = mkdtempSync(join(tmpdir(), 'hub-h2-'))
    execFileSync('mkfifo', [join(d, 'token')])
    const t = Date.now()
    expect(() => readToken(d)).toThrow(/is not safe/)
    expect(Date.now() - t).toBeLessThan(5000)
  })
})

describe('H3: a short staged fragment does not hide the phone night', () => {
  const stage = (db: ReturnType<typeof openDb>, s: string, e: string) => db.prepare("INSERT INTO sleep_sessions (start, end, duration_s, stages) VALUES (?, ?, ?, '[{\"stage\":\"deep\",\"start\":\"x\",\"end\":\"y\"}]')").run(s, e, (Date.parse(e) - Date.parse(s)) / 1000)
  const rows = (db: ReturnType<typeof openDb>) => db.prepare('SELECT start, end, stages FROM sleep_sessions').all()
  it('staged 23:00-23:40 + phone 22:00-05:30: phone row saved, one row', () => {
    const db = openDb(':memory:')
    stage(db, '2026-12-08T23:00:00.000Z', '2026-12-08T23:40:00.000Z')
    ingestBrixoSleep(db, '2026-12-08T22:00:00.000Z', '2026-12-09T05:30:00.000Z', 450)
    expect(rows(db)).toEqual([{ start: '2026-12-08T22:00:00.000Z', end: '2026-12-09T05:30:00.000Z', stages: '[]' }])
  })
  it('staged covering at least half keeps the staged night', () => {
    const db = openDb(':memory:')
    stage(db, '2026-12-08T22:00:00.000Z', '2026-12-09T05:30:00.000Z')
    ingestBrixoSleep(db, '2026-12-08T22:00:00.000Z', '2026-12-09T05:30:00.000Z', 450)
    expect(rows(db)).toHaveLength(1)
    expect((rows(db)[0] as { stages: string }).stages).not.toBe('[]')
  })
})

describe('H4: fractional seconds of any length are accepted', () => {
  it('2026-03-02T22:00:00.123456Z', () => {
    const p = parseHealth({ connected: true, day: '2026-03-02', steps: null, sleep: { start: '2026-03-02T22:00:00.123456Z', end: '2026-03-03T05:00:00Z', minutes: 420 } })
    expect(p).not.toBeNull()
  })
})

describe('H5: doctor stops reading a page that never ends', () => {
  const socks = new Set<import('node:net').Socket>()
  let srv: ReturnType<typeof createServer>
  const timers: NodeJS.Timeout[] = []
  afterEach(async () => { timers.forEach(clearInterval); socks.forEach((s) => s.destroy()); await new Promise((r) => srv.close(r)) })
  it('an endless body with the title first is ok within 3 s', async () => {
    srv = createServer((_, res) => {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.write('<html><head><title>Life Hub</title></head><body>')
      const chunk = Buffer.alloc(16 * 1024, 'x')
      const t = setInterval(() => res.write(chunk), 10); timers.push(t)
      res.on('close', () => clearInterval(t))
    })
    srv.on('connection', (s) => { socks.add(s); s.on('error', () => {}) })
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r))
    const port = (srv.address() as { port: number }).port
    const dir = mkdtempSync(join(tmpdir(), 'hub-h5-'))
    const t0 = Date.now()
    const out = await doctor({ dataDir: dir, port, env: {}, tailscale: async () => ({ state: 'missing', problem: 'p', fix: 'f' }), node: '24.1.0', exec: async () => ({ ok: true, stdout: '' }) })
    expect(out.find((r) => r.name === 'Hub')?.status).toBe('ok')
    expect(Date.now() - t0).toBeLessThan(3000)
  })
})
