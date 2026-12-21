import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { couldntOpen, notConnected, TAP_FAILED } from '../desk/lines'
import { segs, stepVolume } from '../lightsView'
import type { SpotifyCmd, SpotifyStatus } from '../types'
import { PLAY_PATH } from './HooverCard'

const PATHS = { play: PLAY_PATH, pause: 'M8 5v14M16 5v14', previous: 'M6 5v14M19 5L9 12l10 7z', next: 'M18 5v14M5 5l10 7-10 7z' }
const Icon = (p: { name: keyof typeof PATHS }) => (
  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={PATHS[p.name]} /></svg>
)

// Pure view so it can be rendered without hooks: the card below owns the fetching.
// failed = the status could not be loaded; error = the line a command came back with.
export function SpotifyView(p: { status: SpotifyStatus | null; failed: boolean; busy: boolean; error: string; query: string; onQuery: (q: string) => void; press: (c: SpotifyCmd) => void; retry?: () => void; desk?: boolean }) {
  const s = p.status
  if (!s) return (
    <div class="list">
      <h3>Spotify</h3>
      {p.failed ? <><p class="notice">{p.desk ? couldntOpen('Spotify') : "Couldn't reach Spotify. Try again."}</p>{p.retry && <button class="key" type="button" onClick={p.retry}>Try again</button>}</> : <p class="muted">Checking Spotify…</p>}
    </div>
  )
  if (!s.connected) return (
    <div class="list">
      <h3>Spotify</h3>
      <p class="notice">{p.desk ? notConnected('Spotify', 'Music') : s.signedOut ? 'Spotify signed out — connect again.' : "Spotify isn't connected yet."}</p>
      {!p.desk && <a class="key go" href="/api/spotify/login">Connect Spotify</a>}
    </div>
  )
  const off = p.busy || !s.device
  const vol = s.device?.supportsVolume && s.device.volume !== null ? s.device.volume : null
  const q = p.query.trim()
  return (
    <div class="list sp">
      <h3>Spotify</h3>
      {p.error && <p class="notice err" role="alert">{p.error}</p>}
      <section class="hv-display" aria-label="Now playing" aria-live="polite">
        <div class="hv-top">
          <div class="sp-now" key={s.track?.id ?? 'none'}>
            <div class="sp-title">{s.track ? s.track.title : 'Nothing playing.'}</div>
            {s.track && <div class="sp-artist">{s.track.artist}</div>}
          </div>
          <span class={`sp-eq${s.playing ? ' sp-on' : ''}`} aria-hidden="true"><i /><i /><i /></span>
        </div>
        {s.device && <p class="hv-line">{s.device.name}</p>}
      </section>
      {!s.device && <p class="notice">Open Spotify on a device first.</p>}
      <div class="sp-keys">
        <button class="key" type="button" disabled={off} aria-label="Previous" onClick={() => p.press({ cmd: 'previous' })}><Icon name="previous" /></button>
        <button class="key" type="button" disabled={off} aria-label={s.playing ? 'Pause' : 'Play'} onClick={() => p.press({ cmd: s.playing ? 'pause' : 'play' })}><Icon name={s.playing ? 'pause' : 'play'} /></button>
        <button class="key" type="button" disabled={off} aria-label="Next" onClick={() => p.press({ cmd: 'next' })}><Icon name="next" /></button>
      </div>
      {vol !== null ? (
        <div class="sp-vol">
          <button class="key-sm" type="button" disabled={off || vol <= 0} aria-label={`Volume down, now ${vol}%`} onClick={() => p.press({ cmd: 'volume', volume: stepVolume(vol, -1) })}>−</button>
          <div class="hv-batt" role="img" aria-label={`Volume ${vol} percent`}>{Array.from({ length: 10 }, (_, i) => <span key={i} class={`hv-seg${i < segs(vol) ? ' hv-lit' : ''}`} />)}</div>
          <button class="key-sm" type="button" disabled={off || vol >= 100} aria-label={`Volume up, now ${vol}%`} onClick={() => p.press({ cmd: 'volume', volume: stepVolume(vol, 1) })}>+</button>
        </div>
      ) : s.device && <p class="notice">Volume is set on the device.</p>}
      {!p.desk && <form class="sp-search" onSubmit={(e) => { e.preventDefault(); if (q && !off) p.press({ cmd: 'play', query: q }) }}>
        <label class="field">Play something<input type="search" name="q" maxLength={80} autocomplete="off" enterkeyhint="go" value={p.query} onInput={(e) => p.onQuery((e.currentTarget as HTMLInputElement).value)} /></label>
        <button class="key" type="submit" disabled={off || !q}>Play</button>
      </form>}
    </div>
  )
}

// The Lights refresh rule: every 10 s while the page is on screen, when he comes back to it, and 600 ms after an action. stop() ends all three. The desk card does not poll: only the read-back.
export function refresher(refetch: () => void, polls = true) {
  let later: ReturnType<typeof setTimeout> | undefined
  const tick = () => { if (document.visibilityState === 'visible') refetch() }
  const poll = polls ? setInterval(tick, 10_000) : undefined
  if (polls) document.addEventListener('visibilitychange', tick)
  return {
    after: () => { clearTimeout(later); later = setTimeout(refetch, 600) },
    stop: () => { clearInterval(poll); clearTimeout(later); document.removeEventListener('visibilitychange', tick) },
  }
}

export function SpotifyCard(p: { desk?: boolean }) {
  const [status, setStatus] = useState<SpotifyStatus | null>(null)
  const [failed, setFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [query, setQuery] = useState('')
  const load = () => { setFailed(false); api.spotifyState().then(setStatus).catch(() => setFailed(true)) }
  const fresh = useRef<ReturnType<typeof refresher> | undefined>(undefined)
  useEffect(() => {
    load()
    fresh.current = refresher(() => { api.spotifyState().then(setStatus).catch(() => {}) }, !p.desk)
    return () => fresh.current?.stop()
  }, [])
  const press = async (c: SpotifyCmd) => {
    setBusy(true); setError('')
    try {
      const r = await api.spotifyAct(c)
      if (r.status) setStatus(r.status)
      if ('query' in c) setQuery('')
    } catch (e) {
      setError(p.desk ? TAP_FAILED : e instanceof ApiError && e.detail && e.status !== 400 ? e.detail : "Couldn't reach Spotify. Try again.")
      api.spotifyState().then(setStatus).catch(() => {}) // signed out or the device went away: show what is true now
    } finally { setBusy(false); fresh.current?.after() } // the read-back, once Spotify has had time to change
  }
  return <SpotifyView status={status} failed={failed && !status} busy={busy} error={error} query={query} onQuery={setQuery} press={(c) => void press(c)} retry={p.desk ? undefined : load} desk={p.desk} />
}
