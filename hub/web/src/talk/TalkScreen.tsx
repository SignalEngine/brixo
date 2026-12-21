import { useEffect, useRef, useState } from 'preact/hooks'
import { createTalkClient, type TalkClient } from './talkClient'
import { api } from '../api'
import { botName } from '../botName'
import { initialView, talkView, turnRows, type TalkTurnRow, type TalkView } from './talkView'
import { Art } from '../ui/art'

export const clock = (sec: number) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`
const ASK_GUARD_MS = 500
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches

type KeyLook = { cls: string; label: string }
// What the big key shows. One place, so the label and the ring cannot disagree.
// sent: he has just let go and Hub has not yet started thinking (the release wait), so the key must not invite another press yet.
export function keyLook(v: TalkView, held: boolean, sent = false): KeyLook {
  if (v.state === 'connecting') return { cls: 'wait', label: 'Connecting' }
  if (v.state === 'ended') return { cls: '', label: 'Talk again' }
  if (held) return { cls: 'on', label: 'Listening' }
  if (v.ask?.name) return v.state === 'listening' && !sent ? { cls: '', label: 'Hold to say a name' } : { cls: 'wait', label: 'One sec' } // a press before she finishes asking would cancel the question
  if (v.state === 'speaking') return { cls: 'her', label: 'Hold to cut in' }
  if (v.state === 'thinking' || v.acting || sent) return { cls: 'wait', label: 'One sec' }
  return { cls: '', label: 'Hold to talk' }
}

export function TalkScreen(p: { onClose: () => void }) {
  const [session, setSession] = useState(0) // Talk again makes a new client
  const [view, setView] = useState<TalkView>(initialView)
  const [held, setHeld] = useState(false)
  const [sent, setSent] = useState(false)
  const [sec, setSec] = useState(0)
  const [past, setPast] = useState<TalkTurnRow[]>([])
  const [earlier, setEarlier] = useState(false)
  const client = useRef<TalkClient | null>(null)
  const keyEl = useRef<HTMLButtonElement>(null)
  const heldRef = useRef(false)
  const root = useRef<HTMLDivElement>(null)
  const words = useRef<HTMLDivElement>(null)
  const pastEl = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setView(initialView()); heldRef.current = false; setHeld(false); setSec(0)
    let current = true // an old session's late message must not reach the new screen
    const c = createTalkClient({
      onMessage: (m) => { if (current) setView((v) => talkView(v, m)) },
      // outside render: a mic level every 80 ms must not re-render the screen
      onLevel: (l) => { if (!calm()) keyEl.current?.style.setProperty('--level', String(l)) },
    })
    client.current = c
    void c.start()
    return () => { current = false; c.end() }
  }, [session])

  // The conversation so far, from every surface. A failed fetch shows nothing and never blocks the call.
  useEffect(() => { let on = true; api.turns().then((t) => { if (on) setPast(turnRows(t, undefined, botName())) }, () => {}); return () => { on = false } }, [session])

  const live = view.state !== 'ended'
  useEffect(() => {
    if (!live) return
    const t0 = Date.now()
    const id = setInterval(() => setSec(Math.floor((Date.now() - t0) / 1000)), 1000)
    return () => clearInterval(id)
  }, [session, live])

  useEffect(() => { root.current?.focus() }, [])
  // A long reply scrolls inside the words area: the key stays under his thumb.
  useEffect(() => { const w = words.current; if (w) w.scrollTop = w.scrollHeight }, [view])
  useEffect(() => { const w = pastEl.current; if (w) w.scrollTop = w.scrollHeight }, [past, earlier])

  const look = keyLook(view, held, sent && view.state === 'listening')
  // Hold the key while he speaks, let go to send. Pressing while she talks cuts her in first.
  const canHold = view.state !== 'connecting' && view.state !== 'ended'
  const press = () => {
    if (!canHold || heldRef.current) return
    if (view.ask?.name && view.state !== 'listening') return // the name question is still being asked: a cut-in would cancel it
    heldRef.current = true; setHeld(true); setSent(false)
    if (view.state === 'speaking') client.current?.cutIn()
    client.current?.hold()
  }
  const letGo = () => { if (!heldRef.current) return; heldRef.current = false; setHeld(false); setSent(true); client.current?.release() }
  // One sec lasts until Hub starts thinking, or 2 s for a press with no words (Hub then stays listening).
  useEffect(() => { if (!sent) return; if (view.state !== 'listening') return setSent(false); const id = setTimeout(() => setSent(false), 2000); return () => clearTimeout(id) }, [sent, view.state])
  const tapKey = () => { if (view.state === 'ended') setSession((n) => n + 1) }
  // Yes and No replace the key while he holds it, or the call ends: the let-go would never arrive.
  useEffect(() => { if ((view.ask && !view.ask.name) || view.state === 'ended') letGo() }, [view.ask?.id, view.state])
  const end = () => { client.current?.end(); p.onClose() }
  // Yes and No appear where the big key was: a tap aimed at the key must not count as an answer.
  const askShown = useRef(0)
  useEffect(() => { askShown.current = Date.now() }, [view.ask?.id])
  const answer = (yes: boolean) => { if (view.ask && Date.now() - askShown.current >= ASK_GUARD_MS) client.current?.answer(view.ask.id, yes) }

  const working = view.state === 'thinking' || view.acting || (view.state === 'listening' && !!view.result)

  return (
    <div class="talk" ref={root} role="dialog" aria-label={`Talk to ${botName()}`} tabIndex={-1}>
      <div class="talk-col">
        <div class="talk-name"><span class={`talk-who${look.cls === 'her' || look.cls === 'wait' ? ' busy' : ''}`}><Art kind="talk" />{botName()}</span><span class="talk-clock">{clock(sec)}</span></div>
        {past.length > 0 && (
          <div class={`talk-past${earlier ? '' : ' short'}`} ref={pastEl} role="log" aria-label="Recent conversation">
            {(earlier ? past : past.slice(-2)).map((t, i) => (
              <p key={i} class={t.who === 'You' ? 'me' : 'her'}><b>{t.who}</b>{t.tag && <small> {t.tag}</small>} {t.text}</p>
            ))}
          </div>
        )}
        {past.length > 2 && <button type="button" class="textbtn" onClick={() => setEarlier(!earlier)}>{earlier ? 'Latest' : 'Earlier'}</button>}
        <div class="talk-words" ref={words} aria-live="polite">
          {view.error && <p class="talk-err">{view.error}</p>}
          {view.ask ? (
            <>
              <p class="talk-say">{view.ask.text}</p>
              <p class="talk-you">{view.ask.name ? (view.state === 'listening' ? 'Hold the key and say a name.' : '') : 'Tap yes or no.'}</p>
            </>
          ) : view.state === 'speaking' ? (
            <>
              <p class="talk-say">{view.lily}</p>
              {view.you && <p class="talk-you">{view.you}</p>}
            </>
          ) : working ? (
            <>
              {view.you && <p class="talk-you">{view.you}</p>}
              {view.acting && <div class="talk-chip"><span class="led blink" aria-hidden="true" />On it</div>}
              {view.result && <div class="talk-card">{view.result}</div>}
            </>
          ) : (
            view.you && <p class="talk-say">{view.you}</p>
          )}
        </div>
        {view.ask && !view.ask.name ? ( // a name question keeps the key: he says the name
          <div class="talk-yesno">
            <button type="button" class="talk-yes" onClick={() => answer(false)}>No</button>
            <button type="button" class="talk-yes go" onClick={() => answer(true)}>Yes</button>
          </div>
        ) : (
          <button type="button" ref={keyEl} class={`talk-key ${look.cls}`} disabled={view.state === 'connecting'} onClick={tapKey}
            onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press() }} onPointerUp={letGo} onPointerCancel={letGo} onBlur={letGo}
            onKeyDown={(e) => { if ((e.key === ' ' || e.key === 'Enter') && !e.repeat) press() }} onKeyUp={(e) => { if (e.key === ' ' || e.key === 'Enter') letGo() }}
            onContextMenu={(e) => e.preventDefault()}>{look.label}</button>
        )}
        <div class="talk-row">
          <button type="button" class="talk-sm" onClick={end}>End</button>
        </div>
      </div>
    </div>
  )
}
