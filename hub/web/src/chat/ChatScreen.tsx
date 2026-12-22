import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { HearIt } from '../cards/AddSheet'
import { botName } from '../botName'
import { shrink, toBase64 } from '../photo'
import { BrixoFace } from '../ui/BrixoFace'
import { Sheet } from '../ui/Sheet'
import { sparkOpen } from '../ui/sparks'
import type { TalkView } from '../talk/talkView'
import { useDictation } from '../voice/useDictation'
import { HOLD_HINT, HoldTalk } from './HoldTalk'
import {
  addAttachments, arrivedIds, type BubblePage, bubblePage, canSend, failedRow, isLinkKey, KEY_STATE_LABEL, latestReplyId, linkParts, mergeTurns, mixedNote, newestId, pollLoop, retryRow, sameTurns, sendGroups, sentRow, showTime, sourceTag,
  startRow, swipeStep, turnText, visibleRows, waitMore, waitView, type Attachment, type ChatKey, type ChatMedia, type ChatTurn, type OutRow, type Quote, type Swipe, type Waiting,
} from './chatView'

const PAGE = 50
const WAIT_PAGE = 5 // while waiting for her the poll is every 700 ms: only the newest turns can have changed
const ACCEPT = 'image/*,.pdf,.txt,.md,.csv,.json,.docx'
const MAX_LINES = 4
const FAILED = "Didn't send"
const LONG_PRESS_MS = 500
const FAR_BACK = 'That message is further back.'
const firstLine = (s: string) => s.split('\n').find((l) => l.trim()) ?? ''
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const when = (at: string) => new Date(at).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : null)

const FileIcon = () => (
  <svg class="chat-fileicon" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M6 2h8l5 5v15H6z M14 2v5h5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" /></svg>
)

function Text(p: { text: string }) {
  return <>{linkParts(p.text).map((x, i) => (x.href ? <a key={i} href={x.href} target="_blank" rel="noopener noreferrer">{x.text}</a> : <span key={i}>{x.text}</span>))}</>
}

// A photo that fails to load shows its name instead of a broken icon.
function Photo(p: { m: ChatMedia; onOpen: () => void; settle: () => void }) {
  const [bad, setBad] = useState(false)
  return bad
    ? <span class="chat-missing">{p.m.name}</span>
    : <button type="button" class="chat-photo" onClick={p.onOpen} aria-label={`Open ${p.m.name}`}><img src={p.m.url} alt={p.m.name} loading="lazy" onLoad={p.settle} onError={() => setBad(true)} /></button>
}

function Media(p: { m: ChatMedia; onOpen: (m: ChatMedia) => void; settle: () => void }) {
  if (p.m.kind === 'photo') return <Photo m={p.m} onOpen={() => p.onOpen(p.m)} settle={p.settle} />
  if (p.m.kind === 'video') return <video class="chat-video" controls preload="metadata" playsInline src={p.m.url} aria-label={p.m.name} onLoadedMetadata={p.settle} />
  return <div class="chat-doc"><FileIcon /><span class="chat-docname">{p.m.name}</span><a class="key-sm" href={p.m.url} target="_blank" rel="noopener noreferrer">Open</a></div>
}

/** What a key does when pressed: copy the turn's text (the cook split), open a link, or call the key API. */
export const keyKind = (data: string): 'copy' | 'link' | 'api' => (data === 'copy' ? 'copy' : isLinkKey({ text: '', data }) ? 'link' : 'api')
export function KeyBtn(p: { k: ChatKey; busy: boolean; onPress: () => void }) {
  if (p.k.state) return <button type="button" class="key" disabled>{KEY_STATE_LABEL[p.k.state]}</button>
  if (isLinkKey(p.k)) return <a class="key" href={p.k.data} target="_blank" rel="noopener noreferrer">{p.k.text}</a>
  return <button type="button" class="key" disabled={p.busy} onClick={p.onPress}>{p.busy ? 'One sec' : p.k.text}</button>
}

const OPEN_MS = 550, BODY_MS = 450, BODY_DELAY = 80, CLOSE_MS = 300
const SPRING = 'cubic-bezier(.2,.9,.25,1.15)', EXIT = 'cubic-bezier(.4,0,1,1)'
const flip = (from: DOMRect, to: DOMRect) => `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${from.width / to.width}, ${from.height / to.height})`

// `from`: where the bar face was when he tapped it; the header face springs out of it. `faceBack`: where the bar face is now (null: it is gone). `onUndock`: only on the docked face; the app asks for the PIN, and this chat stays if he cancels.
export function ChatScreen(p: { onClose: () => void; onTalk: () => void; talking: boolean; onOpenPage?: (page: BubblePage) => void; onUndock?: () => void; from?: DOMRect; faceBack?: () => DOMRect | null }) {
  const rootEl = useRef<HTMLDivElement>(null)
  const faceEl = useRef<HTMLDivElement>(null)
  const bodyEl = useRef<HTMLDivElement>(null)
  const closing = useRef(false)
  const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => () => clearTimeout(closeTimer.current), []) // a close that outlives this chat must not close the next one
  const talk = () => { if (!closing.current && !holdActiveRef.current) p.onTalk() } // a Hold to talk session owns the mic: no second one
  const [listening, setListening] = useState(false)
  const [cheer, setCheer] = useState(0)
  const [turns, setTurns] = useState<ChatTurn[]>([])
  const [loaded, setLoaded] = useState(false)
  const [failed, setFailed] = useState(false)
  const [more, setMore] = useState(false)
  const [text, setText] = useState('')
  const [atts, setAtts] = useState<Attachment<File>[]>([])
  const [attErrors, setAttErrors] = useState<string[]>([])
  const [rows, setRows] = useState<OutRow<File>[]>([])
  const [waiting, setWaiting] = useState<Waiting | null>(null)
  const [pill, setPill] = useState(false)
  const [sentIds, setSentIds] = useState<Set<number>>(new Set()) // turns accepted this visit: they keep their Sent ✓ after the server copy replaces the row
  const [zoom, setZoom] = useState<ChatMedia | null>(null)
  const [keyState, setKeyState] = useState<Record<string, string>>({}) // "turn:data" -> 'busy' | an error line
  const [undoErr, setUndoErr] = useState<Record<number, string>>({})
  const [, tick] = useState(0)
  const [target, setTarget] = useState<Quote | null>(null) // the Lily message the next send replies to
  const [copied, setCopied] = useState('') // the Copy key's label after a press; hold is reply, so this is the only way to copy her text
  const [hint, setHint] = useState('')
  const [voiceHint, setVoiceHint] = useState<string | null>(null)
  const [holdActive, setHoldActive] = useState(false)
  const [holdView, setHoldView] = useState<TalkView | null>(null)
  const holdActiveRef = useRef(false); holdActiveRef.current = holdActive
  const holdAnswer = useRef<((id: number, yes: boolean) => void) | null>(null)
  const dictation = useDictation({ getBase: () => text, setText, setMsg: setVoiceHint, onWords: setText })
  useEffect(() => {
    const onVisibility = () => { if (document.visibilityState === 'hidden') dictation.cancel(true) }
    document.addEventListener('visibilitychange', onVisibility)
    return () => document.removeEventListener('visibilitychange', onVisibility)
  }, [])
  useEffect(() => {
    if (voiceHint !== HOLD_HINT) return
    const timer = setTimeout(() => setVoiceHint(null), 3000)
    return () => clearTimeout(timer)
  }, [voiceHint])


  const log = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLTextAreaElement>(null)
  const sendKey = useRef<HTMLButtonElement>(null)
  const arrived = useRef(new Set<number>()) // turns that play the arrival motion; a re-render doesn't restart it, so this never needs clearing
  const sentRef = useRef(new Set<number>()) // same ids as sentIds, for the poll's closure
  const stick = useRef(true) // he hasn't scrolled up away from the bottom
  const lastTop = useRef(0)
  const restore = useRef<{ h: number; top: number } | null>(null)
  const turnsRef = useRef(turns); turnsRef.current = turns
  const rowsRef = useRef(rows); rowsRef.current = rows
  const seenRef = useRef(0)
  const first = useRef(true) // the first load decides whether Show older is offered
  const nextId = useRef(1)
  const urls = useRef(new Map<number, string>()) // attachment id -> object URL for its preview

  const wv = waitView(waiting, turns, Date.now())
  const pollMs = useRef(wv.pollMs); pollMs.current = wv.pollMs
  const shown = useRef(wv.show); shown.current = wv.show // what the wait line says now, for the poll's closure
  const waitingRef = useRef(waiting); waitingRef.current = waiting
  const loop = useRef<{ kick(): void } | null>(null)

  const forget = (ids: number[]) => ids.forEach((id) => { const u = urls.current.get(id); if (u) { URL.revokeObjectURL(u); urls.current.delete(id) } })
  useEffect(() => () => { urls.current.forEach((u) => URL.revokeObjectURL(u)); urls.current.clear() }, [])

  const markSeen = () => {
    const id = newestId(turnsRef.current)
    if (id > seenRef.current) { seenRef.current = id; api.chatSeen(id).catch(() => { seenRef.current = 0 }) }
  }
  const atBottom = () => { const l = log.current; return !l || l.scrollHeight - l.scrollTop - l.clientHeight < 48 }

  // Latest page, merged by id. New turns while he is at the bottom keep him there; otherwise a pill says so.
  // Resolves false when the read failed (the poll loop slows down after 2 in a row).
  const refresh = async (full = false): Promise<boolean> => {
    try {
      const latest = await api.chat(undefined, shown.current && !first.current && !full ? WAIT_PAGE : PAGE)
      setFailed(false)
      const before = new Set(turnsRef.current.map((t) => t.id))
      const merged = mergeTurns(turnsRef.current, latest)
      // A poll that changed nothing redraws nothing. The wait line still has to turn to "still working" at 90 s, which only a redraw shows.
      if (!first.current && sameTurns(turnsRef.current, merged)) {
        if (waitView(waitingRef.current, merged, Date.now()).show !== shown.current) tick((n) => n + 1)
        return true
      }
      const fresh = merged.some((t) => !before.has(t.id))
      arrivedIds(before, merged, first.current, sentRef.current).forEach((id) => arrived.current.add(id))
      turnsRef.current = merged
      setTurns(merged)
      setRows((r) => {
        const keep = visibleRows(r, merged)
        forget(r.filter((x) => !keep.includes(x)).flatMap((x) => x.group.files.map((f) => f.id)))
        return keep
      })
      if (first.current) { first.current = false; setMore(latest.length >= PAGE) }
      if (before.size && merged.some((t) => t.who === 'lily' && !before.has(t.id))) setCheer((n) => n + 1)
      if (fresh && before.size) { if (stick.current) markSeen(); else setPill(true) }
      return true
    } catch { setFailed(true); return false } finally { setLoaded(true) }
  }

  useEffect(() => {
    void refresh().then(() => { stick.current = true; markSeen() })
    const l = pollLoop({ refresh, pollMs: () => pollMs.current, visible: () => document.visibilityState === 'visible' })
    loop.current = l
    // Back after a gap: read a full page so her reply cannot fall outside the 5 newest.
    const vis = () => { if (document.visibilityState === 'visible') void refresh(true) }
    document.addEventListener('visibilitychange', vis)
    return () => { l.stop(); loop.current = null; document.removeEventListener('visibilitychange', vis) }
  }, [])
  // A send was accepted: poll at the fast interval from now, not when the slow tick was due.
  useEffect(() => { if (waiting) loop.current?.kick() }, [waiting])

  // Open: the face springs out of the bar face, the chat body slides up behind it. No bar rectangle: the face fades in. Reduced motion: nothing moves.
  useLayoutEffect(() => {
    const f = faceEl.current, b = bodyEl.current, r = rootEl.current
    if (!f || !b || reducedMotion() || typeof f.animate !== 'function') return
    r?.animate([{ backgroundColor: 'transparent' }, { backgroundColor: 'var(--bg)' }], { duration: 220, easing: 'ease-out' }) // home fades under the sheet, no hard cut (design-gate r1)
    b.animate([{ transform: 'translateY(100%)' }, { transform: 'none' }], { duration: BODY_MS, delay: BODY_DELAY, easing: SPRING, fill: 'backwards' })
    const to = f.getBoundingClientRect()
    if (p.from && to.width) f.animate([{ transformOrigin: '0 0', transform: flip(p.from, to) }, { transformOrigin: '0 0', transform: 'none' }], { duration: OPEN_MS, easing: SPRING })
    else f.animate([{ opacity: 0, transform: 'scale(.8)' }, { opacity: 1, transform: 'none' }], { duration: 250, easing: 'ease-out' })
  }, [])
  // Close: the body slides down while the face flies back to the bar; unmount after 300 ms. Reduced motion: at once.
  const close = () => {
    if (closing.current) return
    const f = faceEl.current, b = bodyEl.current, r = rootEl.current
    if (reducedMotion() || !f || !b || !r || typeof f.animate !== 'function') { p.onClose(); return }
    closing.current = true
    r.style.pointerEvents = 'none' // face, Talk and Send are dead while it slides away
    const opt = { duration: CLOSE_MS, easing: EXIT, fill: 'forwards' as const }
    b.animate([{ transform: 'none' }, { transform: 'translateY(100%)' }], opt)
    r.animate([{ backgroundColor: 'var(--bg)' }, { backgroundColor: 'transparent' }], opt)
    const to = p.faceBack?.(), at = f.getBoundingClientRect()
    if (to && at.width) f.animate([{ transformOrigin: '0 0', transform: 'none' }, { transformOrigin: '0 0', transform: flip(to, at) }], opt)
    else f.animate([{ opacity: 1 }, { opacity: 0 }], opt)
    closeTimer.current = setTimeout(p.onClose, CLOSE_MS)
  }

  // Back from the call: pick up what was said there.
  const wasTalking = useRef(p.talking)
  useEffect(() => { if (wasTalking.current && !p.talking) void refresh(true); wasTalking.current = p.talking }, [p.talking])

  useLayoutEffect(() => {
    const l = log.current
    if (!l) return
    if (restore.current) { l.scrollTop = l.scrollHeight - restore.current.h + restore.current.top; restore.current = null }
    else if (stick.current) l.scrollTop = l.scrollHeight
  }, [turns, rows, wv.show, loaded, atts.length])

  // The keyboard opening or closing resizes the log: stay at the bottom if that is where he was.
  useEffect(() => {
    const l = log.current
    if (!l || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(() => { if (stick.current) l.scrollTop = l.scrollHeight })
    ro.observe(l)
    return () => ro.disconnect()
  }, [])

  const older = async () => {
    const first = turnsRef.current[0]
    if (!first) return
    try {
      const page = await api.chat(first.id, PAGE)
      const l = log.current
      if (l) restore.current = { h: l.scrollHeight, top: l.scrollTop }
      stick.current = false
      setMore(page.length >= PAGE)
      setTurns((t) => mergeTurns(t, page))
    } catch { setFailed(true) }
  }

  // An image or video that finishes loading makes the log taller: if he was at the bottom he stays there.
  const settle = () => { const l = log.current; if (stick.current && l) l.scrollTop = l.scrollHeight }
  // Only scrolling up lets go of the bottom: a late image makes the log taller without moving scrollTop, and that must not count.
  const onScroll = () => {
    const l = log.current
    if (!l) return
    const up = l.scrollTop < lastTop.current
    lastTop.current = l.scrollTop
    if (atBottom()) { stick.current = true; setPill(false); markSeen() } else if (up) stick.current = false
  }
  const toBottom = () => { stick.current = true; setPill(false); const l = log.current; if (l) l.scrollTop = l.scrollHeight; markSeen() }

  // ---- composer ----
  const grow = () => {
    const b = box.current
    if (!b) return
    b.style.height = 'auto'
    const line = parseFloat(getComputedStyle(b).lineHeight) || 20
    b.style.height = `${Math.min(b.scrollHeight, line * MAX_LINES + 20)}px`
  }
  useEffect(grow, [text])

  const pick = (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const files = Array.from(input.files ?? [])
    input.value = '' // the same file can be picked again after Remove
    if (!files.length) return
    const r = addAttachments(atts, files, nextId.current)
    nextId.current += files.length + atts.length + 1
    r.list.filter((a) => a.kind === 'image' && !urls.current.has(a.id)).forEach((a) => urls.current.set(a.id, URL.createObjectURL(a.file)))
    setAtts(r.list)
    setAttErrors(r.errors)
  }
  const remove = (id: number) => { forget([id]); setAtts((a) => a.filter((x) => x.id !== id)); setAttErrors([]) }

  const body = async (g: OutRow<File>['group']) => {
    if (g.kind === 'photos') return { jpegs: await Promise.all(g.files.map((f) => shrink(f.file))), ...(g.text ? { text: g.text } : {}) }
    if (g.kind === 'doc') return { doc: { name: g.files[0].name, base64: await toBase64(g.files[0].file) }, ...(g.text ? { text: g.text } : {}) }
    return { text: g.text }
  }
  const bodyOf = async (r: OutRow<File>) => ({ ...(await body(r.group)), ...(r.replyTo ? { replyTo: r.replyTo.id } : {}) })
  const sendRow = async (r: OutRow<File>) => {
    try {
      const res = await api.chatSend(await bodyOf(r))
      setRows((all) => all.map((x) => (x.key === r.key ? sentRow(x, res.turnId) : x)))
      sentRef.current.add(res.turnId)
      setSentIds((ids) => new Set(ids).add(res.turnId))
      setWaiting((w) => waitMore(w, res.turnId, turnsRef.current, Date.now()))
      void refresh()
    } catch (e) {
      setRows((all) => all.map((x) => (x.key === r.key ? failedRow(x, errText(e) ?? undefined) : x)))
    }
  }
  const submit = async () => {
    if (closing.current) return
    dictation.cancel(true)
    if (!canSend(text, atts)) return
    if (target && atts.length) { setAttErrors(["A reply can't carry files. Remove them or cancel the reply."]); return }
    const made = sendGroups(text, atts).map((g) => startRow(nextId.current++, g, target))
    setTarget(null)
    if (sendKey.current) sparkOpen(sendKey.current)
    setRows((r) => [...r, ...made])
    setText(''); setAtts([]); setAttErrors([]) // the rows hold the text and files now; previews stay alive until the server copy replaces them
    stick.current = true
    for (const r of made) await sendRow(r) // photos first, one request each; a failed one doesn't stop the next
  }
  const retry = (r: OutRow<File>) => {
    const again = retryRow(r)
    setRows((all) => all.map((x) => (x.key === r.key ? again : x)))
    void sendRow(again)
  }

  // ---- keys and undo ----
  const patchTurn = (id: number, f: (t: ChatTurn) => ChatTurn) => {
    turnsRef.current = turnsRef.current.map((x) => (x.id === id ? f(x) : x))
    setTurns(turnsRef.current)
  }
  const press = async (t: ChatTurn, data: string) => {
    const id = `${t.id}:${data}`
    if (keyKind(data) === 'copy') { // the key stays: nothing goes to the API, the text goes to the clipboard
      let msg = 'Copied'
      try { await navigator.clipboard.writeText(t.text) } catch { msg = "Couldn't copy" }
      setKeyState((s) => ({ ...s, [id]: msg }))
      setTimeout(() => setKeyState((s) => { const n = { ...s }; delete n[id]; return n }), 2000)
      return
    }
    setKeyState((s) => ({ ...s, [id]: 'busy' }))
    try {
      await api.chatKey(t.id, data)
      const page = bubblePage(t.keys?.find((k) => k.data === data) ?? { text: '', data })
      if (page) p.onOpenPage?.(page) // the phone shows the page the desk bubble offered
      setKeyState((s) => { const n = { ...s }; delete n[id]; return n })
      patchTurn(t.id, (x) => ({ ...x, keys: x.keys?.flatMap((k) => (k.data !== data ? [k] : k.bubble ? [{ ...k, state: 'done' as const }] : [])) ?? null })) // a desk bubble's button stays, as a disabled Done // refresh only fetches the newest page
      await refresh()
    } catch (e) {
      setKeyState((s) => ({ ...s, [id]: errText(e) ?? "That didn't work. Try again." }))
    }
  }
  const undo = async (t: ChatTurn) => {
    try { await api.chatUndo(t.id); setUndoErr((s) => { const n = { ...s }; delete n[t.id]; return n }); patchTurn(t.id, (x) => ({ ...x, undoable: false })); await refresh() }
    catch { setUndoErr((s) => ({ ...s, [t.id]: "Couldn't undo that." })) }
  }

  // ---- reply: swipe a Lily bubble right, or hold it ----
  const drag = useRef<{ t: ChatTurn; id: number; x: number; y: number; lock: Swipe['locked']; armed: boolean; still: boolean; timer: number; held: boolean; el: HTMLElement; calm: boolean } | null>(null)
  const swallow = useRef(false) // the click that follows a drag or a hold must not open the link or press the key under the finger
  const reply = (t: ChatTurn) => { setTarget({ id: t.id, text: t.text }); setCopied(''); setAttErrors([]); box.current?.focus() }
  const copy = (text: string) => {
    navigator.clipboard.writeText(text).then(() => setCopied('Copied'), () => setCopied("Couldn't copy"))
    setTimeout(() => setCopied(''), 2000)
  }
  const paint = (el: HTMLElement, dx: number, calm: boolean, ease: boolean) => {
    el.style.transition = ease ? 'transform 150ms var(--ease)' : 'none'
    el.style.transform = calm || !dx ? '' : `translateX(${dx}px)`
    const hintEl = el.previousElementSibling as HTMLElement | null
    if (hintEl) hintEl.style.opacity = String(Math.min(1, dx / 60))
  }
  const dragStart = (e: PointerEvent, t: ChatTurn) => {
    if (drag.current || (e.pointerType === 'mouse' && e.button !== 0)) return
    const el = e.currentTarget as HTMLElement
    const d = { t, id: e.pointerId, x: e.clientX, y: e.clientY, lock: null as Swipe['locked'], armed: false, still: true, held: false, el, calm: reducedMotion(), timer: 0 }
    d.timer = window.setTimeout(() => { if (drag.current === d && d.still) { d.held = true; swallow.current = true; navigator.vibrate?.(10); reply(t) } }, LONG_PRESS_MS)
    drag.current = d
  }
  const dragMove = (e: PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 10) { d.still = false; clearTimeout(d.timer) } // before the y-lock return, so a scroll never long-presses
    if (d.lock === 'y') return
    const s = swipeStep(d.x, d.y, e.clientX, e.clientY, window.innerWidth)
    if (s.locked === 'y') { if (d.armed) { d.armed = false; paint(d.el, 0, d.calm, !d.calm) } d.lock = 'y'; return } // drifted into a scroll: no reply
    if (s.locked === 'x' && d.lock !== 'x') { d.lock = 'x'; try { d.el.setPointerCapture(e.pointerId) } catch { /* capture is a nicety */ } }
    if (d.lock !== 'x') return
    paint(d.el, s.dx, d.calm, false)
    if (s.armed && !d.armed) navigator.vibrate?.(10)
    d.armed = s.armed
  }
  const dragEnd = (e: PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    clearTimeout(d.timer)
    if (d.lock === 'x') swallow.current = true
    if (swallow.current) setTimeout(() => { swallow.current = false }, 80)
    paint(d.el, 0, d.calm, !d.calm)
    if (e.type === 'pointerup' && d.armed) reply(d.t)
  }
  const eatClick = (e: Event) => { if (swallow.current) { e.preventDefault(); e.stopPropagation(); swallow.current = false } }
  const swipeProps = (t: ChatTurn) => ({
    onPointerDown: (e: PointerEvent) => dragStart(e, t), onPointerMove: dragMove, onPointerUp: dragEnd, onPointerCancel: dragEnd,
    onClickCapture: eatClick, onContextMenu: (e: Event) => { if (drag.current || swallow.current) e.preventDefault() }, // Chrome's own long-press would cancel ours
  })

  // Tap a quote: scroll to that turn and flash it; older pages are loaded (3 at most) until it is found.
  const jump = async (id: number) => {
    const find = () => log.current?.querySelector<HTMLElement>(`[data-turn="${id}"]`) ?? null
    let el = find()
    for (let n = 0; !el && n < 3 && turnsRef.current[0] && turnsRef.current[0].id > id; n++) {
      try {
        const page = await api.chat(turnsRef.current[0].id, PAGE)
        stick.current = false
        setMore(page.length >= PAGE)
        turnsRef.current = mergeTurns(turnsRef.current, page)
        setTurns(turnsRef.current)
      } catch { break }
      await new Promise((r) => requestAnimationFrame(() => r(null)))
      el = find()
    }
    if (!el) { setHint(FAR_BACK); setTimeout(() => setHint(''), 3000); return }
    stick.current = false
    el.scrollIntoView({ block: 'center', behavior: reducedMotion() ? 'auto' : 'smooth' })
    el.classList.add('flash')
    setTimeout(() => el!.classList.remove('flash'), 1000)
  }
  const quoteOf = (q: Quote) => <button type="button" class="chat-quote" onClick={() => void jump(q.id)} aria-label={`Go to the message you replied to: ${firstLine(q.text)}`}>{firstLine(q.text)}</button>

  const replyId = latestReplyId(turns)
  const heardFor = (i: number) => turns.slice(0, i).findLast((t) => t.who === 'james')?.text ?? ''
  const note = mixedNote(atts)
  const shownRows = visibleRows(rows, turns)

  return (
    <div class="chat" ref={rootEl} role="dialog" aria-label={`Chat with ${botName()}`}>
      <div class="chat-col">
        <div class={`chat-head${wv.show ? ' busy' : ''}`}><h2><span class={holdActive ? 'chat-face big' : 'chat-face'} ref={faceEl}><BrixoFace size="talk" onTalk={talk} listening={listening} cheer={cheer} /></span>{botName()}{wv.show && <span class="led blink" aria-hidden="true" />}</h2><span class="chat-head-keys">{p.onUndock && <button type="button" class="textbtn" onClick={p.onUndock}>Undock</button>}<button type="button" class="textbtn" onClick={close}>Close</button></span>
          {holdView && <div class="chat-live" role="status" onClick={() => setHoldView(null)}>
            {holdView.you && <p class="chat-live-you">{holdView.you}</p>}
            <p>{holdView.ask ? holdView.ask.text : holdView.lily || '…'}</p>
            {holdView.ask && !holdView.ask.name && <div class="chat-live-yesno" onClick={(e) => e.stopPropagation()}>
              <button type="button" class="key" onClick={() => holdAnswer.current?.(holdView.ask!.id, false)}>No</button>
              <button type="button" class="key go" onClick={() => holdAnswer.current?.(holdView.ask!.id, true)}>Yes</button>
            </div>}
          </div>}
        </div>
        <div class="chat-body" ref={bodyEl}>
        <div class="chat-logwrap">
          <div class="chat-log" ref={log} onScroll={onScroll} role="log" aria-label={`Conversation with ${botName()}`}>
            {more && <button type="button" class="textbtn chat-older" onClick={older}>Show older</button>}
            {!loaded && <p class="notice">Loading…</p>}
            {failed && <p class="notice err" role="status">Can't reach Life Hub — retrying</p>}
            {turns.map((t, i) => {
              const tag = sourceTag(t.source)
              return (
                <div key={t.id} data-turn={t.id}>
                  {showTime(i ? turns[i - 1].at : null, t.at) && <div class="chat-time">{when(t.at)}</div>}
                  <div class={`chat-row ${t.who === 'james' ? 'me' : 'her'}`}>
                    {t.who === 'lily' && <span class="chat-replyhint" aria-hidden="true">↩</span>}
                    <div class={`chat-bubble${arrived.current.has(t.id) ? ' enter' : ''}${t.who === 'lily' ? ' swipe' : ''}`} {...(t.who === 'lily' ? swipeProps(t) : {})}>
                      {t.replyTo && quoteOf(t.replyTo)}
                      {t.who === 'lily' && (i === 0 || turns[i - 1].who !== 'lily') && <small class="chat-who">{botName()}</small>}
                      {t.media?.map((m, j) => <Media key={j} m={m} onOpen={setZoom} settle={settle} />)}
                      {turnText(t) && <p class="chat-text"><Text text={turnText(t)} /></p>}
                      {tag && <small class="chat-tag">{tag}</small>}
                      {sentIds.has(t.id) && <small class="chat-state" role="status">Sent ✓</small>}
                      {t.keys && (
                        <div class="chat-keys">
                          {t.keys.map((k) => {
                            const s = keyState[`${t.id}:${k.data}`]
                            return <div key={k.data}>
                              <KeyBtn k={k} busy={s === 'busy'} onPress={() => press(t, k.data)} />
                              {s && s !== 'busy' && <p class={keyKind(k.data) === 'copy' ? 'hint' : 'hint err'} role="status">{s}</p>}
                            </div>
                          })}
                        </div>
                      )}
                      {t.who === 'lily' && (t.undoable || t.id === replyId) && (
                        <div class="chat-actions">
                          {t.undoable && <button type="button" class="key-sm" onClick={() => undo(t)}>Undo</button>}
                          {t.id === replyId && <HearIt key={t.id} heard={heardFor(i)} reply={t.text} auto={false} btn="key-sm" />}
                        </div>
                      )}
                      {undoErr[t.id] && <p class="hint err" role="status">{undoErr[t.id]}</p>}
                    </div>
                  </div>
                </div>
              )
            })}
            {shownRows.map((r) => (
              <div key={`o${r.key}`} class="chat-row me">
                <div class="chat-bubble enter">
                  {r.replyTo && <p class="chat-quote static">{firstLine(r.replyTo.text)}</p>}
                  {r.group.kind === 'photos' && <div class="chat-thumbs">{r.group.files.map((f) => <img key={f.id} src={urls.current.get(f.id)} alt={f.name} onLoad={settle} />)}</div>}
                  {r.group.kind === 'doc' && <div class="chat-doc"><FileIcon /><span class="chat-docname">{r.group.files[0].name}</span></div>}
                  {r.group.text && <p class="chat-text"><Text text={r.group.text} /></p>}
                  <small class="chat-state" role="status">
                    {r.state === 'sending' ? 'Sending…' : r.state === 'sent' ? 'Sent ✓' : <>{FAILED}{r.error ? `: ${r.error}` : ''} <button type="button" class="key-sm" onClick={() => retry(r)}>Retry</button></>}
                  </small>
                </div>
              </div>
            ))}
            {wv.show && (
              <p class="chat-wait" role="status">
                {wv.show === 'reading'
                  ? <span class="chat-dots" aria-hidden="true"><i /><i /><i /></span>
                  : <span class="led blink" aria-hidden="true" />}
                {wv.show === 'reading' ? `${botName()} is reading…` : 'Still working. Your message is saved.'}
              </p>
            )}
          </div>
          {pill && <button type="button" class="chat-pill" onClick={toBottom}>New message</button>}
        </div>
        {atts.length > 0 && (
          <div class="chat-strip">
            <ul>
              {atts.map((a) => (
                <li key={a.id}>
                  {a.kind === 'image' ? <img src={urls.current.get(a.id)} alt="" /> : <FileIcon />}
                  <span class="chat-docname">{a.name}</span>
                  <button type="button" class="textbtn" aria-label={`Remove ${a.name}`} onClick={() => remove(a.id)}>Remove</button>
                </li>
              ))}
            </ul>
            {note && <p class="hint">{note}</p>}
          </div>
        )}
        {(voiceHint || hint) && <p class={voiceHint && voiceHint !== HOLD_HINT ? 'hint err' : 'hint'} role="status">{voiceHint || hint}</p>}
        {target && (
          <div class="chat-replybar">
            <div class="chat-replytext"><small>Replying to {botName()}</small><span>{firstLine(target.text)}</span></div>
            <button type="button" class="textbtn" onClick={() => copy(target.text)}>{copied || 'Copy'}</button>
            <button type="button" class="textbtn" aria-label="Cancel reply" onClick={() => setTarget(null)}>✕</button>
          </div>
        )}
        {attErrors.length > 0 && <p class="hint err" role="status">{attErrors.join(' · ')}</p>}
        <div class="chat-composer">
          <label class="key iconkey chat-camera" aria-label="Camera">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
            <input class="sr" type="file" accept="image/*" capture="environment" onChange={pick} />
          </label>
          <label class="key iconkey chat-attach" aria-label="Attach a file">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20.5 11.5l-8.4 8.4a5.5 5.5 0 0 1-7.8-7.8l8.4-8.4a3.7 3.7 0 0 1 5.2 5.2l-8.4 8.4a1.8 1.8 0 0 1-2.6-2.6l7.8-7.8" /></svg>
            <input class="sr" type="file" multiple accept={ACCEPT} onChange={pick} />
          </label>
          <textarea ref={box} rows={1} aria-label={`Message ${botName()}`} placeholder={`Message ${botName()}`} value={text} onInput={(e) => setText((e.currentTarget as HTMLTextAreaElement).value)} onFocus={() => setListening(true)} onBlur={() => setListening(false)} />
          <button type="button" ref={sendKey} class="key go chat-send" disabled={!dictation.recording && !canSend(text, atts)} onClick={() => void submit()}>Send</button>
        </div>
        <div class="chat-voice">
          <HoldTalk disabled={dictation.recording || dictation.stopping} onActive={setHoldActive} onView={setHoldView} onHint={setVoiceHint} answerRef={holdAnswer} />
          <button type="button" class="key" disabled={holdActive || dictation.stopping} aria-pressed={dictation.recording} onClick={dictation.toggle}>{dictation.recording ? 'Stop' : 'Talk to type'}</button>
        </div>
        </div>
      </div>
      {zoom && <Sheet title={zoom.name} onClose={() => setZoom(null)}><img class="chat-zoom" src={zoom.url} alt={zoom.name} /></Sheet>}
    </div>
  )
}
