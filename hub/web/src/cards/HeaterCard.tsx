import { useEffect, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { couldntOpen, TAP_FAILED } from '../desk/lines'
import { applyResult, clampTemp, TEMP_MAX, TEMP_MIN } from '../heaterView'
import type { HeaterAction, HeaterRow } from '../types'

// Pure view so it can be rendered without hooks: the card below owns the fetching.
export function HeaterView(p: { rows: HeaterRow[] | null; busy: boolean; failed: string; press: (a: HeaterAction) => void; retry?: () => void; desk?: boolean }) {
  return (
    <div class="list">
      <h3>Heaters</h3>
      {p.failed && <p class="notice">{p.failed}</p>}
      {p.rows ? (
        <>
          {p.desk && !p.rows.length && <p class="muted">Nothing in Heaters yet.</p>}
          {p.rows.map((h) => (
            <section class="ht-row" key={h.name} aria-label={h.name}>
              <div class="ht-name">{h.name}</div>
              <div class="ht-temps">Room {h.room}° · set {h.set}°{h.fault ? ' · fault' : ''}</div>
              <div class="ht-ctl">
                <button class="key" type="button" disabled={p.busy || !h.on || h.set <= TEMP_MIN} aria-label={`Lower ${h.name} setpoint`} onClick={() => p.press({ name: h.name, temp: clampTemp(h.set - 1) })}>−</button>
                <span class="ht-set" aria-live="polite">{h.set}°</span>
                <button class="key" type="button" disabled={p.busy || !h.on || h.set >= TEMP_MAX} aria-label={`Raise ${h.name} setpoint`} onClick={() => p.press({ name: h.name, temp: clampTemp(h.set + 1) })}>+</button>
                <button class={`key${h.on ? ' go' : ''}`} type="button" role="switch" aria-checked={h.on} disabled={p.busy} aria-label={`${h.name} power`} onClick={() => p.press({ name: h.name, on: !h.on })}>{h.on ? 'On' : 'Off'}</button>
              </div>
            </section>
          ))}
          <button class="key ht-all" type="button" disabled={p.busy} onClick={() => p.press({ on: false })}>All off</button>
        </>
      ) : p.failed ? p.retry && <button class="key" type="button" onClick={p.retry}>Try again</button> : <p class="muted">Checking the heaters...</p>}
    </div>
  )
}

export function HeaterCard(p: { desk?: boolean }) {
  const [rows, setRows] = useState<HeaterRow[] | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState('')
  const load = () => { setFailed(''); api.heaterState().then(setRows).catch(() => setFailed(p.desk ? couldntOpen('Heaters') : "Couldn't reach the heaters. Try again.")) }
  useEffect(load, [])
  const press = async (a: HeaterAction) => {
    setBusy(true); setFailed('')
    try {
      const r = await api.heaterAct(a)
      setRows((cur) => r.heaters ?? (cur ? applyResult(cur, r) : cur))
    } catch (e) {
      setFailed(p.desk ? TAP_FAILED : e instanceof ApiError && e.detail ? `${e.detail}.` : "That didn't go through. Check the heater and try again.")
      api.heaterState().then(setRows).catch(() => {}) // a refused or half-done change: show what the heaters really say
    } finally { setBusy(false) }
  }
  return <HeaterView rows={rows} busy={busy} failed={failed} press={(a) => void press(a)} retry={p.desk ? undefined : load} desk={p.desk} />
}
