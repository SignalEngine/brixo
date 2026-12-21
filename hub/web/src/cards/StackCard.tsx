import { useEffect, useState } from 'preact/hooks'
import { ApiError, api, type StackView } from '../api'
import { Field } from '../ui/Fields'
import { Sheet } from '../ui/Sheet'

export type StackRow = { key: string; pane: string; known: boolean; name: string; label: string; group: string; tell: boolean; stopKey: string | null; close: boolean; space: string; lastActive: string | null; active: boolean }
export type StackSpace = { space: string; rows: StackRow[] }
const GROUPS = ['Starting', 'Working', 'Waiting on you', 'Finished']
const ms = (iso: string | null) => (iso ? Date.parse(iso) : 0) || 0

// Rows grouped under their herdr workspace. Starting rows go under Lily. Workspaces with starting or working rows first, then newest activity;
// inside one: Starting, Working, Waiting on you, Finished, newest first. Older (inactive) rows are counted, and shown only when asked.
export function stackRows(s: StackView, showOlder = false): { spaces: StackSpace[]; older: number } {
  const stopKey = (name: string) => s.lily.find((l) => l.name === name)?.key ?? null
  const groupOf = (status: string) => (status === 'working' ? 'Working' : status === 'done' || status === 'idle' ? 'Finished' : 'Waiting on you')
  const starting = s.starting.map((n): StackRow => ({ key: `s:${n}`, pane: '', name: n, label: n, group: 'Starting', tell: false, stopKey: stopKey(n), close: false, known: true, space: 'Brixo', lastActive: null, active: true }))
  const agents = s.agents.map((a): StackRow => {
    const key = stopKey(a.name)
    return { key: a.pane || a.name, pane: a.pane, name: a.name, label: a.label || a.title || a.name, group: groupOf(a.status), tell: a.status !== 'working', stopKey: key, close: a.status !== 'working' && !key, known: ['working', 'idle', 'blocked', 'done'].includes(a.status), space: a.space || 'Other', lastActive: a.lastActive ?? null, active: a.active ?? true }
  })
  const all = [...starting, ...agents]
  const rows = showOlder ? all : all.filter((r) => r.active)
  const bySpace = new Map<string, StackRow[]>()
  for (const r of rows) bySpace.set(r.space, [...(bySpace.get(r.space) ?? []), r])
  const spaces = [...bySpace].map(([space, rs]): StackSpace => ({
    space,
    rows: rs.sort((x, y) => GROUPS.indexOf(x.group) - GROUPS.indexOf(y.group) || Number(!x.known) - Number(!y.known) || ms(y.lastActive) - ms(x.lastActive)),
  }))
  const live = (sp: StackSpace) => sp.rows.some((r) => r.group === 'Starting' || r.group === 'Working')
  const newest = (sp: StackSpace) => Math.max(...sp.rows.map((r) => ms(r.lastActive)))
  spaces.sort((a, b) => Number(live(b)) - Number(live(a)) || newest(b) - newest(a))
  return { spaces, older: all.length - all.filter((r) => r.active).length }
}

// Active rows only: "2 working · 1 waiting · 3 finished".
export function stackSummary(s: StackView): string {
  const rows = stackRows(s).spaces.flatMap((sp) => sp.rows)
  const n = (g: string) => rows.filter((r) => r.group === g).length
  return [['Starting', 'starting'], ['Working', 'working'], ['Waiting on you', 'waiting'], ['Finished', 'finished']].filter(([g]) => n(g)).map(([g, w]) => `${n(g)} ${w}`).join(' · ') || 'nothing active'
}

// What the card shows before it has a view: a failed first load offers Retry, otherwise it is still loading.
export const stackStatus = (view: StackView | null, failed: boolean): 'ready' | 'failed' | 'loading' => (view ? 'ready' : failed ? 'failed' : 'loading')

export function ago(iso: string | null, now: number): string {
  if (!iso) return ''
  const m = Math.max(0, Math.floor((now - Date.parse(iso)) / 60_000))
  return m < 60 ? `${m}m ago` : m < 1440 ? `${Math.floor(m / 60)}h ago` : `${Math.floor(m / 1440)}d ago`
}

const statusLine = (r: StackRow, now: number) => (r.group === 'Finished' ? `Finished ${ago(r.lastActive, now)}`.trim() : r.group)

function TellSheet(p: { row: StackRow; onClose: () => void; onSent: (reply: string) => void }) {
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const submit = (e: Event) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true); setFailed(false)
    api.stackTell({ pane: p.row.pane, text: text.trim() }).then((r) => { p.onSent(r.reply); p.onClose() }).catch(() => { setFailed(true); setBusy(false) })
  }
  return (
    <Sheet title={`Tell ${p.row.label}`} onClose={p.onClose}>
      <form onSubmit={submit}>
        <Field label="What should it do next?"><textarea rows={4} value={text} onInput={(e) => setText(e.currentTarget.value)} /></Field>
        {failed && <p class="notice err" role="status">Could not send that — try again</p>}
        <div class="sheet-actions"><button class="key go" type="submit" disabled={busy || !text.trim()}>Send</button></div>
      </form>
    </Sheet>
  )
}

function NewSheet(p: { onClose: () => void; onStarted: (reply: string) => void }) {
  const [text, setText] = useState('')
  const [project, setProject] = useState('')
  const [isNew, setIsNew] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const submit = (e: Event) => {
    e.preventDefault()
    if (!text.trim() || busy) return
    setBusy(true); setFailed(false)
    api.stackStart({ text: text.trim(), project: project.trim() || undefined, isNew })
      .then((r) => { p.onStarted(r.reply); p.onClose() }).catch(() => { setFailed(true); setBusy(false) })
  }
  return (
    <Sheet title="New session" onClose={p.onClose}>
      <form onSubmit={submit}>
        <Field label="What should it do?"><textarea rows={4} value={text} onInput={(e) => setText(e.currentTarget.value)} /></Field>
        <Field label="Project (optional)"><input type="text" value={project} onInput={(e) => setProject(e.currentTarget.value)} autocomplete="off" /></Field>
        <label class="field"><span>New project</span><input type="checkbox" checked={isNew} onChange={(e) => setIsNew(e.currentTarget.checked)} /></label>
        {failed && <p class="notice err" role="status">Could not start that — try again</p>}
        <div class="sheet-actions"><button class="key go" type="submit" disabled={busy || !text.trim()}>Send</button></div>
      </form>
    </Sheet>
  )
}

// Everything Lily can do with Claude sessions, tappable. A failed first load says so and offers Retry; a failed refresh keeps the last view.
export function StackCard() {
  const [view, setView] = useState<StackView | null>(null)
  const [open, setOpen] = useState(true)
  const [older, setOlder] = useState(false)
  const [confirm, setConfirm] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ text: string; err: boolean } | null>(null)
  const [tell, setTell] = useState<StackRow | null>(null)
  const [adding, setAdding] = useState(false)
  const [failed, setFailed] = useState(false)
  const [off, setOff] = useState(false) // 403 or 503: not allowed on this device, or switched off. Retry can't help.
  const load = () => api.stack().then((v) => { setView(v); setFailed(false); setOff(false) }).catch((e: unknown) => { setFailed(true); setOff(e instanceof ApiError && (e.status === 403 || e.status === 503)) }) // a failed refresh keeps the last good view
  useEffect(() => { void load(); const t = setInterval(load, 60_000); return () => clearInterval(t) }, [])
  useEffect(() => { if (!confirm) return; const t = setTimeout(() => setConfirm(null), 4000); return () => clearTimeout(t) }, [confirm])
  if (!view) return (
    <section class="card stack" aria-label="Sessions">
      {off ? <p class="notice" role="status">Sessions aren't available on this device.</p> : stackStatus(view, failed) === 'failed'
        ? <><p class="notice err" role="status">Couldn't load sessions.</p><button class="key-sm" type="button" onClick={() => void load()}>Retry</button></>
        : <p class="notice" role="status">Loading sessions…</p>}
    </section>
  )
  const { spaces, older: olderCount } = stackRows(view, older)
  const empty = spaces.length === 0
  const summary = stackSummary(view)
  const now = Date.now()
  const stop = (key: string) => {
    setBusy(true); setMsg(null)
    api.undo([key]).catch(() => setMsg({ text: 'Could not stop that — try again', err: true })).finally(() => { setBusy(false); void load() })
  }
  const close = (r: StackRow) => {
    if (confirm !== r.pane) { setConfirm(r.pane); return }
    setConfirm(null); setBusy(true); setMsg(null)
    api.stackClose({ pane: r.pane }).then((x) => setMsg({ text: x.reply, err: false })).catch(() => setMsg({ text: 'Could not close that — try again', err: true })).finally(() => { setBusy(false); void load() })
  }
  return (
    <section class="card stack" aria-label="Sessions">
      <button class="textbtn stack-toggle" type="button" aria-expanded={open} onClick={() => setOpen(!open)}><span class="card-title">Sessions</span> {summary}</button>
      {msg && <p class={`notice${msg.err ? ' err' : ''}`} role="status">{msg.text}</p>}
      {open && <>
      {empty && <p class="notice">No sessions running.</p>}
      {spaces.map((sp) => (
        <div key={sp.space}>
          <h3 class="stack-space">{sp.space}</h3>
          <ul class="found">
            {sp.rows.map((r) => (
              <li key={r.key} class="stack-row">
                <span class="stack-name">{r.label}<small class="notice"> {statusLine(r, now)}</small></span>
                {r.tell && <button class="textbtn" type="button" disabled={busy} onClick={() => setTell(r)}>Tell</button>}
                {r.stopKey && <button class="textbtn danger" type="button" disabled={busy} onClick={() => stop(r.stopKey!)}>Stop</button>}
                {r.close && <button class="textbtn danger" type="button" disabled={busy} onClick={() => close(r)}>{confirm === r.pane ? 'Close it?' : 'Close'}</button>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {olderCount > 0 && !older && <button class="textbtn" type="button" onClick={() => setOlder(true)}>Show older ({olderCount})</button>}
      <button class="key" type="button" disabled={busy} onClick={() => setAdding(true)}>New session</button>
      </>}
      {tell && <TellSheet row={tell} onClose={() => setTell(null)} onSent={(reply) => setMsg({ text: reply, err: false })} />}
      {adding && <NewSheet onClose={() => setAdding(false)} onStarted={(reply) => { setMsg({ text: reply, err: false }); void load() }} />}
    </section>
  )
}
