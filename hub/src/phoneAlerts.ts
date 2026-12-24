import type { IncomingMessage } from 'node:http'
import type { DatabaseSync } from 'node:sqlite'
import type { Duplex } from 'node:stream'
import { WebSocket, WebSocketServer } from 'ws'
import { chatUrl, type NtfyPush } from './ntfy.js'
import type { Store } from './store.js'
import { ALERTS_PATH, pathOf, sameOrigin } from './voiceRelay.js'

// Alerts through the Brixo app, text and spoken clips: an outbox the phone acks, with ntfy as the fallback. Log lines carry ids and states, never the text.
export const ALERT_DEVICE = /^[0-9a-f]{32}$/
export const TEST_ALERT = 'Test alert from Brixo. It works.'
export const SPOKEN_TEST = 'This is Brixo. You can hear me in your headphones.'
const TEST_BY_NTFY = 'The Brixo app did not answer. This test came through ntfy.'
const TTL_MS = 12 * 3_600_000
const FALLBACK_MS = 60_000
const RETRY_MS = 5 * 60_000
const KEEP_MS = 14 * 86_400_000
const DAY_MS = 86_400_000
const BEAT_MS = 45_000
const REPLAY_MAX = 20
const CLIP_KEEP_MS = 3_600_000
const CLIP_RESULTS = ['played', 'stopped', 'no-headphones', 'busy', 'late', 'failed']
const CLIP_WHY = ['download', 'decode', 'prefer', 'route', 'start']

type Row = { id: number; created_at: number; message: string; title: string | null; priority: number | null; click: string | null; clip: number }
// Named, never *: the audio blob is read by clip(id) alone.
const COLS = 'id, created_at, message, title, priority, click, audio IS NOT NULL AS clip'
export type AlertStatus = {
  phone: 'none' | 'online' | 'offline'; name: string; lastAckAt: string | null
  last24h: { app: number; ntfy: number; expired: number; open: number; slowestAckS: number | null }
}
export type PhoneAlerts = ReturnType<typeof createPhoneAlerts>

// The keys of the phone's state an ack may carry, each with its type.
const STATE = { screenOn: 'boolean', doze: 'boolean', exempt: 'boolean', delayMs: 'number', notify: 'boolean' } as const
function cleanState(v: unknown): Record<string, unknown> {
  const o = (v ?? {}) as Record<string, unknown>
  return Object.fromEntries(Object.entries(STATE).filter(([k, t]) => typeof o[k] === t && (t !== 'number' || Number.isFinite(o[k]))).map(([k]) => [k, o[k]]))
}

export function createPhoneAlerts(d: { db: DatabaseSync; store: Store; ntfy: { push(p: NtfyPush): Promise<void> }; hasNtfy: boolean; appUrl: string; now?: () => string; beatMs?: number }) {
  const { db, store, ntfy, hasNtfy } = d
  const nowMs = () => (d.now ? Date.parse(d.now()) : Date.now())
  const phone = () => store.getSetting('alert_phone', '')
  // The claimed phone said (in `hello`) that it has headphones ticked.
  const clips = () => !!phone() && store.getSetting('alert_phone_clips', '') === 'true'
  const set = (key: string, value: string) => store.setSetting(key, value)
  let link: WebSocket | null = null
  let linkDevice = ''
  let busy = false
  let testTimer: ReturnType<typeof setTimeout> | undefined

  const online = () => !!link && link.readyState === WebSocket.OPEN && linkDevice === phone()
  const drop = () => { const old = link; link = null; linkDevice = ''; old?.terminate() }
  // The path and query of a link on the Hub itself; anywhere else the app opens the chat.
  const pathIn = (click: string | null) => {
    if (!click) return null
    try { const u = new URL(click); return u.origin === new URL(d.appUrl).origin ? u.pathname + u.search : null } catch { return null }
  }
  const send = (r: Row) => {
    if (!online()) return
    link!.send(JSON.stringify({ t: 'alert', id: r.id, at: r.created_at, message: r.message, title: r.title ?? 'Brixo', path: pathIn(r.click), ...(r.clip ? { clip: true } : {}) }))
    db.prepare('UPDATE phone_alerts SET sent_at = ? WHERE id = ?').run(nowMs(), r.id)
    console.log(`phone alert ${r.id}: sent`)
  }
  const insert = (p: NtfyPush): Row => {
    const at = nowMs()
    const r = db.prepare('INSERT INTO phone_alerts (created_at, message, title, priority, click, expires_at, audio, clip_result) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(at, p.message, p.title ?? null, p.priority ?? null, p.click ?? null, at + TTL_MS, p.audio ?? null, p.audio ? '' : null)
    return { id: Number(r.lastInsertRowid), created_at: at, message: p.message, title: p.title ?? null, priority: p.priority ?? null, click: p.click ?? null, clip: p.audio ? 1 : 0 }
  }
  const clip = (id: number): Buffer | null => {
    const r = db.prepare('SELECT audio FROM phone_alerts WHERE id = ?').get(id) as { audio: Uint8Array | null } | undefined
    return r?.audio ? Buffer.from(r.audio) : null
  }
  const expire = (at: number) => db.prepare("UPDATE phone_alerts SET via = 'expired' WHERE via IS NULL AND expires_at <= ?").run(at)

  async function push(p: NtfyPush): Promise<void> {
    if (!phone() || (p.audio && !clips() && hasNtfy)) return ntfy.push(p)
    send(insert(clips() ? p : { ...p, audio: null }))
  }

  function replay() {
    const at = nowMs()
    expire(at)
    const rows = db.prepare(`SELECT ${COLS} FROM phone_alerts WHERE via IS NULL AND created_at <= ? ORDER BY id`).all(at) as Row[]
    const summary = (r: Row) => (r.title === 'Brixo' && Number(/^And (\d+) more in the chat$/.exec(r.message)?.[1])) || 0
    const alerts = rows.filter((r) => !summary(r))
    if (alerts.length > REPLAY_MAX) {
      const old = [...rows.filter(summary), ...alerts.slice(0, -REPLAY_MAX)] // an earlier summary goes into the new one
      for (const r of old) db.prepare("UPDATE phone_alerts SET via = 'expired' WHERE id = ?").run(r.id)
      rows.splice(0, rows.length, ...alerts.slice(-REPLAY_MAX), insert({ message: `And ${old.reduce((n, r) => n + (summary(r) || 1), 0)} more in the chat`, title: 'Brixo', click: chatUrl(d.appUrl) }))
    }
    rows.forEach(send)
  }

  function receive(raw: string, ws: WebSocket) {
    let m: { t?: unknown; id?: unknown; exempt?: unknown; state?: unknown; clips?: unknown; result?: unknown; why?: unknown } | null
    try { m = JSON.parse(raw) } catch { return }
    if (!m || typeof m !== 'object') return
    if (m.t === 'hello') {
      if (typeof m.exempt === 'boolean') set('alert_phone_exempt', String(m.exempt))
      set('alert_phone_clips', String(m.clips === true)) // an older app sends none
      return
    }
    if (!Number.isInteger(m.id)) return
    const id = m.id as number
    if (m.t === 'got') {
      const open = db.prepare('UPDATE phone_alerts SET granted_at = COALESCE(granted_at, ?) WHERE id = ? AND via IS NULL').run(nowMs(), id).changes
      ws.send(JSON.stringify({ t: open ? 'show' : 'drop', id }))
    } else if (m.t === 'ack') {
      const state = cleanState(m.state)
      if (typeof state.exempt === 'boolean') set('alert_phone_exempt', String(state.exempt))
      if (state.notify === false) return // notifications are blocked: nothing was shown, so the fallback sends it
      const r = db.prepare("UPDATE phone_alerts SET acked_at = ?, phone_state = ?, via = COALESCE(via, 'app') WHERE id = ? AND acked_at IS NULL AND (via IS NULL OR via = 'ntfy')")
        .run(nowMs(), JSON.stringify(state), id)
      if (r.changes) console.log(`phone alert ${id}: acked`)
    } else if (m.t === 'clip') {
      if (typeof m.result !== 'string' || !CLIP_RESULTS.includes(m.result)) return
      const result = m.result === 'failed' && typeof m.why === 'string' && CLIP_WHY.includes(m.why) ? `failed:${m.why}` : m.result
      if (db.prepare("UPDATE phone_alerts SET clip_result = ? WHERE id = ? AND clip_result = ''").run(result, id).changes) console.log(`phone alert ${id}: clip ${result}`)
    }
  }

  async function tick(now: string): Promise<void> {
    if (busy) return
    busy = true
    try {
      const at = Date.parse(now)
      expire(at)
      db.prepare('DELETE FROM phone_alerts WHERE created_at < ?').run(at - KEEP_MS)
      db.prepare('UPDATE phone_alerts SET audio = NULL WHERE audio IS NOT NULL AND created_at < ?').run(at - CLIP_KEEP_MS)
      if (!hasNtfy) return
      const due = db.prepare(`SELECT ${COLS}, fallback_tried_at FROM phone_alerts WHERE via IS NULL AND COALESCE(granted_at, created_at) <= ? AND (fallback_tried_at IS NULL OR fallback_tried_at <= ?) ORDER BY id`)
        .all(at - FALLBACK_MS, at - RETRY_MS) as (Row & { fallback_tried_at: number | null })[]
      for (const r of due) {
        // Claimed before the send, so a `got` that arrives meanwhile is answered with drop. An ack or a `show` may have come while an earlier row was sending.
        if (!db.prepare("UPDATE phone_alerts SET via = 'ntfy', fallback_tried_at = ? WHERE id = ? AND via IS NULL AND COALESCE(granted_at, created_at) <= ?").run(at, r.id, at - FALLBACK_MS).changes) continue
        const test = r.message === TEST_ALERT || r.message === SPOKEN_TEST // by ntfy it proves nothing about the app, so it says so, silently
        const audio = !test && r.fallback_tried_at === null && r.clip ? clip(r.id) : null // the first try carries the clip, later ones the text
        try {
          await ntfy.push({ ...(audio ? { audio } : {}), message: test ? TEST_BY_NTFY : r.message, ...(r.title !== null ? { title: r.title } : {}), ...(r.priority !== null ? { priority: r.priority } : {}), ...(r.click !== null ? { click: r.click } : {}) })
          console.log(`phone alert ${r.id}: sent by ntfy`)
        } catch (e) {
          if (e instanceof Error && e.message === 'ntfy 429') continue // rate limited counts as sent: the chat has it (as deskFirst does)
          const now = db.prepare("UPDATE phone_alerts SET via = CASE WHEN acked_at IS NULL THEN NULL ELSE 'app' END WHERE id = ? AND via = 'ntfy' RETURNING via").get(r.id)
          if (now && now.via === null) send(r) // the phone may have connected meanwhile, and its replay left this row out
          console.error(`phone alert ${r.id}: ntfy fallback failed`, e instanceof Error ? e.message : 'error')
        }
      }
    } finally { busy = false }
  }

  // Follows laptop.ts attach: refused before the upgrade, and one phone at a time.
  function attach(server: { on(ev: 'upgrade', fn: (req: IncomingMessage, sock: Duplex, head: Buffer) => void): unknown }, o: { allowed: (req: IncomingMessage) => boolean }) {
    const wss = new WebSocketServer({ noServer: true, maxPayload: 4096 })
    server.on('upgrade', (req, sock, head) => {
      if (pathOf(req) !== ALERTS_PATH) return
      sock.on('error', () => {}) // Node takes its own listener off before 'upgrade': a reset during a refusal would stop the Hub
      const refuse = (line: string) => void sock.end(`HTTP/1.1 ${line}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`)
      if (!sameOrigin(req)) return refuse('403 Forbidden')
      if (!o.allowed(req)) return refuse('401 Unauthorized')
      const device = new URL(req.url!, 'http://x').searchParams.get('device') ?? ''
      if (!ALERT_DEVICE.test(device)) return refuse('400 Bad Request')
      if (device !== phone()) return refuse('409 Conflict')
      wss.handleUpgrade(req, sock, head, (ws) => {
        drop()
        link = ws
        linkDevice = device
        const seen = () => set('alert_phone_seen', new Date(nowMs()).toISOString())
        let alive = true
        // A sleeping phone leaves the socket looking open: drop it when a ping goes unanswered. OkHttp hides pings from the app, so a text beat goes too.
        const beat = setInterval(() => { if (!alive) return ws.terminate(); alive = false; ws.ping(); ws.send('{"t":"beat"}') }, d.beatMs ?? BEAT_MS)
        beat.unref()
        ws.on('pong', () => { alive = true; if (link === ws) seen() })
        ws.on('error', () => {})
        ws.on('close', () => { clearInterval(beat); if (link === ws) { link = null; linkDevice = '' } })
        ws.on('message', (raw) => { if (link === ws) receive(String(raw), ws) })
        seen()
        replay()
      })
    })
  }

  function status(): AlertStatus {
    const since = nowMs() - DAY_MS
    const n = db.prepare(`SELECT COALESCE(SUM(via = 'app'), 0) AS app, COALESCE(SUM(via = 'ntfy'), 0) AS ntfy, COALESCE(SUM(via = 'expired'), 0) AS expired,
      COALESCE(SUM(via IS NULL), 0) AS open, MAX(acked_at - created_at) AS slowest FROM phone_alerts WHERE created_at >= ?`).get(since) as { app: number; ntfy: number; expired: number; open: number; slowest: number | null }
    const last = db.prepare('SELECT MAX(acked_at) AS at FROM phone_alerts').get() as { at: number | null }
    return {
      phone: !phone() ? 'none' : online() ? 'online' : 'offline', name: store.getSetting('alert_phone_name', ''),
      lastAckAt: last.at === null ? null : new Date(last.at).toISOString(),
      last24h: { app: n.app, ntfy: n.ntfy, expired: n.expired, open: n.open, slowestAckS: n.slowest === null ? null : Math.round(n.slowest / 1000) },
    }
  }

  // One phone gets the alerts: the last one turned on wins.
  function claim(device: string, name: string) {
    if (device !== phone()) { set('alert_phone_seen', ''); set('alert_phone_exempt', ''); set('alert_phone_clips', '') }
    set('alert_phone', device)
    set('alert_phone_name', name)
    if (linkDevice !== device) drop()
  }

  function release(device: string) {
    if (device !== phone()) return
    for (const k of ['alert_phone', 'alert_phone_name', 'alert_phone_seen', 'alert_phone_exempt', 'alert_phone_clips']) set(k, '')
    drop()
  }

  // shortcut: a Hub restart loses a delayed test.
  function test(inS: 0 | 300) {
    const go = () => void push({ message: TEST_ALERT }).catch((e) => console.error('test alert failed', e instanceof Error ? e.message : 'error'))
    if (!inS) return go()
    clearTimeout(testTimer)
    testTimer = setTimeout(go, inS * 1000)
    testTimer.unref?.()
  }

  return { push, clips, clip, ready: () => !!phone() || hasNtfy, tick, attach, status, claim, release, test }
}
