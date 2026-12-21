import { useEffect, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { hooverLine, hooverMode, hooverWord, roomIcon, type RoomIcon } from '../hooverView'
import type { HooverAction, HooverState } from '../types'

const PATHS: Record<RoomIcon | 'house', string> = {
  bed: 'M3 18v-7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v7M3 14h18M6 9V6h5v3',
  bath: 'M4 12h16v2a5 5 0 0 1-5 5H9a5 5 0 0 1-5-5zM6 12V6a2 2 0 0 1 4 0M7 19l-1 2M17 19l1 2',
  sofa: 'M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v4H3zM5 17v2M19 17v2',
  kitchen: 'M7 3v8M5 3v4a2 2 0 0 0 4 0V3M7 11v10M16 3c-2 0-3 3-3 6s1 3 3 3v9',
  room: 'M4 20V6l8-3 8 3v14M9 20v-6h6v6',
  house: 'M4 11l8-6 8 6v8h-5v-5H9v5H4z',
}
const HOOVER_TRIAL = 'Your free Tuya cloud trial has ended. Extend it at iot.tuya.com, under Cloud, then IoT Core.'
export const PLAY_PATH = 'M7 5l12 7-12 7z'
function Icon(p: { name: RoomIcon | 'house' | 'all'; size: number }) {
  return (
    <svg width={p.size} height={p.size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {p.name === 'all' ? <path d={PLAY_PATH} /> : <path d={PATHS[p.name]} />}
    </svg>
  )
}

function Display(p: { state: HooverState }) {
  const { state } = p
  const mode = hooverMode(state.status)
  const lit = Math.max(0, Math.min(10, Math.round(state.battery / 10)))
  return (
    <section class="hv-display" aria-label="Robot status">
      <div class="hv-top"><span class="hv-word">{hooverWord(state.status)}</span><span class="hv-pct">{state.battery}%</span></div>
      <div class="hv-track" aria-hidden="true"><span class={`hv-bot hv-${mode}`} /><span class="hv-dock"><Icon name="house" size={20} /></span></div>
      <div class="hv-batt" role="img" aria-label={`Battery ${state.battery} percent`}>
        {Array.from({ length: 10 }, (_, i) => <span key={i} class={`hv-seg${i < lit ? ' hv-lit' : mode === 'charge' && i === lit ? ' hv-next' : ''}`} />)}
      </div>
      <p class="hv-line" aria-live="polite">{hooverLine(state)}</p>
    </section>
  )
}

// Pure view so it can be rendered without hooks: the card below owns the fetching.
export function HooverView(p: { state: HooverState | null; busy: boolean; failed: boolean | 'trial'; press: (a: HooverAction) => void; retry?: () => void }) {
  return (
    <div class="list">
      <h3>Hoover</h3>
      {p.failed && <p class="notice">{p.failed === 'trial' ? HOOVER_TRIAL : "Couldn't reach the hoover. Try again."}</p>}
      {p.state ? (
        <>
          <Display state={p.state} />
          <h3>Clean a room</h3>
          <div class="hv-rooms">
            {p.state.rooms.map((r) => (
              <button class="key hv-room" type="button" key={r.id} disabled={p.busy} onClick={() => p.press({ action: 'clean', ids: [r.id] })}>
                <span class="hv-room-top"><Icon name={roomIcon(r.name)} size={28} /><span class={`hv-led${p.state!.active.includes(r.id) ? ' hv-on' : ''}`} aria-hidden="true" /></span>
                <span class="hv-room-name">{r.name}</span>
              </button>
            ))}
          </div>
          <div class="hv-actions">
            <button class="key go" type="button" disabled={p.busy} onClick={() => p.press({ action: 'start' })}><Icon name="all" size={20} />Clean all</button>
            <button class="key" type="button" disabled={p.busy} onClick={() => p.press({ action: 'dock' })}><Icon name="house" size={20} />Send home</button>
          </div>
        </>
      ) : p.failed ? p.retry && <button class="key" type="button" onClick={p.retry}>Try again</button> : <p class="muted">Checking the hoover...</p>}
    </div>
  )
}

export function HooverCard() {
  const [state, setState] = useState<HooverState | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState<boolean | 'trial'>(false)
  const why = (e: unknown) => (e instanceof ApiError && e.detail === 'trial' ? 'trial' : true)
  const load = () => { setFailed(false); api.hooverState().then(setState).catch((e) => setFailed(why(e))) }
  useEffect(load, [])
  const press = async (a: HooverAction) => {
    setBusy(true); setFailed(false)
    try { const r = await api.hooverAct(a); if ('rooms' in r) setState(r) } catch (e) { setFailed(why(e)) } finally { setBusy(false) }
  }
  return <HooverView state={state} busy={busy} failed={failed} press={(a) => void press(a)} retry={load} />
}
