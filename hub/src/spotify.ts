import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { APP_URL } from './focus.js'

// Spotify Web API over plain fetch. PKCE: no client secret exists anywhere; tokens stay in hub/data (gitignored, mode 600).
export const REDIRECT_URI = new URL('/api/spotify/callback', APP_URL).href
const SCOPES = 'user-modify-playback-state user-read-playback-state'
const AUTH = 'https://accounts.spotify.com/authorize'
const TOKEN = 'https://accounts.spotify.com/api/token'
const API = 'https://api.spotify.com/v1'
const STATE_MS = 10 * 60_000
const TOKEN_PATH = fileURLToPath(new URL('../data/spotify-token.json', import.meta.url))

export const NOT_CONNECTED = "Spotify isn't connected yet — open Hub → Life → Music & lights → Connect."
export const NO_DEVICE = 'Open Spotify on a device first.'
const FORBIDDEN = 'Spotify said no — Premium needed.'
const BUSY = 'Spotify is busy — try in a minute.'
const DOWN = "Couldn't reach Spotify. Try again."
const SIGNED_OUT = 'Spotify signed out — connect again.'
const DEVICE_VOLUME = 'Volume is set on the device.'

export type SpotifyCmd = { cmd: 'play' | 'pause' | 'next' | 'previous' | 'volume'; query?: string; volume?: number }
export type SpotifyCode = 'not_connected' | 'signed_out' | 'no_device' | 'forbidden' | 'busy' | 'not_found' | 'error'
export type SpotifyResult = { ok: boolean; reply: string; code?: SpotifyCode }
export type SpotifyStatus =
  | { connected: false; signedOut?: boolean }
  | { connected: true; playing: boolean; device: { name: string; volume: number | null; supportsVolume: boolean } | null; track: { id: string; title: string; artist: string } | null }
export type Spotify = {
  loginUrl(): string | null // null = no SPOTIFY_CLIENT_ID
  callback(q: { code?: string; state?: string; error?: string }): Promise<'ok' | 'denied' | 'expired'>
  status(): Promise<SpotifyStatus>
  command(c: SpotifyCmd): Promise<SpotifyResult>
}

type Token = { access: string; refresh: string; expiresAt: number }
type Device = { id: string | null; name: string; is_restricted?: boolean; volume_percent: number | null; supports_volume?: boolean }
class Http extends Error { constructor(readonly status: number) { super(`spotify ${status}`) } }
class SignedOut extends Error {}

export function createSpotify(o: { clientId?: string; fetch?: typeof fetch; tokenPath?: string; now?: () => number } = {}): Spotify {
  const clientId = 'clientId' in o ? o.clientId : process.env.SPOTIFY_CLIENT_ID
  const f = o.fetch ?? fetch, path = o.tokenPath ?? TOKEN_PATH, now = o.now ?? Date.now
  const pending = new Map<string, { verifier: string; at: number }>() // in memory: a Hub restart drops them, and the callback then says expired
  let signedOut = false
  let refreshing: Promise<string> | null = null // one refresh at a time: a second one would send the old refresh token and could sign him out

  const read = (): Token | null => {
    try {
      const t = JSON.parse(readFileSync(path, 'utf8')) as Token
      return typeof t.access === 'string' && typeof t.refresh === 'string' && typeof t.expiresAt === 'number' ? t : null
    } catch { return null }
  }
  const save = (t: Token) => {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, JSON.stringify(t), { mode: 0o600 })
    chmodSync(path, 0o600) // the mode option only applies when the file is new
    signedOut = false
  }
  const tokenCall = async (form: Record<string, string>) => {
    const res = await f(TOKEN, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(form).toString() })
    const j = (await res.json().catch(() => null)) as { access_token?: string; refresh_token?: string; expires_in?: number; error?: string } | null
    return { ok: res.ok && typeof j?.access_token === 'string', j }
  }
  // The access token for one call, refreshed when it has under a minute left. null = not connected.
  const access = async (): Promise<string | null> => {
    const t = read()
    if (!t) return null
    if (t.expiresAt - now() > 60_000) return t.access
    if (!clientId) return null
    refreshing ??= (async () => {
      const { ok, j } = await tokenCall({ grant_type: 'refresh_token', refresh_token: t.refresh, client_id: clientId })
      if (!ok) {
        if (j?.error === 'invalid_grant') { rmSync(path, { force: true }); signedOut = true; throw new SignedOut() }
        throw new Http(502)
      }
      const next = { access: j!.access_token!, refresh: j!.refresh_token ?? t.refresh, expiresAt: now() + (j!.expires_in ?? 3600) * 1000 } // Spotify may omit refresh_token: the old one stays valid
      save(next)
      return next.access
    })().finally(() => { refreshing = null })
    return refreshing
  }
  // One API call. Returns the parsed body, or null for 204. Throws Http on any other non-2xx.
  const api = async (token: string, method: string, route: string, body?: unknown): Promise<unknown> => {
    const res = await f(`${API}${route}`, { method, headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'content-type': 'application/json' }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!res.ok) throw new Http(res.status)
    return res.status === 204 ? null : await res.json().catch(() => null)
  }
  const devices = async (token: string): Promise<Device[]> =>
    (((await api(token, 'GET', '/me/player/devices')) as { devices?: Device[] } | null)?.devices ?? []).filter((d) => d.id && !d.is_restricted)
  const shape = (d: Device) => ({ name: String(d.name), volume: typeof d.volume_percent === 'number' ? d.volume_percent : null, supportsVolume: d.supports_volume !== false })

  const status = async (): Promise<SpotifyStatus> => {
    let token: string | null
    try { token = await access() } catch (e) { if (e instanceof SignedOut) return { connected: false, signedOut: true }; throw new Error('spotify unavailable') }
    if (!token) return signedOut ? { connected: false, signedOut: true } : { connected: false }
    try {
      const p = (await api(token, 'GET', '/me/player')) as { is_playing?: boolean; device?: Device | null; item?: { id?: string; name?: string; artists?: { name?: string }[] } | null } | null
      if (!p || !p.device) { // 204: nothing active. An idle device can still take a command (it is transferred to), so it is listed.
        const ds = await devices(token)
        return { connected: true, playing: false, device: ds.length === 1 ? shape(ds[0]) : null, track: null }
      }
      const it = p.item
      return { connected: true, playing: !!p.is_playing, device: shape(p.device), track: it?.id && it.name ? { id: it.id, title: it.name, artist: (it.artists ?? []).map((a) => a.name).filter(Boolean).join(', ') } : null }
    } catch {
      throw new Error('spotify unavailable')
    }
  }

  return {
    loginUrl() {
      if (!clientId) return null
      const t = now()
      for (const [k, v] of pending) if (t - v.at > STATE_MS) pending.delete(k)
      const state = randomBytes(24).toString('base64url'), verifier = randomBytes(48).toString('base64url')
      pending.set(state, { verifier, at: t })
      const q = new URLSearchParams({ client_id: clientId, response_type: 'code', redirect_uri: REDIRECT_URI, scope: SCOPES, state, code_challenge_method: 'S256', code_challenge: createHash('sha256').update(verifier).digest('base64url') })
      return `${AUTH}?${q}`
    },
    async callback(q) {
      const p = q.state ? pending.get(q.state) : undefined
      if (q.state) pending.delete(q.state) // one use
      if (!p || now() - p.at > STATE_MS || !clientId) return 'expired'
      if (q.error || !q.code) return 'denied'
      try {
        const { ok, j } = await tokenCall({ grant_type: 'authorization_code', code: q.code, redirect_uri: REDIRECT_URI, client_id: clientId, code_verifier: p.verifier })
        if (!ok || !j!.refresh_token) return 'expired'
        save({ access: j!.access_token!, refresh: j!.refresh_token, expiresAt: now() + (j!.expires_in ?? 3600) * 1000 })
        return 'ok'
      } catch { return 'expired' }
    },
    status,
    async command(c) {
      try {
        const token = await access()
        if (!token) return signedOut ? { ok: false, code: 'signed_out', reply: SIGNED_OUT } : { ok: false, code: 'not_connected', reply: NOT_CONNECTED }
        let play: unknown, reply = c.cmd === 'play' ? 'Playing.' : c.cmd === 'pause' ? 'Paused.' : c.cmd === 'next' ? 'Skipped.' : c.cmd === 'previous' ? 'Back one.' : ''
        const query = c.cmd === 'play' ? c.query?.trim() : undefined
        if (query) {
          // He said "playlist": search without the word and take the first playlist. Otherwise the first track.
          const wantsList = /\bplaylist\b/i.test(query)
          const q = (wantsList && query.replace(/\bplaylist\b/gi, ' ').replace(/\s+/g, ' ').trim()) || query
          const s = (await api(token, 'GET', `/search?${new URLSearchParams({ q, type: 'track,playlist', limit: '5' })}`)) as { tracks?: { items?: ({ uri?: string; name?: string } | null)[] }; playlists?: { items?: ({ uri?: string; name?: string } | null)[] } } | null
          const track = s?.tracks?.items?.find((x) => x?.uri), list = s?.playlists?.items?.find((x) => x?.uri)
          if (!track && !list) return { ok: false, code: 'not_found', reply: `Nothing found for '${query}'.` }
          const pick = wantsList ? list ?? track : track ?? list
          play = pick === track ? { uris: [track!.uri] } : { context_uri: list!.uri }
          reply = `Playing ${pick!.name ?? query}.`
        }
        const vol = Math.max(0, Math.min(100, Math.round(c.volume ?? 0)))
        if (c.cmd === 'volume') reply = `Volume ${vol}%.`
        const send = () =>
          c.cmd === 'play' ? api(token, 'PUT', '/me/player/play', play)
          : c.cmd === 'pause' ? api(token, 'PUT', '/me/player/pause')
          : c.cmd === 'volume' ? api(token, 'PUT', `/me/player/volume?volume_percent=${vol}`)
          : api(token, 'POST', `/me/player/${c.cmd}`)
        try {
          await send()
        } catch (e) {
          if (!(e instanceof Http) || e.status !== 404) throw e
          // No active device. Exactly one device open: move playback to it and try once more.
          const ds = await devices(token)
          if (ds.length !== 1) return { ok: false, code: 'no_device', reply: NO_DEVICE }
          await api(token, 'PUT', '/me/player', { device_ids: [ds[0].id] })
          try { await send() } catch (e2) { if (e2 instanceof Http && e2.status === 404) return { ok: false, code: 'no_device', reply: NO_DEVICE }; throw e2 }
        }
        return { ok: true, reply }
      } catch (e) {
        if (e instanceof SignedOut) return { ok: false, code: 'signed_out', reply: SIGNED_OUT }
        if (e instanceof Http && e.status === 403) {
          // A device that cannot set volume also answers 403: that is not a Premium problem.
          if (c.cmd === 'volume') { const s = await status().catch(() => null); if (s?.connected && s.device && !s.device.supportsVolume) return { ok: false, code: 'forbidden', reply: DEVICE_VOLUME } }
          return { ok: false, code: 'forbidden', reply: FORBIDDEN }
        }
        if (e instanceof Http && e.status === 429) return { ok: false, code: 'busy', reply: BUSY }
        console.error('spotify failed', e instanceof Http ? e.status : 'error') // never the token or his search words
        return { ok: false, code: 'error', reply: DOWN }
      }
    },
  }
}
