import { menuButton } from './MenuButton'
import { useEffect, useRef, useState } from 'preact/hooks'
import {
  DOTS, dotsBegin, dotsBox, dotsDown, dotsInk, dotsLabel, dotsMove, dotsPointer, dotsText, dotsTick, dotsUp, newDots, newInput,
  type DotsPointer, type DotsResult, type DotsRow, type DotsRun, type DotsStep, type DotsView, type Pt,
} from './dots'

type Stop = { stopPropagation(): void }
type Ref<T> = { current: T | null }

// Join the Dots, every picture: the whole screen. Ready, count and the result are words; practice, armed and playing are the board (an SVG,
// 1 unit = 1 px, drawn on by pen or finger). Menu is the corner button. The board holds the pointer handlers; the panel below owns the game.
export function DotsBoard({ view, run, rootRef, boardRef, svgRef, tailRef, onMenu, onStart, onAgain, onRootDown, onDown, onMove, onUp }: {
  view: DotsView; run: DotsRun; rootRef?: Ref<HTMLDivElement>; boardRef?: Ref<HTMLDivElement>; svgRef?: Ref<SVGSVGElement>; tailRef?: Ref<SVGPolylineElement>
  onMenu: () => void; onStart: () => void; onAgain?: () => void; onRootDown?: (e: PointerEvent) => void
  onDown?: (e: PointerEvent) => void; onMove?: (e: PointerEvent) => void; onUp?: (e: PointerEvent) => void
}) {
  const t = dotsText(view, run)
  const play = view.state === 'play'
  const board = play && (run.phase === 'practice' || run.phase === 'armed' || run.phase === 'playing')
  const lay = run.lay
  return (
    <div ref={rootRef} class="desk-game desk-dots" data-state={view.state} data-phase={play ? run.phase : view.state} data-joined={run.joined} data-errors={view.state === 'over' ? view.errors : run.errors}
      data-ms={view.state === 'over' ? view.ms : run.result?.ms} data-wrong={run.wrongI >= 0 ? '' : undefined} onPointerDown={onRootDown}>
      <span class="sr" aria-live="polite">{t.say}</span>
      {play ? (
        <div ref={boardRef} class="desk-dots-board" onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onUp}>
          {board && lay ? (
            <svg ref={svgRef} class="desk-dots-svg" viewBox={'0 0 ' + lay.g.w + ' ' + lay.g.h} aria-hidden="true">
              <path class="desk-dots-ink" d={dotsInk(run.ink)} />
              <polyline ref={tailRef} class="desk-dots-tail" points={run.tail.map((v) => v.toFixed(1)).join(' ')} />
              {lay.pts.map((p, i) => (run.phase === 'armed' && i > 0 ? null : (
                <g class="desk-dots-dot" data-i={i} data-on={i < run.joined ? '' : undefined} data-anchor={!run.live && run.joined > 0 && i === run.joined - 1 ? '' : undefined} data-wrong={i === run.wrongI ? '' : undefined}>
                  <circle cx={p.x.toFixed(1)} cy={p.y.toFixed(1)} r={lay.g.r} />
                  <text x={p.x.toFixed(1)} y={p.y.toFixed(1)} font-size={Math.round(lay.g.r * 0.95)}>{dotsLabel(i)}</text>
                </g>
              )))}
            </svg>
          ) : null}
        </div>
      ) : null}
      {board ? <span class="desk-dots-status" aria-hidden="true">{t.status}</span> : null}
      {board ? <span class="desk-dots-hint" aria-hidden="true">{t.hint}</span> : null}
      {t.big ? <span class="desk-game-big">{t.big}</span> : null}
      {t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
      {play && run.phase === 'ready' ? <button type="button" class="desk-dots-go" aria-label="Start" onClick={(e: Stop) => { e.stopPropagation(); onStart() }}>1</button> : null}
      {t.small ? <span class="desk-game-sub">{t.small}</span> : null}
      {view.state === 'over' ? <button type="button" class="desk-dots-again" aria-label="Again" onClick={(e: Stop) => { e.stopPropagation(); onAgain?.() }}>Again</button> : null}
      {menuButton(onMenu)}
      {view.state === 'cancelled' ? null : <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>}
    </div>
  )
}

// The game: the trail runs here (dots.ts). onTap: any touch (the phone's 30 s starts again). onRound: a join, an error or a start row. onOver: the finished trail.
export function DotsPanel({ view, seed, onStop, onMenu, onTap, onAgain, onRound, onOver }: { view: DotsView; seed: number; onStop: () => void; onMenu: () => void; onTap: () => void; onAgain: () => void; onRound: (row: DotsRow) => void; onOver: (res: DotsResult) => void }) {
  const run = useRef<DotsRun>(view.pv ?? newDots({ auto: view.by === 'again', seed: seed || ((Date.now() ^ Math.imul(view.g + 1, 0x9e3779b1)) >>> 0) || 1 }))
  const inp = useRef(newInput())
  const board = useRef<HTMLDivElement | null>(null), svg = useRef<SVGSVGElement | null>(null), tail = useRef<SVGPolylineElement | null>(null)
  const touched = useRef(0)   // when the phone was last told of a touch
  const [, bump] = useState(0)
  const redraw = () => bump((n) => n + 1)
  const cb = useRef({ onStop, onTap, onRound, onOver })
  cb.current = { onStop, onTap, onRound, onOver }
  const live = view.state === 'play' && !view.sticky
  const size = (): [number, number] => { const el = board.current, w = el?.clientWidth ?? 0, h = el?.clientHeight ?? 0; if (w > 0 && h > 0) return [w, h]; const b = dotsBox(window.innerWidth || 412, window.innerHeight || 915); return [b.w, b.h] }
  // A new trail: laid out for the board as it is now. Any pointer still down is forgotten: the pen must come down again.
  const begin = (practice: boolean) => { const [w, h] = size(), row = dotsBegin(run.current, w, h, practice); inp.current = newInput(); cb.current.onRound(row); if (row.k === 'start' && row.fail) cb.current.onStop(); redraw() }
  const touch = (now: number) => { touched.current = now; cb.current.onTap() }
  const apply = (s: DotsStep) => { for (const row of s.rows) cb.current.onRound(row); if (s.over) cb.current.onOver(s.over); if (s.draw) redraw(); else tail.current?.setAttribute('points', run.current.tail.map((v) => v.toFixed(1)).join(' ')) }
  useEffect(() => {
    if (!live) return
    if (run.current.auto && run.current.phase === 'ready') begin(false)
    const id = setInterval(() => {
      const now = performance.now(), s = dotsTick(run.current, now)
      if (s.begin) begin(false)
      if (s.over) cb.current.onOver(s.over)
      if (s.draw) redraw()
      if (inp.current.active !== null && now - touched.current >= DOTS.TOUCH_MS) touch(now)   // a pen held still is still a touch
    }, 250)
    return () => clearInterval(id)
  }, [live])
  const pt = (e: { clientX: number; clientY: number }): Pt => { const m = svg.current?.getScreenCTM?.(); if (m && m.a && m.d) return { x: (e.clientX - m.e) / m.a, y: (e.clientY - m.f) / m.d }; const b = board.current?.getBoundingClientRect(); return { x: e.clientX - (b?.left ?? 0), y: e.clientY - (b?.top ?? 0) } }
  const info = (e: PointerEvent): DotsPointer => ({ id: e.pointerId, type: e.pointerType, button: e.button, buttons: e.buttons, t: e.timeStamp || performance.now() })
  const onDown = (e: PointerEvent) => {
    if (!live) return
    const i = info(e), k = dotsPointer(inp.current, 'down', i)
    if (!k) return
    if (k === 'swap' && dotsUp(run.current)) redraw()
    try { board.current?.setPointerCapture(e.pointerId) } catch { /* a made-up pointer (the draw check) has nothing to capture */ }
    const p = pt(e)
    apply(dotsDown(run.current, p.x, p.y, i.t)); touch(i.t)
  }
  const onMove = (e: PointerEvent) => {
    if (!live) return
    const i = info(e)
    if (dotsPointer(inp.current, 'move', i) !== 'move') return
    const list = e.getCoalescedEvents?.() ?? []
    for (const s of list.length ? list : [e]) { const p = pt(s); apply(dotsMove(run.current, p.x, p.y, s.timeStamp || i.t)) }
    if (i.t - touched.current >= DOTS.TOUCH_MS) touch(i.t)
  }
  const onUp = (e: PointerEvent) => { if (live && dotsPointer(inp.current, e.type === 'pointercancel' ? 'cancel' : 'up', info(e)) === 'up' && dotsUp(run.current)) redraw() }
  const r = run.current
  return <DotsBoard view={view} run={r} boardRef={board} svgRef={svg} tailRef={tail} onMenu={onMenu} onAgain={onAgain}
    onStart={() => { if (live && r.phase === 'ready') { begin(true); touch(performance.now()) } }}
    onRootDown={() => { if (live && r.phase === 'count') { begin(false); touch(performance.now()) } }}
    onDown={onDown} onMove={onMove} onUp={onUp} />
}
