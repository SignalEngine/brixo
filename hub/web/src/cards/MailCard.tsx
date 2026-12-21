import { useEffect, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { couldntOpen, notConnected } from '../desk/lines'
import { DRAFTS_URL, RELABEL_KEYS, actionLabel, filedLine, mailState, receivedLabel, wrongLabelAria } from '../mailView'
import type { MailAction, MailItem, MailMessage, MailView, RelabelAction, Side } from '../types'
import { MoreMenu } from '../ui/MoreMenu'
import { Sheet } from '../ui/Sheet'

const FILED_TAG: Record<string, string> = { receipt: 'receipt', newsletter: 'newsletter', book: 'book', trash: 'spam' }

type Draft = { busy?: true; text?: string; draftUrl?: string; err?: string }

// Gmail triage: what needs Robin, a quick draft reply, and what was filed today (with Undo).
export function MailCard(p: { side: Side; desk?: boolean }) {
  const [mail, setMail] = useState<MailView>()
  const [drafts, setDrafts] = useState<Record<number, Draft>>({})
  const [sheet, setSheet] = useState(false)
  const [reading, setReading] = useState<MailItem | null>(null)
  const [relabeling, setRelabeling] = useState<number | null>(null)
  const [failed, setFailed] = useState(false) // desk only: the phone card stays quiet
  const load = () => api.mail(p.side).then(setMail).catch(() => setFailed(true))
  useEffect(() => { void load() }, [p.side])
  // Fresh mail without a manual reload: on returning to the tab, and every 5 min while it is visible.
  useEffect(() => {
    if (p.desk) return
    const refresh = () => { if (document.visibilityState === 'visible') void load() }
    document.addEventListener('visibilitychange', refresh)
    const t = setInterval(refresh, 5 * 60_000)
    return () => { document.removeEventListener('visibilitychange', refresh); clearInterval(t) }
  }, [p.side])

  const state = mailState(mail)
  if (p.desk) {
    if (!mail) return failed ? <p class="notice err" role="alert">{couldntOpen('Mail')}</p> : null
    if (state === 'hidden' || state === 'connect') return <p class="notice">{notConnected('Mail', 'Mail')}</p>
    return (
      <div class={`list mail-${p.side}`}>
        {state === 'empty' && <p class="notice" role="status">Nothing needs you. Hub checks new mail every 10 minutes.</p>}
        {mail.items.map((m) => <div class="mailitem" key={m.id}><MailHead m={m} /></div>)}
        {mail.arrived.items.length > 0 && <>
          <h4 class="mail-in-title">In today ({mail.arrived.count})</h4>
          <ul class="mail-in">{mail.arrived.items.map((a) => <li key={a.id}><ArrivedLine a={a} /></li>)}</ul>
        </>}
        {filedLine(mail.filed) && <p class="notice mailfiled">{filedLine(mail.filed)}</p>}
      </div>
    )
  }
  if (!mail || state === 'hidden') return null
  if (state === 'connect') return (
    <div class="list mailconnect">
      <p class="notice">{mail.status === 'reauth' ? 'Gmail signed out. Reconnect so Hub keeps sorting your mail.' : 'Connect Gmail so Hub sorts new mail and lists what needs a reply. About 1 minute.'}</p>
      <p class="notice note-small">Google will say it hasn't verified this app: tap Advanced, then Go to hub.</p>
      <a class="key" href="/oauth/google/start">{mail.status === 'reauth' ? 'Reconnect Gmail' : 'Connect Gmail'}</a>
    </div>
  )

  const draft = async (id: number) => {
    setDrafts((d) => ({ ...d, [id]: { busy: true } }))
    try { const r = await api.draftMail(id); setDrafts((d) => ({ ...d, [id]: r })); void load() }
    catch (e) { setDrafts((d) => ({ ...d, [id]: { err: e instanceof ApiError && e.detail ? e.detail : "Couldn't draft that reply." } })) }
  }
  const done = async (id: number) => { await api.doneMail(id).catch(() => {}); void load() }
  const filed = filedLine(mail.filed)
  // The card forgets when its page closes, so a draft saved earlier comes from the server.
  const draftOf = (m: MailItem): Draft | undefined => drafts[m.id] ?? (m.hasDraft ? { draftUrl: DRAFTS_URL } : undefined)

  return (
    <div class={`list mail-${p.side}`}>
      {!mail.calendarWrite && <p class="notice note-small">Reconnect to add to your calendar. <a class="key" href="/oauth/google/start">Reconnect Google</a></p>}
      {state === 'empty' && <p class="notice" role="status">Nothing needs you. Hub checks new mail every 10 minutes.</p>}
      {mail.items.map((m) => {
        const d = draftOf(m)
        return (
          <div class="mailitem" key={m.id}>
            <MailHead m={m} />
            <div class="sheet-actions">
              <button class="key go" type="button" onClick={() => setReading(m)}>Open</button>
              <button class="key tint" type="button" disabled={d?.busy} onClick={() => void draft(m.id)}>Draft reply</button>
              <button class="key" type="button" onClick={() => void done(m.id)}>Done</button>
              <MoreMenu name={m.subject} actions={[{ label: 'Wrong label', run: () => setRelabeling(m.id) }]} />
            </div>
            {d?.busy && <p class="notice" role="status">Drafting… about 30 s</p>}
            {d?.err && <p class="notice err" role="alert">{d.err}</p>}
            {d?.draftUrl && <>
              {d.text && <p class="mailtext">{d.text}</p>}
              <p class="notice">Saved in Gmail drafts — <a href={d.draftUrl} target="_blank" rel="noopener noreferrer">Open drafts</a></p>
            </>}
          </div>
        )
      })}
      {mail.arrived.items.length > 0 && <>
        <h4 class="mail-in-title">In today ({mail.arrived.count})</h4>
        <ul class="mail-in">
          {mail.arrived.items.map((a) => (
            <li key={a.id}><a href={a.threadUrl} target="_blank" rel="noopener noreferrer"><ArrivedLine a={a} /></a></li>
          ))}
        </ul>
      </>}
      {filed && <button class="textbtn mailfiled" type="button" onClick={() => setSheet(true)}>{filed}</button>}
      {reading && <MailReader item={reading} d={draftOf(reading)} onDraft={() => void draft(reading.id)} onDone={() => { void done(reading.id); setReading(null) }} onClose={() => setReading(null)} />}
      {sheet && <FiledSheet actions={mail.actions} onClose={() => setSheet(false)} onUndone={() => void load()} onRelabel={setRelabeling} />}
      {relabeling !== null && <RelabelSheet id={relabeling} onClose={() => setRelabeling(null)} onDone={() => { setRelabeling(null); void load() }} />}
    </div>
  )
}

const MailHead = ({ m }: { m: MailItem }) => <div class="mailhead"><b>{m.fromName}</b><span class="mailsubj">{m.subject}</span>{m.deadline && <span class="chip">deadline</span>}</div>
const ArrivedLine = ({ a }: { a: MailView['arrived']['items'][number] }) => <><span class="mail-in-from">{a.fromName}</span> {a.subject}{FILED_TAG[a.action] && <span class="mail-in-tag"> · {FILED_TAG[a.action]}</span>}</>

// The email itself, as plain text (pre-wrap, never rendered as HTML), read live from Gmail.
function MailReader(p: { item: MailItem; d?: Draft; onDraft: () => void; onDone: () => void; onClose: () => void }) {
  const [msg, setMsg] = useState<MailMessage>()
  const [failed, setFailed] = useState(false)
  const load = () => { setFailed(false); api.mailMessage(p.item.id).then(setMsg).catch(() => setFailed(true)) }
  useEffect(load, [p.item.id])
  const d = p.d
  return (
    <Sheet title={p.item.subject} onClose={p.onClose}>
      <p class="mailfrom">From {p.item.fromName} · {p.item.fromAddr}</p>
      <p class="hint">{receivedLabel(p.item.receivedAt)}</p>
      {!msg && !failed && <p class="notice" role="status">Loading…</p>}
      {failed && <><p class="notice err" role="alert">Couldn't load this email — try again</p><button class="textbtn" type="button" onClick={load}>Try again</button></>}
      {msg && <p class="mailbody">{msg.body}</p>}
      {d?.busy && <p class="notice" role="status">Drafting… about 30 s</p>}
      {d?.err && <p class="notice err" role="alert">{d.err}</p>}
      {d?.draftUrl && <p class="notice">Saved in Gmail drafts — <a href={d.draftUrl} target="_blank" rel="noopener noreferrer">Open drafts</a></p>}
      <div class="sheet-actions">
        <a class="textbtn" href={msg?.threadUrl ?? p.item.threadUrl} target="_blank" rel="noopener noreferrer">Open in Gmail</a>
        <button class="key tint" type="button" disabled={d?.busy} onClick={p.onDraft}>Draft reply</button>
        <button class="key tint" type="button" onClick={p.onDone}>Done</button>
      </div>
    </Sheet>
  )
}

function FiledSheet(p: { actions: MailAction[]; onClose: () => void; onUndone: () => void; onRelabel: (id: number) => void }) {
  const [undone, setUndone] = useState<Set<number>>(new Set())
  const [err, setErr] = useState<string>()
  const undo = async (id: number) => {
    try { await api.undoMail(id); setUndone((s) => new Set(s).add(id)); p.onUndone() }
    catch (e) { setErr(e instanceof ApiError && e.status === 409 ? 'Already undone.' : "Couldn't undo that.") }
  }
  return (
    <Sheet title="Filed today" onClose={p.onClose}>
      {err && <p class="notice err" role="alert">{err}</p>}
      {p.actions.map((a) => (
        <div class="row two" key={a.id}>
          <span class="grow"><b>{a.fromName}</b><span class="muted">{a.subject} · {actionLabel(a.action)}</span></span>
          {a.status === 'undone' || undone.has(a.id) ? <span class="macro">Undone</span> : <>
            <button class="textbtn" type="button" aria-label={wrongLabelAria(a.subject)} onClick={() => p.onRelabel(a.id)}>Wrong label</button>
            <button class="textbtn" type="button" onClick={() => void undo(a.id)}>Undo</button>
          </>}
        </div>
      ))}
    </Sheet>
  )
}

// One tap re-files the mail and teaches Hub that sender's label.
function RelabelSheet(p: { id: number; onClose: () => void; onDone: () => void }) {
  const [err, setErr] = useState<string>()
  const pick = async (action: RelabelAction) => {
    try { await api.relabelMail(p.id, action); p.onDone() } catch { setErr("Couldn't change that label.") }
  }
  return (
    <Sheet title="What is this?" onClose={p.onClose}>
      {err && <p class="notice err" role="alert">{err}</p>}
      <div class="sheet-actions">
        {RELABEL_KEYS.map((k) => <button key={k.action} class="key" type="button" onClick={() => void pick(k.action)}>{k.label}</button>)}
      </div>
    </Sheet>
  )
}
