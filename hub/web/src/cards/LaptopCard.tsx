import { useEffect, useRef, useState } from 'preact/hooks'
import { api, type AllowData, type AllowRule } from '../api'

const ruleText = (r: AllowRule) => {
  const what = r.kind === 'app' ? `Everything in ${r.appName}` : `${r.word.charAt(0).toUpperCase() + r.word.slice(1)} in ${r.appName}`
  return r.routine ? `${what}, only for ${r.routine}` : what
}
const clock = (iso: string) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// What Brixo may press without asking. Owner only: for anyone else the read fails and there is no section.
export function PermissionsView(p: { data: AllowData; busy: boolean; failed: boolean; onAll: (on: boolean) => void; onDelete: (id: number) => void }) {
  const { data } = p
  return (
    <section class="card pc" aria-label="Computer permissions">
      <h3>Computer permissions</h3>
      <div class="hrow">
        <span id="allow-all-label">Allow everything</span>
        <button class="switch" type="button" role="switch" aria-checked={data.all} aria-labelledby="allow-all-label" disabled={p.busy} onClick={() => p.onAll(!data.all)}><i /></button>
      </div>
      <p class="notice">Only recorded routines press allowed buttons, and only when every step before ran as recorded. One-off jobs, written routines, money pages and Delete always ask or stop.</p>
      {data.rules.length === 0 && <p class="notice">{data.telegram
        ? 'No saved rules. Tap Allow on a Telegram line, or answer "yes, allow this from now on" when Brixo asks.'
        : 'Nothing is allowed in advance. Brixo asks each time. To add a rule, answer: yes, allow this from now on.'}</p>}
      {data.rules.map((r) => (
        <div key={r.id} class="pc-head" role="group" aria-label={ruleText(r)}>
          <span class="pc-name">{ruleText(r)}</span>
          <span class="notice">{r.uses === 1 ? 'used once' : `used ${r.uses} times`}</span>
          <button class="textbtn" type="button" disabled={p.busy} aria-label={`Delete rule: ${ruleText(r)}`} onClick={() => p.onDelete(r.id)}>Delete</button>
        </div>
      ))}
      {data.recent.length > 0 && <h3>Pressed without asking</h3>}
      {data.recent.map((r, i) => <p key={i} class="notice">{clock(r.at)} · {r.element} in {r.appName} · {r.label}</p>)}
      {p.failed && <p class="notice err" role="status">Could not save that. Try again.</p>}
    </section>
  )
}

// What the screen shows after a save worked: from the answer, so a failed re-read cannot leave the old switch or the deleted rule on show.
export const afterAll = (d: AllowData, on: boolean): AllowData => ({ ...d, all: on })
export const afterDelete = (d: AllowData, id: number): AllowData => ({ ...d, rules: d.rules.filter((r) => r.id !== id) })

/** A request counter: each call hands out a token, and only the newest request's token is still current. A late answer to an older request must not set state. */
export const newest = () => { let n = 0; return () => { const mine = ++n; return () => mine === n } }

/** Reads and saves count separately. A read is applied only if it is the newest read AND no save started or finished while it was out (it may hold the old rule list).
 *  A save never loses its own outcome: a failure always shows the error and leaves the list as it was. */
export function allowGate() {
  const reads = newest(); let writes = 0
  return {
    read: () => { const current = reads(), at = writes; return () => current() && at === writes },
    write: () => { writes++; return () => { writes++ } },
  }
}

export function LaptopCard() {
  const [data, setData] = useState<AllowData | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const gate = useRef(allowGate()).current
  const load = () => { const ok = gate.read(); return api.laptopAllow().then((d) => { if (ok()) setData(d) }).catch(() => { /* not the owner, or the Hub is down: keep what is shown */ }) }
  useEffect(() => {
    void load()
    const again = () => { if (document.visibilityState !== 'hidden') void load() } // a rule saved from Telegram shows when the owner comes back
    window.addEventListener('focus', again); document.addEventListener('visibilitychange', again)
    return () => { window.removeEventListener('focus', again); document.removeEventListener('visibilitychange', again) }
  }, [])
  if (!data) return null
  const act = (f: () => Promise<unknown>, apply: (d: AllowData) => AllowData) => {
    const done = gate.write()
    setBusy(true); setFailed(false)
    f().then(() => { done(); setData((d) => (d ? apply(d) : d)); void load() }, () => { done(); setFailed(true); void load() }).finally(() => setBusy(false))
  }
  return <PermissionsView data={data} busy={busy} failed={failed} onAll={(on) => act(() => api.laptopAllowAll(on), (d) => afterAll(d, on))} onDelete={(id) => act(() => api.laptopAllowDelete(id), (d) => afterDelete(d, id))} />
}
