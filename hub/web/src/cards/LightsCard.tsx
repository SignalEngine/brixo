import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { couldntOpen, notConnected, TAP_FAILED } from '../desk/lines'
import { hex, lampDot, segs, stepBrightness, SWATCHES } from '../lightsView'
import type { Lamp, LightsAction, LightsData } from '../types'

// Pure view so it can be rendered without hooks: the card below owns the fetching.
// busy = the device ids with a command in flight ('all' while All off runs); open = the one expanded row.
export function LightsView(p: { data: LightsData | null; failed: boolean; error: string; busy: string[]; open: string | null; onOpen: (device: string | null) => void; press: (l: Lamp, a: Omit<LightsAction, 'device'>) => void; allOff: () => void; retry?: () => void; desk?: boolean }) {
  const d = p.data
  if (!d) return (
    <div class="list">
      <h3>Lights</h3>
      {p.failed ? <><p class="notice">{p.desk ? couldntOpen('Lights') : "Couldn't reach the lights. Try again."}</p>{p.retry && <button class="key" type="button" onClick={p.retry}>Try again</button>}</> : <p class="muted">Checking the lights…</p>}
    </div>
  )
  if (!d.configured) return <div class="list"><h3>Lights</h3><p class="notice">{p.desk ? notConnected('Lights', 'Music') : "Govee isn't connected yet."}</p></div>
  if (!d.lamps.length) return <div class="list"><h3>Lights</h3><p class="notice">No lamps found in Govee.</p></div>
  const all = p.busy.includes('all')
  return (
    <div class="list lights">
      <h3>Lights</h3>
      {p.error && <p class="notice err" role="alert">{p.error}</p>}
      {d.lamps.map((l) => {
        const busy = all || p.busy.includes(l.device), open = p.open === l.device, dot = lampDot(l), off = busy || !l.online
        return (
          <div class={`lt-row${open ? ' open' : ''}${l.online ? '' : ' lt-offline'}`} key={l.device}>
            <div class="hrow">
              <span class={`lt-dot${dot ? '' : ' lt-hollow'}`} style={dot ? { background: dot } : undefined} aria-hidden="true" />
              <button class="hrow-main lt-name" type="button" aria-expanded={open} disabled={!l.online} onClick={() => p.onOpen(open ? null : l.device)}><span>{l.name}</span>{l.online ? <span class="chev" aria-hidden="true" /> : <span class="lt-why">offline</span>}</button>
              {l.can.brightness && <span class="hv-batt lt-meter" role="img" aria-label={l.on && l.brightness !== null ? `Brightness ${l.brightness} percent` : 'Off'}>{Array.from({ length: 10 }, (_, i) => <span key={i} class={`hv-seg${l.on && i < segs(l.brightness) ? ' hv-lit' : ''}`} />)}</span>}
              <button class="switch" type="button" role="switch" aria-checked={l.on} aria-label={l.name} disabled={off} onClick={() => p.press(l, { on: !l.on })}><i /></button>
            </div>
            <div class="xbody"><div>
              {l.can.brightness && (
                <div class="lt-bright">
                  <button class="key-sm" type="button" disabled={off} aria-label={`${l.name} dimmer`} onClick={() => p.press(l, { brightness: stepBrightness(l.brightness, -1) })}>−</button>
                  <span>Brightness {l.brightness ?? '–'}%</span>
                  <button class="key-sm" type="button" disabled={off} aria-label={`${l.name} brighter`} onClick={() => p.press(l, { brightness: stepBrightness(l.brightness, 1) })}>+</button>
                </div>
              )}
              {l.can.colour && (
                <div class="lt-swatches">
                  {SWATCHES.map(([name, rgb]) => <button key={name} class={`lt-swatch${l.on && !l.kelvin && l.rgb === rgb ? ' lt-picked' : ''}`} type="button" style={{ background: hex(rgb) }} disabled={off} aria-label={name} aria-pressed={l.on && !l.kelvin && l.rgb === rgb} onClick={() => p.press(l, { colour: name })} />)}
                </div>
              )}
              {l.can.white && (
                <div class="lt-white">
                  <button class="key" type="button" disabled={off} onClick={() => p.press(l, { colour: 'warm' })}>Warm</button>
                  <button class="key" type="button" disabled={off} onClick={() => p.press(l, { colour: 'cool' })}>Cool</button>
                </div>
              )}
            </div></div>
          </div>
        )
      })}
      <button class="key" type="button" disabled={all} onClick={p.allOff}>All off</button>
    </div>
  )
}

export function LightsCard(p: { desk?: boolean }) {
  const [data, setData] = useState<LightsData | null>(null)
  const [failed, setFailed] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<string[]>([])
  const [open, setOpen] = useState<string | null>(null)
  const later = useRef<number | undefined>(undefined)
  const load = () => { setFailed(false); api.lightsState().then(setData).catch(() => setFailed(true)) }
  useEffect(() => {
    load()
    if (p.desk) return () => clearTimeout(later.current) // the desk card does not poll
    // Refresh every 10 s while the page is on screen, and when he comes back to it.
    const tick = () => { if (document.visibilityState === 'visible') api.lightsState().then(setData).catch(() => {}) }
    const poll = setInterval(tick, 10_000)
    document.addEventListener('visibilitychange', tick)
    return () => { clearInterval(poll); clearTimeout(later.current); document.removeEventListener('visibilitychange', tick) }
  }, [])
  const patch = (hit: (l: Lamp) => boolean, to: Partial<Lamp>) => setData((d) => d && { ...d, lamps: d.lamps.map((l) => (hit(l) ? { ...l, ...to } : l)) })
  const run = async (id: string, a: LightsAction, undo: () => void, fallback: string) => {
    setBusy((b) => [...b, id]); setError('')
    try { await api.lightsAct(a) } catch (e) { undo(); setError(p.desk ? TAP_FAILED : e instanceof ApiError && e.detail && e.status === 502 ? e.detail : fallback) } finally {
      setBusy((b) => b.filter((x) => x !== id))
      clearTimeout(later.current); later.current = window.setTimeout(() => api.lightsState().then(setData).catch(() => {}), 600) // the read-back, once the lamp has had time to change
    }
  }
  const press = (l: Lamp, a: Omit<LightsAction, 'device'>) => {
    patch((x) => x.device === l.device, { on: a.on ?? true }) // the switch flips at once (a colour or brightness also switches the lamp on); a failure flips it back
    void run(l.device, { device: l.device, ...a }, () => patch((x) => x.device === l.device, { on: l.on }), `${l.name} didn't answer.`)
  }
  const allOff = () => {
    const before = data
    patch(() => true, { on: false })
    void run('all', { on: false }, () => setData(before), "The lights didn't answer.")
  }
  return <LightsView data={data} failed={failed && !data} error={error} busy={busy} open={open} onOpen={setOpen} press={press} allOff={allOff} retry={p.desk ? undefined : load} desk={p.desk} />
}
