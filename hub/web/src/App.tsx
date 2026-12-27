import { focusBlock } from './fun'
import { typingSwipe, dockSwipeStart } from './swipeUp'
import { useCallback, useEffect, useMemo, useRef, useState } from 'preact/hooks'
import { api } from './api'
import { Home } from './Home'
import { LifePage } from './Life'
import { WorkPage, workDone, type Pick } from './Work'
import { AddControl } from './cards/AddControl'
import { TILE_IDS, tileShown, pageAfterBlockEnd, tileLabel, type LifeTile, type TileId, type WorkTile, LOAD_NOTICE, loadFailure } from './homeView'
import { landing } from './landing'
import { openEngineerJob } from './cards/EngineerCard'
import { askReminderRound } from './russianView'
import { watchPageLang } from './learnView'
import { EditSheet } from './cards/EditSheet'
import { SettingsSheet } from './cards/SettingsSheet'
import { deadSettings, settingsPop } from './settings/table'
import { syncLook } from './look'
import { botName, setBotName } from './botName'
import { StreakSheet } from './cards/StreakSheet'
import { StressSheet } from './cards/StressSheet'
import { TopRow } from './cards/TopRow'
import { breakTask, importantTask, pinTask } from './focusActions'
import { idleTarget, nextUp, type Actions, type EditTarget, type Ended } from './screen'
import { resumeSide, startSide, type SavedSide } from './startSide'
import { remaining } from './time'
import { reducedMotion } from './useNow'
import type { Side, Today } from './types'
import type { BubblePage } from './chat/chatView'
import { ChatScreen } from './chat/ChatScreen'
import { TalkScreen } from './talk/TalkScreen'
import { BottomBar } from './ui/BottomBar'
import { PageHero } from './ui/PageHero'
import { sparkTick } from './ui/sparks'
import { reactToTask } from './ui/BrixoFace'
import { onGains, pushGains } from './game/gains'
import type { GameSheet } from './game/sheet'
import { Juice } from './game/Juice'
import { CharacterSheet } from './game/CharacterSheet'
import { TreatShop } from './game/TreatShop'

const POP_MS = 1600
const LOAD = Date.now() // marks this page load's own Settings history entries

// After 18:00 the app opens on Life unless Robin switched by hand today.
const savedSide = (): SavedSide | null => {
  try { return { side: localStorage.getItem('hub.side') === 'life' ? 'life' : 'work', at: localStorage.getItem('hub.sideAt') } } catch { return null /* no storage: just the time of day decides */ }
}
const openingSide = (): Side => startSide(new Date().toISOString(), savedSide())

export function App() {
  const [side, setSide] = useState<Side>(openingSide)
  const [today, setToday] = useState<Today | null>(null)
  const [failed, setFailed] = useState<false | 'down' | 'unpaired'>(false)
  const [message, setMessage] = useState<string | null>(null)
  const [focusMin, setFocusMin] = useState(20)
  const [, relang] = useState(0)
  useEffect(() => watchPageLang(() => relang((n) => n + 1)), []) // the lesson page's title follows the language
  const [features, setFeatures] = useState<string[] | undefined>(undefined) // undefined until Hub answers: all shown
  const [breakMin, setBreakMin] = useState(5)
  const [stressOpen, setStressOpen] = useState(false)
  const [doneIds, setDoneIds] = useState<Set<number>>(new Set())
  const [ended, setEnded] = useState<Ended | null>(null)
  const [sheet, setSheet] = useState(false)
  const [charOpen, setCharOpen] = useState(false)
  const [shopOpen, setShopOpen] = useState(false)
  const [game, setGame] = useState<GameSheet | null>(null)
  // Which Settings page shows ('home', a group or a page behind a row); null = closed. Each one owns a history entry, so Back steps out one level.
  const [settingsPage, setSettingsPage] = useState<string | null>(null)
  const settingsRef = useRef<string | null>(null)
  const showSettings = (page: string | null) => { settingsRef.current = page; setSettingsPage(page) }
  const openSettings = (page = 'home') => {
    if (settingsRef.current === page) return // a double tap must not push twice
    history.pushState({ settings: page, load: LOAD }, '')
    showSettings(page)
  }
  const backSettings = () => { if (history.state?.settings) history.back(); else showSettings(null) }
  const [, setShownName] = useState(botName()) // botName() is read while rendering, so a change needs a render
  const applyName = (n: string) => { setBotName(n); setShownName(n) }
  const [finishedHere, setFinishedHere] = useState(false)
  const [editing, setEditing] = useState<EditTarget | null>(null)
  const [chatting, setChatting] = useState(false) // the Lily chat
  const [talking, setTalking] = useState(false) // the voice call, opened from the chat
  const [open, setOpen] = useState<TileId | null>(null)
  // A page belongs to one side, so any side change closes it first.
  const closePage = () => { if (openRef.current) { openRef.current = null; setOpen(null); setFlip(null); if (history.state?.tile) history.back() } }
  const [flip, setFlip] = useState<TileId | null>(null) // the tile a page grows from / shrinks back to, named only while a transition runs
  const [flash, setFlash] = useState<{ tile: TileId; text: string } | null>(null) // the line a ?tile= landing shows on its page
  const [pick, setPick] = useState<Pick>(null) // what the idle clock is set to; Add and Focus both read it

  const sideRef = useRef(side)
  const asked = useRef(0)
  const prev = useRef<Today | null>(null)
  const handled = useRef(new Set<number>()) // block ids whose end we already showed
  const openRef = useRef<TileId | null>(null)
  const goRef = useRef<(to: TileId | null, el?: HTMLElement) => void>(() => {})
  const chatRef = useRef(false)
  const [chatFrom, setChatFrom] = useState<DOMRect | undefined>()
  const barFace = useRef<HTMLButtonElement>(null)
  const talkRef = useRef(false)

  const load = useCallback(async () => {
    const n = ++asked.current
    try {
      const t = await api.today(sideRef.current)
      if (n !== asked.current) return
      setFailed(false)
      setToday(t)
    } catch (e) {
      if (n === asked.current) setFailed(loadFailure(e))
    }
  }, [])

  const startEnd = useCallback((block: Today['running'] & object, endAt: number) => {
    if (handled.current.has(block.id)) return
    handled.current.add(block.id)
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
    setEnded({ block, endAt, phase: calm ? 'break' : 'pop' })
    if (sideRef.current === 'work' && pageAfterBlockEnd(openRef.current) && !document.querySelector('.scrim')) goRef.current('focus') // the pop and the break must be seen, but never at the cost of half-typed text
    if (!calm) setTimeout(() => setEnded((e) => (e && e.block.id === block.id ? { ...e, phase: 'break' } : e)), POP_MS)
  }, [])

  // Poll every 30 s and whenever the app comes back to the front.
  useEffect(() => {
    sideRef.current = side
    setToday(null)
    void load()
    const poll = setInterval(load, 30_000)
    const seen = () => {
      if (document.visibilityState !== 'visible') return
      const to = resumeSide(new Date().toISOString(), savedSide(), sideRef.current)
      if (to) { closePage(); setSide(to) } // a PWA resumed at 19:00 lands on Life; the side effect reloads
      else void load()
    }
    document.addEventListener('visibilitychange', seen)
    return () => { clearInterval(poll); document.removeEventListener('visibilitychange', seen) }
  }, [side, load])

  // The sheet feeds the ring and buffs: fetched with today, and again after any gain.
  const gameSeq = useRef(0) // a slow older GET must not overwrite a newer sheet
  const loadGame = useCallback(() => { const n = ++gameSeq.current; api.game().then((g) => { if (n === gameSeq.current) setGame(g) }).catch(() => {}) }, [])
  useEffect(() => { loadGame(); return onGains(loadGame) }, [loadGame])

  // Passive gains (steps, sleep, achievements) arrive by polling; the bus drops ids it already pushed.
  useEffect(() => {
    const poll = () => { if (document.visibilityState === 'visible') { api.gameGains().then((r) => pushGains(r.gains)).catch(() => {}); loadGame() } }
    poll()
    const id = setInterval(poll, 60_000)
    document.addEventListener('visibilitychange', poll)
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', poll) }
  }, [loadGame])

  useEffect(() => {
    const req = api.settings()
    req.then((s) => { setFocusMin(Number(s.focus_min) || 20); setBreakMin(Number(s.break_min) || 5); applyName(s.assistant_name); setFeatures(s.features) }).catch(() => {})
    void syncLook(() => req)
  }, [])

  // The running block disappeared from the poll and finished: show its end.
  useEffect(() => {
    if (!today) return
    const before = focusBlock(prev.current?.running)
    if (before && focusBlock(today.running)?.id !== before.id) {
      const row = today.blocksToday.find((b) => b.id === before.id)
      if (row?.completed) startEnd(before, Date.parse(row.endedAt ?? new Date().toISOString()))
    }
    if (prev.current && !workDone(prev.current) && workDone(today)) setFinishedHere(true)
    prev.current = today
  }, [today, startEnd])

  // Remaining hits 0 while the app is open.
  useEffect(() => {
    const id = setInterval(() => {
      const r = focusBlock(prev.current?.running)
      if (r && !handled.current.has(r.id) && remaining(r.startedAt, r.plannedMin, Date.now()) === 0) {
        startEnd(r, Date.parse(r.startedAt) + r.plannedMin * 60_000)
        void load()
      }
    }, 1000)
    return () => clearInterval(id)
  }, [startEnd, load])

  // the refresh after a failed action must not wipe its message, so it clears itself instead
  const fail = (what: string) => { setMessage(what); setTimeout(() => setMessage((m) => (m === what ? null : m)), 6000); void load() }

  const act: Actions = {
    startBlock: (lane, taskId) => api.startBlock({ side: 'work', lane, taskId }).then(() => { setEnded(null); return load() }).catch(() => fail('Could not start the block')),
    stopBlock: (id, completed) => api.stopBlock(id, completed).then(load).catch(() => fail('Could not stop the block')),
    toggleTask: (t, el) => {
      if (doneIds.has(t.id)) return
      setDoneIds(new Set(doneIds).add(t.id))
      sparkTick(el); reactToTask()
      // hold the struck-through row while the sparks fly, then the refresh removes it
      api.doneTask(t.id).then(() => new Promise((r) => setTimeout(r, 1200))).then(load).catch(() => {
        setDoneIds((s) => { const n = new Set(s); n.delete(t.id); return n })
        fail('Could not save that tick')
      })
    },
    dropTask: (t) => api.dropTask(t.id).then(load).catch(() => fail('Could not remove that task')),
    moveTask: (t) => api.moveTask(t.id, t.side === 'work' ? 'life' : 'work').then(load).catch(() => fail('Could not move that task')),
    pinTask: (t) => void pinTask(t, { load, fail }),
    importantTask: (t) => void importantTask(t, { load, fail }),
    breakTask: (t) => void breakTask(t, { load, fail }),
    removeLog: (l) => api.removeLog(l.id).then(load).catch(() => fail('Could not remove that entry')),
    dropReminder: (r) => api.dropReminder(r.id).then(load).catch(() => fail('Could not remove that reminder')),
    backToWork: () => setEnded(null),
    reload: load,
    edit: setEditing,
  }

  // Open or close a page. The tapped tile grows to the page (and back); no support or reduced motion: instant.
  // Opening pushes a history entry so Android's back gesture closes the page instead of leaving the app.
  const go = (to: TileId | null, el?: HTMLElement) => {
    const from = openRef.current
    if (to === from) return
    if (to && !history.state?.tile) history.pushState({ tile: to }, '')
    else if (to) history.replaceState({ tile: to }, '')
    const change = () => { openRef.current = to; setOpen(to); setFlip(to ? null : from); window.scrollTo(0, 0) }
    const start = (document as Document & { startViewTransition?: (cb: () => Promise<void>) => { finished: Promise<unknown> } }).startViewTransition
    if (!start || reducedMotion()) { change(); return }
    if (el) el.style.viewTransitionName = 'tile'
    start.call(document, async () => { change(); await new Promise((r) => setTimeout(r, 0)) }).finished
      .catch(() => {}).finally(() => { if (el) el.style.viewTransitionName = ''; setFlip(null) })
  }
  goRef.current = go
  useEffect(() => {
    if (history.state?.tile || history.state?.chat || history.state?.settings) history.replaceState(null, '') // a reload lands on home, so the old page, chat or settings entry must not count as open
    // Back closes the call first, then the chat, then a page. The chat and the call each own a history entry, like a page does.
    const pop = () => {
      if (chatRef.current) {
        const st = history.state
        if (!st?.chat) { talkRef.current = false; chatRef.current = false; setTalking(false); setChatting(false); void load(); openAfterChat() }
        else if (!st.talk && talkRef.current) { talkRef.current = false; setTalking(false) }
        return
      }
      // A Settings entry with no Settings to show (left from before a reload, or reached with Forward): step past it.
      if (deadSettings(settingsRef.current, history.state, LOAD)) { showSettings(null); history.back(); return }
      const settings = settingsPop(settingsRef.current, history.state)
      if (settings !== undefined) { showSettings(settings); return }
      goRef.current(null)
    }
    window.addEventListener('popstate', pop)
    // ?lily=1 (the phone alert's tap) opens the chat on load, then the param is gone so a reload doesn't reopen it.
    if (new URLSearchParams(location.search).get('lily') === '1') { history.replaceState(null, '', location.pathname + location.hash); openChat() }
    // ?tile=<id> (Spotify's connect sends him back with it) opens that Life page, then the params are gone so a reload doesn't reopen it.
    const search = location.search
    if (/[?&]tile=/.test(search)) history.replaceState(null, '', location.pathname + location.hash)
    // The link needs to know which parts of Hub are on, so it waits for the settings (a failed fetch shows every page).
    void api.settings().then((s) => s.features, () => undefined).then((f) => {
      const landed = landing(search, f)
      if (!landed) return
      sideRef.current = 'life'; setSide('life') // the page is a Life page; hub.side is not saved, so the next open still picks its own side
      if (landed.text) setFlash({ tile: landed.tile, text: landed.text })
      if (landed.round) askReminderRound()
      if (landed.job) openEngineerJob(landed.job)
      goRef.current(landed.tile) // PageHero focuses the page title
    })
    return () => window.removeEventListener('popstate', pop)
  }, [])
  // The bar face's rectangle (from the click) is where the chat header's face springs out of.
  const openChat = (ev?: MouseEvent) => {
    if (chatRef.current) return
    chatRef.current = true
    setChatFrom((ev?.currentTarget as Element | null | undefined)?.getBoundingClientRect())
    history.pushState({ chat: true, talk: false }, '')
    setChatting(true)
  }
  // A swipe up that starts on the bottom bar opens the chat typing box (same rule as the face: swipeUp.ts). No preventDefault: scrolling is untouched.
  useEffect(() => {
    let press: { x: number; y: number; at: number; barTop: number } | null = null
    const typing = (t: EventTarget | null) => t instanceof Element && !!t.closest('input, textarea, [contenteditable]')
    const down = (e: PointerEvent) => {
      if (e.isPrimary === false || typing(e.target)) { press = null; return }
      const r = dockSwipeStart(e.target)?.getBoundingClientRect()
      press = r && r.height > 0 ? { x: e.clientX, y: e.clientY, at: Date.now(), barTop: r.top } : null // only a press that starts on the dock can open the chat
    }
    const up = (e: PointerEvent) => {
      const p = press
      press = null
      if (!p || e.isPrimary === false) return
      if (typingSwipe({ x0: p.x, y0: p.y, x1: e.clientX, y1: e.clientY, ms: Date.now() - p.at, w: window.innerWidth, h: window.innerHeight }, 'bar', p.barTop)) openChat()
    }
    const cancel = () => { press = null }
    window.addEventListener('pointerdown', down); window.addEventListener('pointerup', up); window.addEventListener('pointercancel', cancel)
    return () => { window.removeEventListener('pointerdown', down); window.removeEventListener('pointerup', up); window.removeEventListener('pointercancel', cancel) }
  }, [])
  const closeChat = () => { if (history.state?.chat) history.back(); else { chatRef.current = false; talkRef.current = false; setTalking(false); setChatting(false); void load(); openAfterChat() } }
  // A desk bubble's key closes the chat, then opens the page it named (Spa, Food, or the raced task's side), after the back has popped the chat entry.
  const afterChat = useRef<BubblePage | null>(null)
  const openAfterChat = () => { const to = afterChat.current; afterChat.current = null; if (to) { const [sd, tile] = to.split(':') as [Side, TileId]; sideRef.current = sd; setSide(sd); goRef.current(tile) } }
  const openPageFromChat = (to: BubblePage) => { afterChat.current = to; closeChat() }
  const openTalk = () => {
    if (talkRef.current) return
    talkRef.current = true
    history.pushState({ chat: true, talk: true }, '')
    setTalking(true)
  }
  const closeTalk = () => { if (history.state?.talk) history.back(); else { talkRef.current = false; setTalking(false) } }
  const back = () => { if (history.state?.tile) history.back(); else go(null) }

  const choose = (s: Side) => {
    closePage()
    try { localStorage.setItem('hub.side', s); localStorage.setItem('hub.sideAt', new Date().toISOString()) } catch { /* private mode: side just isn't remembered */ }
    setSide(s)
  }

  // A pop in progress keeps the finished block on the clock; a live block that already ended shows as idle.
  const focus = focusBlock(today?.running)
  const live = focus && !handled.current.has(focus.id) ? focus : null
  const running = ended?.phase === 'pop' ? ended.block : ended ? null : live
  const done = !!today && side === 'work' && workDone(today)
  const home = open === null
  // Home shows what the Focus page shows: a block that already ended isn't running, even before the next poll.
  const homeToday = useMemo(() => (today && focus && (ended || !live) ? { ...today, running: null } : today), [today, !!ended, !!live])
  const onBreak = ended?.phase === 'break' && Date.now() < ended.endAt + breakMin * 60_000
  const pickTitle = pick && today ? idleTarget(today, pick).task?.title ?? (pick.lane === 'own' ? 'Own project time' : 'Client time') : undefined
  const other: Side = side === 'work' ? 'life' : 'work'
  // Home's Start key does what the Focus page's Start does.
  const startNext = () => { if (!today) return; const { lane, task } = idleTarget(today, pick); setPick(null); return act.startBlock(lane, task?.id) }

  return (
    <>
    <div class={`screen ${home ? 'home' : 'page'} ${done && (home || open === 'focus') ? 'onebit' : ''}`} style={home ? undefined : { viewTransitionName: 'tile' }}>
      {home ? <TopRow level={today?.level} game={game} days={today?.streak.days} stress={today?.stressDay?.last} onStress={() => setStressOpen(true)} onLevel={() => (game ? setCharOpen(true) : setSheet(true))} onSettings={() => openSettings()} /> : <PageHero key={open} title={tileLabel(open, features)} arts={open === 'spa' ? ['spa', 'cinema'] : [open === 'history' ? 'focus' : open === 'hoover' || open === 'heaters' || open === 'music' ? 'today' : open === 'russian' ? 'read' : open]} side={side} />}
      {flash && open === flash.tile && <p class="notice" role="status">{flash.text}</p>}
      {failed && !message && <p class="notice err" role="status">{LOAD_NOTICE[failed]}</p>}
      {message && <p class="notice err" role="status">{message}</p>}
      {today?.streak.freshStart && <p class="notice">Fresh start — new week.</p>}
      {!today && !failed && <p class="notice">Loading…</p>}
      {homeToday && home && <Home game={game} reloadGame={loadGame} today={homeToday} side={side} onBreak={onBreak} pickTitle={pickTitle} pickLane={pick?.lane} flip={flip} onOpen={go} reload={load} onStartNext={startNext} features={features} />}
      {today && open && side === 'work' && TILE_IDS.work.includes(open) && tileShown(open, features) && <div class="page-body"><WorkPage tile={open as WorkTile} today={today} running={running} ended={ended} focusMin={focusMin} breakMin={breakMin} doneIds={doneIds} act={act} features={features} finishedHere={finishedHere} pick={pick} onPick={setPick} openFocus={() => go('focus')} /></div>}
      {today && open && side === 'life' && TILE_IDS.life.includes(open) && tileShown(open, features) && <div class="page-body"><LifePage tile={open as LifeTile} today={today} running={running} ended={ended} focusMin={focusMin} breakMin={breakMin} doneIds={doneIds} act={act} features={features} /></div>}
      {editing && <EditSheet target={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load() }} />}
      {settingsPage && <SettingsSheet page={settingsPage} onPage={openSettings} onBack={backSettings} fail={fail} onSaved={(st) => { void load(); setFocusMin(Number(st.focus_min) || 20); setBreakMin(Number(st.break_min) || 5); applyName(st.assistant_name) }} />}
      {charOpen && game && <CharacterSheet game={game} onClose={() => setCharOpen(false)} onStreak={() => setSheet(true)} onShop={() => setShopOpen(true)} onChanged={loadGame} />}
      {shopOpen && game && <TreatShop game={game} onClose={() => setShopOpen(false)} onChanged={loadGame} />}
      {sheet && today && <StreakSheet today={today} onClose={() => setSheet(false)} />}
      {stressOpen && today?.stressDay && <StressSheet stress={today.stressDay} onClose={() => setStressOpen(false)} />}
      <BottomBar page={!home}
        left={home ? { label: other === 'work' ? 'Work' : 'Life', led: other === 'work' && !!focus, onClick: () => choose(other) } : { label: 'Back', onClick: back }}
        onTalk={openChat} faceRef={barFace} lilyNew={(today?.lilyUnseen ?? 0) > 0}
        add={today ? <AddControl page={open} today={today} lane={side === 'work' ? (pick?.lane ?? nextUp(today).lane) : 'client'} reload={load} /> : null} />
    </div>
    <Juice game={game} />
    {chatting && <ChatScreen from={chatFrom} faceBack={() => barFace.current?.getBoundingClientRect() ?? null} onClose={closeChat} onTalk={openTalk} talking={talking} onOpenPage={openPageFromChat} />}
    {talking && <TalkScreen onClose={closeTalk} />}
    </>
  )
}
