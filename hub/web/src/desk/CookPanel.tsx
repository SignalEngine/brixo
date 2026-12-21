import type { ComponentChildren } from 'preact'
import { clock } from './Card'
import { hideButton, menuButton } from './MenuButton'
import { hiddenBelow, paused, ringing, running, shares, textSize, type AnyCook, type CookView, type Op, type OpArg, type WaitingView } from './cook'

// Cooking mode: the whole screen, read from 1-2 m across the kitchen (portrait, one column). A slide is one job; the timers run in the rail on top.
// Every tap goes to Hub (onOp), which saves it; voice moves it the same way. No hooks here: the redraw clock and the nudge live in DeskScreen.
// Hub's line when the dish cannot be made without it (hub/src/cooking.ts applyAdapted): "Say" from voice, "Tap" from a tap
const cannot = (line: string) => / carry on, or stop cooking\.$/.test(line)

export type CookProps = {
  cook: AnyCook; now: number; plainLeft: number; listening: boolean; busy: 'log' | null; error: string | null
  nudge?: number | null // the slide whose Start button pulses once (Next pressed with its timer not started)
  oldApp?: boolean; photoSrc?: string
  solid?: boolean // on screen from the page's first paint: no fade, so the face never shows through
  onOp: (op: Op, arg?: OpArg) => void; onNudge?: (slide: number) => void
  picked?: string | null; onPick?: (name: string) => void // the chip he tapped: the foot timer row is for that timer
  onMenu?: () => void // none: the app cannot open the menu, so no Menu button
  onHide?: () => void // then this: Hide, in its place
}

const SWIPE_MIN = 40
let swipe: { x: number; y: number } | null = null
const focusOnce = (el: HTMLElement | null) => { if (el && !el.contains(document.activeElement)) el.focus() }

export function CookPanel(p: CookProps) {
  const { cook } = p
  if (cook.stage === 'waiting') return <Waiting w={cook} out={wayOut(p)} />
  return <Cook {...p} cook={cook} />
}

// The bottom row of every cook screen: Back (a step screen, when there is somewhere to go), the slide dots, and the way out at the right end: Menu, or Hide. None: no row.
const bottomRow = (out: ComponentChildren, dots: ComponentChildren = null, back: ComponentChildren = null) => (dots || out ? <div class="desk-cook-dotrow">{back}{dots}{out}</div> : null)
const wayOut = ({ onMenu, onHide }: Pick<CookProps, 'onMenu' | 'onHide'>) => (onMenu ? menuButton(onMenu) : onHide ? hideButton(onHide) : null)

function Waiting({ w, out }: { w: WaitingView; out: ComponentChildren }) {
  return (
    <div class="desk-cook desk-cook-wait" role="status" aria-label="Getting your recipe">
      {w.people === null
        ? <><span class="desk-cook-n">How many people?</span><span class="desk-cook-hint">Say a number</span><span class="desk-cook-text desk-cook-dish">{w.dish}</span></>
        : w.asking === 'kcal'
        ? <><span class="desk-cook-n">Calories each?</span><span class="desk-cook-hint">Say a number, or skip</span><span class="desk-cook-text desk-cook-dish">{w.dish}</span></>
        : <><span class="desk-cook-text desk-cook-dish">{w.dish}</span><span class="desk-cook-hint">Getting your recipe…</span></>}
      {bottomRow(out)}
    </div>
  )
}

function Cook({ cook, now, plainLeft, listening, busy, error, nudge, oldApp, photoSrc, solid, onOp, onNudge, picked, onPick, onMenu, onHide }: CookProps & { cook: CookView }) {
  const { recipe, step } = cook
  const slide = recipe.slides[step], last = step + 1 >= recipe.slides.length
  const run = running(cook, now), ring = ringing(cook, now), held = paused(cook)
  const chips = [...run.map((t) => ({ key: t.name, name: t.name, left: t.endsAt - now, held: false })), ...held.map((t) => ({ key: t.name, name: t.name, left: t.pausedLeft!, held: true })), ...(plainLeft > 0 ? [{ key: '', name: 'Timer', left: plainLeft, held: false }] : [])]
  const total = recipe.slides.length - 1
  const next = () => {
    if (slide.timer && !cook.timers.some((t) => t.name === slide.timer!.name && !t.stoppedAt)) onNudge?.(step)
    onOp(last ? 'finish' : 'step', last ? undefined : { i: step + 1 })
  }
  const back = () => onOp('step', { i: step === 0 && cook.from !== undefined ? cook.from : step - 1 })
  const onKey = (e: KeyboardEvent) => { if (e.key === 'ArrowRight') next(); else if (e.key === 'ArrowLeft' && (step > 0 || cook.from !== undefined)) back() }
  const stage = cook.stage
  const timerRowHere = stage === 'cook' && !cook.usedAsk // where the foot timer row can show: elsewhere a chip is not a button
  const out = wayOut({ onMenu, onHide })
  const backBtn = (step > 0 || cook.from !== undefined) && !cook.missing && !cook.usedAsk
    ? <button type="button" class="desk-ttt-stop desk-cook-back" onClick={back}>Back</button> : null
  // the timer the foot row is for: the chip he tapped, else this slide's own (running or paused)
  const live = [...run, ...held], named = (name?: string | null) => live.find((t) => t.name.toLowerCase() === name?.toLowerCase())
  const chosen = timerRowHere ? named(picked) : undefined, shownTimer = chosen ?? (timerRowHere ? named(slide.timer?.name) : undefined)
  // The buttons that answer what is on screen: an open question, else "Next" on Get out.
  const m = step === 0 ? cook.missing : undefined
  const asking = !!cook.usedAsk || !!(m?.line && !m.tries) // a question is on screen: it is the one big thing
  const many = (m?.ids.length ?? 0) > 1
  const answers: [string, () => void][] = cook.usedAsk ? [['Yes, used up', () => onOp('usedYes')], ['No', () => onOp('usedNo')]]
    : m?.line && !m.tries ? (cannot(m.line) ? [['Carry on', () => onOp('step', { i: 1 })], ['Stop cooking', () => onOp('stop')]] : [[many ? 'Leave them out' : 'Leave it out', () => onOp('missingLeave')], [many ? "I've got them" : "I've got it", () => onOp('missingGot')]])
    : step === 0 && !m ? [['Next', next]]
    : []

  return (
    <div class="desk-cook" data-solid={solid ? '' : undefined} role="region" aria-label={`Recipe: ${recipe.title}`} tabIndex={-1} onKeyDown={onKey}>
      <div class="desk-cook-rail" data-many={chips.length >= 3 ? '' : undefined}>
        {chips.length
          ? chips.map((c) => {
            const inside = <>{c.held ? <span class="desk-cook-chip-held" aria-hidden="true">‖</span> : null}<span class="desk-cook-chip-name">{c.name}</span><span class="desk-cook-chip-time">{clock(c.left)}</span></>
            const look = { class: 'desk-cook-chip', 'data-amber': !c.held && c.left <= 60_000 ? '' : undefined, 'data-paused': c.held ? '' : undefined }
            return c.key && onPick && timerRowHere // the plain timer (no key) is not a cook timer
              ? <button type="button" key={c.key} {...look} aria-label={`${c.name}${c.held ? ' paused' : ''}, ${clock(c.left)} left, tap for buttons`} onClick={() => onPick(c.name)}>{inside}</button>
              : <span key={c.key} {...look}>{inside}</span>
          })
          : <span class="desk-cook-title" data-wrap={step === 0 ? '' : undefined}>{recipe.title}</span>}
        {oldApp && run.length ? <span class="desk-cook-old">Old phone app: timers won't beep. Update it</span> : null}
        {chips.length // with timers the rail is theirs: only a dot while listening
          ? (listening ? <span class="desk-cook-dot" role="status" aria-label="Listening" /> : null)
          : listening || !(cook.missing?.line || cook.usedAsk) ? <span class="desk-cook-live" data-on={listening ? '' : undefined}>{listening ? 'Listening' : '"Brixo, next"'}</span> : null} {/* a question is open: its own hint says what to say */}
      </div>
      {ring.length ? <Done cook={cook} now={now} run={run} ring={ring} onOp={onOp} /> : null}
      {stage === 'split' ? <><Split cook={cook} busy={busy} error={error} photoSrc={photoSrc} onOp={onOp} />{bottomRow(out)}</>
        : stage === 'logged' ? <><Logged cook={cook} onOp={onOp} />{bottomRow(out)}</>
        : (
          <>
            <div class="desk-cook-head">
              <span class="desk-cook-n" aria-live="polite">
                {step === 0 ? <>Get out<span> · {recipe.ingredients.length}</span></> : <>Step {step}<span> of {total}</span>{cook.done.includes(step) ? ' · done' : ''}</>}
              </span>
              {slide.updated || (step === 0 && recipe.ingredients.some((g) => g.updated)) ? <span class="desk-cook-tag">Updated</span> : null}
              {cook.researched === 'pending' ? <span class="desk-cook-research">Finding tips…</span> : null}
            </div>
            {step === 0 && !asking && recipe.totals.kcal > 0 ? <span class="desk-cook-kcal">≈ {Math.round(recipe.totals.kcal / recipe.people)} kcal each{recipe.people > 1 ? ` · serves ${recipe.people}` : ''}{cook.clamped ? ` · as ${cook.clamped === 'high' ? 'high' : 'low'} as it goes` : ''}</span> : null}
            <div class="desk-cook-body" key={step} data-dir={step < cook.reached ? 'b' : 'f'}
              onPointerDown={(e: PointerEvent) => { swipe = { x: e.clientX, y: e.clientY } }}
              onPointerUp={(e: PointerEvent) => {
                const s = swipe; swipe = null; if (!s) return
                const dx = e.clientX - s.x, dy = e.clientY - s.y
                if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < 2 * Math.abs(dy)) return
                if (dx <= -SWIPE_MIN) next(); else if (step > 0 || cook.from !== undefined) back()
              }}>
              {cook.usedAsk ? <UsedAsk cook={cook} /> : step === 0 ? <GetOut cook={cook} onOp={onOp} /> : <Slide cook={cook} onOp={onOp} />}
              {step === 1 && cook.note && !cook.usedAsk ? <span class="desk-cook-hint desk-cook-note" role="status">{cook.note}</span> : null}
            </div>
            <div class="desk-cook-foot">
              {shownTimer || slide.timer || last || answers.length ? (
                <div class="desk-cook-row">
                  {shownTimer ? <TimerPair name={shownTimer.name} held={shownTimer.pausedLeft !== undefined} onOp={onOp} />
                    : slide.timer && !cook.usedAsk ? <TimerBtn cook={cook} nudge={nudge === step} onOp={onOp} /> : null}
                  {last && !cook.usedAsk ? <button type="button" class="desk-cook-btn" onClick={next}>Finish</button> : null}
                  {answers.map(([label, tap]) => <button key={label} type="button" class="desk-cook-btn" onClick={tap}>{label}</button>)}
                </div>
              ) : null}
              {slide.timer && !run.some((t) => t.name === slide.timer!.name) && !ring.some((t) => t.name === slide.timer!.name) && !cook.timers.some((t) => t.name === slide.timer!.name) ? <span class="desk-cook-hint">Say "start the timer"</span> : null}
              {bottomRow(out, <div class="desk-cook-dots" aria-hidden="true">{recipe.slides.map((_, i) => <i data-on={i === step ? '' : undefined} data-seen={i <= cook.reached ? '' : undefined} />)}</div>, backBtn)}
              {error ? <span class="desk-cook-err" role="alert">{error}</span> : null}
              {cook.v1 ? <button type="button" class="desk-cook-btn desk-cook-stop" onClick={() => onOp('stop')}>Done cooking</button> : null}
            </div>
          </>
        )}
    </div>
  )
}

// A timer that is not running and not paused: start it (again). Running or paused is TimerPair's.
function TimerBtn({ cook, nudge, onOp }: { cook: CookView; nudge: boolean; onOp: CookProps['onOp'] }) {
  const t = cook.recipe.slides[cook.step].timer!
  const had = cook.timers.some((x) => x.name.toLowerCase() === t.name.toLowerCase())
  return <button type="button" class="desk-cook-btn desk-cook-go" data-nudge={nudge ? '' : undefined} onClick={() => onOp('timer', { i: cook.step })}>{had ? 'Restart' : 'Start'} {clock(t.seconds * 1000)}</button>
}

// Pause or Resume on the left, Stop at the far end. The labels name the timer: there can be several.
function TimerPair({ name, held, onOp }: { name: string; held: boolean; onOp: CookProps['onOp'] }) {
  const word = name.toLowerCase()
  return (
    <div class="desk-cook-timer-row">
      <button type="button" class="desk-cook-btn desk-cook-go" onClick={() => onOp(held ? 'timerResume' : 'timerPause', { name })}>{held ? 'Resume' : 'Pause'} {word}</button>
      <button type="button" class="desk-cook-btn" onClick={() => onOp('timerStop', { name })}>Stop {word}</button>
    </div>
  )
}

// The list ends at the bottom of the last row that fully fits. Rows are measured one by one: a long name wraps to a taller row.
export function snapRows(list: HTMLElement) {
  if (!list.style) return
  const top = list.scrollTop // measuring unsnaps the list, which can move the scroll
  list.style.maxHeight = ''
  if (list.scrollHeight - list.clientHeight > 1) {
    const cue = list.nextElementSibling as HTMLElement | null
    if (cue) cue.hidden = false // the cue takes its own line: the room left is measured with it showing
    const room = list.offsetHeight + .5
    const from = list.getBoundingClientRect().top + top - list.scrollTop // where the list's top sits once his scroll place is back
    const ends = Array.from(list.children, (row) => row.getBoundingClientRect())
      .flatMap((row) => (row.height && row.bottom > from && row.bottom - from <= room ? [row.bottom - from] : []))
    if (ends.length) list.style.maxHeight = `${Math.max(...ends)}px`
  }
  list.scrollTop = top
}

// A tap on "+N more" shows the next screenful. The list's own onScroll then updates the count.
function scrollMore(e: Event) {
  const list = (e.currentTarget as HTMLElement).previousElementSibling as HTMLElement
  list.scrollBy({ top: list.clientHeight, behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
}

// "+N more ↓" under a list that overflows. Written straight to the DOM on each draw and scroll: CookPanel has no hooks.
export function moreCue(list: HTMLElement | null) {
  const cue = list?.nextElementSibling as HTMLElement | null | undefined
  if (!list || !cue) return
  const more = () => list.scrollHeight - list.scrollTop - list.clientHeight > 1
  cue.hidden = true
  if (!more()) return
  cue.hidden = false // the cue takes its own line, so the rows are counted with it showing
  const fold = list.getBoundingClientRect().bottom
  const n = hiddenBelow(Array.from(list.children, (row) => row.getBoundingClientRect().bottom), fold)
  cue.textContent = `+${n} more ↓`
  cue.hidden = !n || !more()
}

/** On each draw (not on scroll: unsnapping to measure would move his place): snap to whole rows, then count what is out of sight. */
export function fitList(list: HTMLElement | null) {
  if (list) snapRows(list)
  moreCue(list)
  if (list && globalThis.document?.fonts?.status === 'loading') void document.fonts.ready.then(() => fitList(list)) // the web font changes the heights
}

function GetOut({ cook, onOp }: { cook: CookView; onOp: CookProps['onOp'] }) {
  const { ingredients } = cook.recipe
  const all = ingredients.length > 0 && ingredients.every((_, i) => cook.got.includes(i))
  const m = cook.missing
  // while the missing-items question exists (checking, asking, changing): only the rows it names, still unticked; none left: all of them
  const asked = ingredients.map((g, i) => ({ g, i })).filter(({ g, i }) => !cook.got.includes(i) && !!g.id && !!m?.ids.includes(g.id))
  const open = asked.length > 0
  const got = ingredients.filter((_, i) => cook.got.includes(i)).length
  const shown = open ? asked : ingredients.map((g, i) => ({ g, i }))
  // Open or closed lives on the list element (CookPanel has no hooks); a redraw leaves it as it is, a new slide makes a new list.
  const toggleGot = (e: Event) => {
    const el = e.currentTarget as HTMLElement, list = el.closest('ul')!
    el.setAttribute('aria-expanded', String(list.toggleAttribute('data-open')))
    fitList(list)
  }
  return (
    <>
      {m && m.line && !m.tries ? <span class="desk-cook-n desk-cook-ask" aria-live="polite">{m.line}</span> : null}
      <ul class="desk-cook-list" aria-label="Ingredients" ref={(el: HTMLElement | null) => fitList(el)} onScroll={(e: Event) => moreCue(e.currentTarget as HTMLElement)}>
        {got && !open ? <li key="got"><button type="button" class="desk-cook-sum" aria-expanded="false" onClick={toggleGot}>✓ {got} got</button></li> : null}
        {shown.map(({ g, i }) => (
          <li key={i} data-got={!open && cook.got.includes(i) ? '' : undefined}><button type="button" class="desk-cook-item" aria-pressed={cook.got.includes(i)} onClick={() => onOp('got', { i })}>
            <span class="desk-cook-box" aria-hidden="true" /><span class="desk-cook-qty">{g.qty}</span> {g.item}
            {g.added ? <span class="desk-cook-new">New</span> : null}{g.updated ? <span class="desk-cook-new">Updated</span> : null}
          </button></li>
        ))}
      </ul>
      <button type="button" class="desk-cook-more" hidden onClick={scrollMore} />
      {m ? <span class="desk-cook-hint">{m.tries ? 'Changing the recipe, up to 10 seconds…' : !m.line ? 'Checking swaps…' : cannot(m.line) ? 'Or say "Brixo, carry on" or "stop cooking"' : 'Or say "Brixo, leave it out", "I\'ve got it", or a swap'}</span>
        : all ? <span class="desk-cook-allout">All out. Say next.</span> : <><span class="desk-cook-hint desk-cook-hint-tall">Tick what you've got. I'll ask about the rest. Say next when done.</span><span class="desk-cook-hint desk-cook-hint-wide">Tick what you have, then say next.</span></>}
    </>
  )
}

// The end of cooking: which of the things he used are on his kitchen list. Hub takes the answer by voice.
function UsedAsk({ cook }: { cook: CookView }) {
  const u = cook.usedAsk!
  const items = u.ids.flatMap((id) => cook.recipe.ingredients.find((g) => g.id === id)?.item ?? [])
  return (
    <>
      <span class="desk-cook-n desk-cook-ask" aria-live="polite">{u.line}</span>
      <ul class="desk-cook-list" aria-label="Used up" ref={(el: HTMLElement | null) => fitList(el)} onScroll={(e: Event) => moreCue(e.currentTarget as HTMLElement)}>{items.map((it) => <li><span class="desk-cook-item">{it}</span></li>)}</ul>
      <button type="button" class="desk-cook-more" hidden onClick={scrollMore} />
      <span class="desk-cook-hint">Or say "Brixo, yes", no, or "just the chicken"</span>
    </>
  )
}

function Slide({ cook, onOp }: { cook: CookView; onOp: CookProps['onOp'] }) {
  const s = cook.recipe.slides[cook.step], ticks = cook.ticks[String(cook.step)] ?? []
  const first = s.items ? s.items.findIndex((_, j) => !ticks.includes(j)) : -1
  return (
    <>
      <span class="desk-cook-text" data-long={textSize(s.text) === 'long' ? '' : undefined}>{s.text}</span>
      {s.items ? (
        <ul class="desk-cook-items">
          {s.items.map((it, j) => (
            <li><button type="button" class="desk-cook-item" aria-pressed={ticks.includes(j)} data-next={j === first ? '' : undefined} onClick={() => onOp('tick', { i: cook.step, j })}>
              <span class="desk-cook-box" aria-hidden="true" />{it.item}{it.how ? <span class="desk-cook-how"> {it.how}</span> : null}
            </button></li>
          ))}
        </ul>
      ) : null}
      {s.tip ? <span class="desk-cook-tip">Tip: {s.tip}</span> : null}
    </>
  )
}

// A timer that ended takes the whole screen. Stop (tap or "stop") clears it; the slide he was on is still under it.
function Done({ cook, now, run, ring, onOp }: { cook: CookView; now: number; run: ReturnType<typeof running>; ring: ReturnType<typeof ringing>; onOp: CookProps['onOp'] }) {
  const t = ring[0], slide = cook.recipe.slides[t.slide ?? -1]?.timer, here = cook.recipe.slides[cook.step]
  const after = slide && slide.name.toLowerCase() === t.name.toLowerCase() ? slide.after : undefined
  void now
  return (
    <div class="desk-cook-done" role="alertdialog" aria-label={`${t.name} timer done`}>
      <span class="desk-cook-done-label">TIMER DONE</span>
      <span class="desk-cook-done-name" style={{ '--len': Math.max(4, t.name.length) } as any}>{t.name.toUpperCase()}</span>
      {after ? <span class="desk-cook-done-after">{after}</span> : null}
      <span class="desk-cook-done-step">You're on step {cook.step}: {here.text}</span>
      {ring.length > 1 ? <span class="desk-cook-done-also">Also done: {ring.slice(1).map((x) => x.name.toUpperCase()).join(', ')}</span> : null}
      {run.length ? <span class="desk-cook-done-others">{run.map((x) => x.name).join(' · ')}</span> : null}
      <button type="button" class="desk-cook-stopbtn" ref={focusOnce} onClick={() => onOp('timerStop', { name: t.name })}>Stop</button>
    </div>
  )
}

function Split({ cook, busy, error, photoSrc, onOp }: { cook: CookView; busy: 'log' | null; error: string | null; photoSrc?: string; onOp: CookProps['onOp'] }) {
  const { you, her, options } = shares(cook), p = cook.recipe.people
  return (
    <div class="desk-cook-split">
      {cook.recipe.photo && photoSrc ? <img class="desk-cook-photo" src={photoSrc} alt="" /> : null}
      <span class="desk-cook-n">{p === 1 ? 'Log this meal?' : 'Who ate what?'}</span>
      {options.length ? (
        <div class="desk-cook-seg" role="group" aria-label="Split">
          {options.map((o) => <button type="button" class="desk-cook-btn" aria-pressed={Math.abs(o.v - cook.split) < 1e-6} onClick={() => onOp('split', { v: o.v })}>{o.label}</button>)}
        </div>
      ) : null}
      <div class="desk-cook-cols">
        <div class="desk-cook-col"><span class="desk-cook-who">You</span><span class="desk-cook-big">{you.kcal} kcal</span><span class="desk-cook-prot">{you.proteinG} g protein</span></div>
        {her ? <div class="desk-cook-col"><span class="desk-cook-who">{p === 2 ? 'Her' : 'Each of the others'}</span><span class="desk-cook-big">{her.kcal} kcal</span><span class="desk-cook-prot">{her.proteinG} g protein</span></div> : null}
      </div>
      {p > 1 ? <span class="desk-cook-hint">or say "I had more"</span> : null}
      <button type="button" class="desk-cook-btn desk-cook-primary" disabled={busy === 'log'} onClick={() => onOp('log')}>{busy === 'log' ? 'Logging…' : p === 1 ? 'Log it' : p === 2 ? 'Log mine, send hers' : 'Log mine, send theirs'}</button>
      <button type="button" class="desk-cook-btn desk-cook-stop" onClick={() => onOp('skip')}>Don't log</button>
      {error ? <span class="desk-cook-err" role="alert">{error}</span> : null}
    </div>
  )
}

function Logged({ cook, onOp }: { cook: CookView; onOp: CookProps['onOp'] }) {
  const l = cook.logged ?? shares(cook).you, her = cook.recipe.people > 1 ? shares(cook).her : null
  return (
    <div class="desk-cook-end" role="status">
      <span class="desk-cook-logged">Logged</span>
      <span class="desk-cook-big desk-cook-wrap">{l.kcal} kcal · {l.proteinG} g protein</span>
      {her ? <span class="desk-cook-hint">{cook.recipe.people === 2 ? 'Hers' : 'Each of the others'}: {her.kcal} kcal · {her.proteinG} g protein. It's in the Hub app chat, with a Copy button.</span> : null}
      <button type="button" class="desk-cook-btn" ref={focusOnce} onClick={() => onOp('stop')}>Close</button>
    </div>
  )
}
