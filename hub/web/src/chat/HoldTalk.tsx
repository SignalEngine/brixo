import { useEffect, useRef } from 'preact/hooks'
import { createTalkClient, type TalkClient } from '../talk/talkClient'
import { initialView, talkView, type TalkView } from '../talk/talkView'

interface Session {
  client: TalkClient
  held: boolean
  ready: boolean
  replying: boolean
  view: TalkView
  timeout?: ReturnType<typeof setTimeout>
}

export const HOLD_HINT = 'Keep holding while you speak'

export function HoldTalk(p: {
  disabled: boolean
  onActive: (active: boolean) => void
  onView: (view: TalkView | null) => void
  onHint: (message: string | null) => void
  answerRef?: { current: ((id: number, yes: boolean) => void) | null }
  make?: typeof createTalkClient
}) {
  const active = useRef<Session | null>(null)
  const hideTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const finish = (retain = true) => {
    const session = active.current
    if (!session) return
    active.current = null
    clearTimeout(session.timeout)
    session.client.end()
    if (retain) {
      p.onActive(false)
      if (session.ready) hideTimer.current = setTimeout(() => p.onView(null), 4000)
      else p.onView(null)
    }
  }
  const restartTimeout = (session: Session) => {
    clearTimeout(session.timeout)
    if (!session.held) session.timeout = setTimeout(() => finish(), 30_000)
  }
  const press = () => {
    if (p.disabled || active.current?.held) return
    const existing = active.current
    if (existing) {
      existing.held = true
      existing.replying = false
      existing.view = { ...initialView(), state: 'listening' }
      p.onView(existing.view)
      restartTimeout(existing)
      existing.client.cutIn()
      existing.client.hold()
      return
    }
    clearTimeout(hideTimer.current)
    p.onHint(null)
    const session = {
      held: true, ready: false, replying: false, view: initialView(),
    } as Session
    session.client = (p.make ?? createTalkClient)({
      onLevel: () => {},
      onMessage: (message) => {
        if (active.current !== session) return
        session.view = talkView(session.view, message)
        p.onView(session.view)
        restartTimeout(session)
        if (message.type === 'ready') {
          session.ready = true
          if (session.held) session.client.hold()
        }
        const { state, error } = session.view
        if (!session.held && (state === 'thinking' || state === 'speaking')) session.replying = true
        if (error) p.onHint(error === 'Hub needs the microphone. Allow it for this site in Chrome.' ? 'Mic blocked — allow it in Settings > Apps > Brixo' : error)
        // A yes/no or name question, or an action still running, keeps the session open (the 30 s timeout still ends it).
        const waiting = !!session.view.ask || session.view.acting
        if (state === 'ended' || error || (!session.held && session.replying && state === 'listening' && !waiting)) finish()
      },
    })
    active.current = session
    if (p.answerRef) p.answerRef.current = (id, yes) => { if (active.current === session) session.client.answer(id, yes) }
    p.onActive(true)
    p.onView(session.view)
    void session.client.start()
  }
  const release = () => {
    const session = active.current
    if (!session?.held) return
    session.held = false
    if (!session.ready) {
      finish()
      p.onHint(HOLD_HINT)
      return
    }
    session.client.release()
    restartTimeout(session)
  }

  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') finish() }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      clearTimeout(hideTimer.current)
      finish(false)
    }
  }, [])

  return <button type="button" class="key chat-hold" disabled={p.disabled}
    onPointerDown={(e) => {
      if (e.button !== 0 || !e.isPrimary) return
      e.currentTarget.setPointerCapture(e.pointerId)
      press()
    }}
    onPointerUp={release} onPointerCancel={release} onLostPointerCapture={release} onBlur={release}
    onKeyDown={(e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return
      e.preventDefault()
      if (!e.repeat) press()
    }}
    onKeyUp={(e) => {
      if (e.key !== ' ' && e.key !== 'Enter') return
      e.preventDefault()
      release()
    }}>Hold to talk</button>
}
