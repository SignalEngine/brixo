import { useEffect, useRef, useState } from 'preact/hooks'
import { menuButton } from './MenuButton'
import { CD, CD_SIGN, cdBegin, cdClock, cdDoneKey, cdFinishAsk, cdKeepGoing, cdGame, cdLine, cdTapOp, cdTapTile, cdText, cdTick, cdUndo, newCd, OPS, type CdAct, type CdGame, type CdResult, type CdRow, type CdRun, type CdView, type Op } from './countdown'

type Stop = { stopPropagation(): void }
const LABEL: Record<Op, string> = { add: 'Plus', sub: 'Minus', mul: 'Times', div: 'Divide' }

// Countdown, every picture: the whole screen. Ready is words and Start; playing is the clock, the target, six number tiles, four signs, Undo and
// Done; at 45 s "Keep going?"; in overtime the clock goes and the time used counts up; done holds the board still for a moment; the result puts his steps beside Jarvis's shortest. Pure: the panel below owns the game.
export function CountdownBoard({ view, run, onMenu, onStart, onAgain, onTile, onOp, onUndo, onDone, onKeepGoing, onFinish, onRootDown }: {
  view: CdView; run: CdRun; onMenu: () => void; onStart: () => void; onAgain?: () => void; onTile?: (i: number) => void; onOp?: (op: Op) => void; onUndo?: () => void; onDone?: () => void; onKeepGoing?: () => void; onFinish?: () => void
  onRootDown?: (e: PointerEvent) => void
}) {
  const t = cdText(view, run)
  const play = view.state === 'play'
  const board = play && run.phase !== 'ready'
  const timed = run.phase === 'playing' || (run.phase === 'done' && !run.result?.late)
  const g = run.game
  const last = run.steps.length ? run.steps[run.steps.length - 1].i : -1
  const len = (v: number) => { const d = String(v).length; return d <= 3 ? undefined : String(Math.min(d, 7)) }
  const hit = (fn: () => void) => (e: Stop) => { e.stopPropagation(); fn() }
  const line = (l: string) => <span class="desk-cd-step" data-long={l.length > 20 ? '' : undefined}>{l}</span>
  return (
    <div class="desk-game desk-cd" data-state={view.state} data-phase={play ? run.phase : view.state} data-score={view.state === 'over' ? view.score : undefined} data-steps={run.steps.length}
      data-bad={board && run.bad ? '' : undefined} data-exact={(play && run.phase === 'done' && !!run.result && run.result.n > 0 && run.result.off === 0) || (view.state === 'over' && view.score === 10) ? '' : undefined} onPointerDown={onRootDown}>
      <span class="sr" aria-live="polite">{t.say}</span>
      {board && g && timed ? <span class="desk-cd-clock" data-low={run.left <= 10 ? '' : undefined} aria-hidden="true">{run.left} s</span> : null}
      {board && g && run.phase === 'over' ? <span class="desk-cd-used" aria-hidden="true">{cdClock(run.used * 1000)}</span> : null}
      {board && g ? <span class="desk-cd-target" aria-label={'Target ' + g.board.target}>{g.board.target}</span> : null}
      {board ? <span class="desk-cd-status" aria-hidden="true">{t.status}</span> : null}
      {board ? <span class="desk-cd-hint" aria-hidden="true">{t.hint}</span> : null}
      {board ? (
        <div class="desk-cd-tiles">
          {run.slots.map((v, i) => (v == null
            ? <button type="button" class="desk-cd-tile" key={'e' + i} data-i={i} data-empty="" disabled aria-hidden="true" />
            : <button type="button" class="desk-cd-tile" key={i + '-' + v} data-i={i} data-len={len(v)} data-on={i === run.pick ? '' : undefined} data-new={i === last ? '' : undefined} aria-pressed={i === run.pick} onClick={hit(() => onTile?.(i))}>{v}</button>))}
        </div>
      ) : null}
      {board ? (
        <div class="desk-cd-keys">
          {OPS.map((op) => <button type="button" class="desk-cd-op" data-op={op} data-on={run.op === op ? '' : undefined} aria-label={LABEL[op]} aria-pressed={run.op === op} onClick={hit(() => onOp?.(op))}>{CD_SIGN[op]}</button>)}
          <button type="button" class="desk-cd-undo" disabled={run.steps.length === 0} aria-label="Undo the last step" onClick={hit(() => onUndo?.())}>Undo</button>
          {run.best ? <button type="button" class="desk-cd-done" aria-label="Done: score my closest number" onClick={hit(() => onDone?.())}>Done</button> : null}
        </div>
      ) : null}
      {play && run.phase === 'ask' ? (
        <div class="desk-cd-ask" role="dialog" aria-label="Keep going?">
          <span class="desk-cd-askline">Keep going?</span>
          <button type="button" class="desk-cd-go desk-cd-keep" onClick={hit(() => onKeepGoing?.())}>Keep going</button>
          <button type="button" class="desk-cd-again desk-cd-finish" onClick={hit(() => onFinish?.())}>Finish</button>
        </div>
      ) : null}
      {t.big ? <span class="desk-game-big">{t.big}</span> : null}
      {t.mode ? <span class="desk-game-line desk-cd-mode">{t.mode}</span> : null}
      {t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
      {play && run.phase === 'ready' ? <button type="button" class="desk-cd-go" onClick={hit(onStart)}>Start</button> : null}
      {view.state === 'over' && g ? (
        <div class="desk-cd-ways">
          {run.best || view.steps === 0 ? <div class="desk-cd-way" data-who="you"><span class="desk-cd-who">You</span>{run.best ? run.best.steps.map((s) => line(cdLine(s))) : line('No steps')}</div> : null}
          <div class="desk-cd-way" data-who="jarvis"><span class="desk-cd-who">Brixo</span>{g.sol.steps.map((s) => line(cdLine(s)))}</div>
        </div>
      ) : null}
      {t.small ? <span class="desk-game-sub">{t.small}</span> : null}
      {t.best ? <span class="desk-game-sub">{t.best}</span> : null}
      {view.state === 'over' ? <button type="button" class="desk-cd-again" onClick={hit(() => onAgain?.())}>{t.again}</button> : null}
      {t.thumbs ? <span class="desk-cd-thumbs">{t.thumbs}</span> : null}
      {menuButton(onMenu)}
      {view.state === 'cancelled' ? null : <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>}
    </div>
  )
}

// The game: the board runs here (countdown.ts). onTap: a touch, or the clock still running (the phone's idle clock starts again).
// onRound: a start, step, refused step or undo row. onOver: the finished board.
export function CountdownPanel({ view, onStop, onMenu, onTap, onAgain, onRound, onOver }: { view: CdView; onStop: () => void; onMenu: () => void; onTap: () => void; onAgain: () => void; onRound: (row: CdRow) => void; onOver: (res: CdResult) => void }) {
  const made = useRef<{ game: CdGame | null; ms: number } | null>(null)
  if (!made.current) { const t = performance.now(), game = cdGame(view); made.current = { game, ms: Math.round(performance.now() - t) } } // the board and Jarvis's way, once (a few ms)
  const run = useRef<CdRun>(view.pv ?? newCd({ game: made.current.game }))
  const touched = useRef(0)
  const [, bump] = useState(0)
  const redraw = () => bump((n) => n + 1)
  const cb = useRef({ onStop, onTap, onRound, onOver })
  cb.current = { onStop, onTap, onRound, onOver }
  const live = view.state === 'play' && !view.sticky
  const touch = (now: number) => { touched.current = now; cb.current.onTap() }
  const apply = (a: CdAct) => { for (const row of a.rows) cb.current.onRound(row); if (a.draw) redraw() }
  const begin = () => { const now = performance.now(); apply(cdBegin(run.current, now, made.current!.ms)); touch(now) }
  useEffect(() => {
    if (!live) return
    if (!run.current.game) { cb.current.onRound({ k: 'start', fail: true }); cb.current.onStop(); return }
    const id = setInterval(() => {
      const now = performance.now(), r = run.current, s = cdTick(r, now)
      if (s.over) cb.current.onOver(s.over)
      if (s.draw) redraw()
      if (r.phase !== 'ready' && r.phase !== 'done' && now - touched.current >= CD.TOUCH_MS) touch(now) // the clock, the question or overtime: the game is alive while he thinks
    }, CD.TICK_MS)
    return () => clearInterval(id)
  }, [live])
  const r = run.current
  const on = (fn: (now: number) => CdAct) => { if (!live) return; const now = performance.now(); apply(fn(now)); touch(now) }
  return <CountdownBoard view={view} run={r} onMenu={onMenu} onAgain={onAgain}
    onKeepGoing={() => on((now) => cdKeepGoing(r, now))} onFinish={() => on((now) => cdFinishAsk(r, now))}
    onStart={() => { if (live && r.phase === 'ready') begin() }}
    onTile={(i) => on((now) => cdTapTile(r, i, now))} onOp={(op) => on((now) => cdTapOp(r, op, now))} onUndo={() => on((now) => cdUndo(r, now))} onDone={() => on((now) => cdDoneKey(r, now))}
    onRootDown={() => { if (view.state === 'over' && !view.sticky) cb.current.onTap() }} />
}
