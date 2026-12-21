import { useEffect, useState } from 'preact/hooks'
import { api } from '../api'
import { funView } from '../fun'
import type { FunStatus } from '../types'
import { useNow } from '../useNow'

// Guilt-free time for reels and YouTube: a daily allowance that counts down while a session runs.
export function FunCard(p: { fun: FunStatus; focusRunning: boolean; reload: () => Promise<void> }) {
  const now = useNow(!!p.fun.running)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const v = funView(p.fun, p.focusRunning, now)
  useEffect(() => { if (v.kind === 'running' && v.over) void p.reload() }, [v.kind === 'running' && v.over])
  // The Today ring reads Fun minutes from the fetch: refresh once a minute while a session runs so it keeps up.
  useEffect(() => { if (!p.fun.running) return; const id = setInterval(() => void p.reload(), 60_000); return () => clearInterval(id) }, [!!p.fun.running])
  const run = (fn: () => Promise<unknown>, fail: string) => {
    setBusy(true); setErr(null)
    fn().then(p.reload).catch(() => setErr(fail)).finally(() => setBusy(false))
  }
  return (
    <section class="card fun" aria-label="Fun">
      <div class="funline"><h3>Fun</h3>{v.kind !== 'running' && <span class="muted">{v.text}</span>}</div>
      {v.kind === 'running' ? (
        <>
          <span class="digits" role="timer">{v.digits}</span>
          <button class="key" type="button" disabled={busy} onClick={() => run(() => api.stopBlock(v.blockId, true), 'Could not stop — try again')}>Stop</button>
        </>
      ) : (
        <>
          {v.kind === 'idle' && (
            <div class="energy-keys">
              {v.keys.map((k) => (
                <button key={k.label} class="key" type="button" disabled={busy || !!v.disabled} onClick={() => run(() => api.startFun(k.min), 'Could not start — try again')}>{k.label}</button>
              ))}
            </div>
          )}
          {v.kind === 'idle' && v.disabled && <p class="notice">{v.disabled}</p>}
        </>
      )}
      {err && <p class="notice err" role="status">{err}</p>}
    </section>
  )
}
