import { menuButton } from './MenuButton'
import { useEffect, useRef, useState } from 'preact/hooks'
import { edgeCanStart, edgeFrame, edgeShape, edgeSpot, edgeStart, edgeText, EDGE_SPOTS, EDGE_SPOT_NAMES, runOf, type EdgeResult, type EdgeRow, type EdgeRun, type EdgeShape, type EdgeView } from './edge'
import { edgeLoop } from './edgeLoop'

type Stop = { stopPropagation(): void }
const Glyph = ({ id, cls }: { id: string; cls: string }) => <svg class={cls} aria-hidden="true"><use href={'#desk-s-' + id} /></svg>
const at = (i: number) => 'left:' + EDGE_SPOTS[i][0] + '%;top:' + EDGE_SPOTS[i][1] + '%'
const SHAPES: EdgeShape[] = ['car', 'truck']

// Edge Spot, every picture: the whole screen. One thing to look at. The flash and the mask are switched by data-phase alone (EdgePanel writes it
// in the frame they start); the layers are drawn from the fixation on and stay hidden until their phase. A tap on the panel does nothing (taps
// are answers); Menu is the corner button. At level 2 and 3 fake stars (the star turned 45 degrees) flash at other spots.
export function EdgeBoard({ view, run, rootRef, onMenu, onStart, onShape, onSpot }: {
  view: EdgeView; run: EdgeRun; rootRef?: { current: HTMLDivElement | null }
  onMenu: () => void; onStart: () => void; onShape: (s: EdgeShape) => void; onSpot: (i: number) => void
}) {
  const t = edgeText(view, run)
  const phase = view.state === 'play' ? run.phase : view.state
  const layers = view.state === 'play' && (run.phase === 'fix' || run.phase === 'flash' || run.phase === 'mask' || run.phase === 'wrong')
  return (
    <div ref={rootRef} class="desk-game desk-edge" data-state={view.state} data-phase={phase}>
      <span class="sr" aria-live="polite">{t.say}</span>
      {layers ? <span class="desk-edge-dot" aria-hidden="true" /> : null}
      {layers ? <Glyph id={run.shape} cls="desk-edge-glyph" /> : null}
      {layers ? <svg class="desk-edge-star" style={at(run.spot)} aria-hidden="true"><use href="#desk-s-star" /></svg> : null}
      {layers ? run.decoys.map((i) => <svg class="desk-edge-decoy" style={at(i)} aria-hidden="true"><use href="#desk-s-star" /></svg>) : null}
      {layers ? <Glyph id="mask" cls="desk-edge-mask desk-edge-mask-mid" /> : null}
      {layers ? EDGE_SPOTS.map((_, i) => <svg class="desk-edge-mask" style={at(i)} aria-hidden="true"><use href="#desk-s-mask" /></svg>) : null}
      {t.big ? <span class="desk-game-big">{t.big}</span> : null}
      {phase === 'shape' ? <span class="desk-game-line">Car or truck?</span> : null}
      {phase === 'shape' ? (
        <span class="desk-edge-picks">
          {SHAPES.map((s) => (
            <button type="button" class="desk-edge-pick" aria-label={s === 'car' ? 'Car' : 'Truck'} onClick={(e: Stop) => { e.stopPropagation(); onShape(s) }}>
              <Glyph id={s} cls="" /><span>{s === 'car' ? 'Car' : 'Truck'}</span>
            </button>
          ))}
        </span>
      ) : null}
      {phase === 'spot' ? <span class="desk-game-line desk-edge-ask">Where was the star?</span> : null}
      {phase === 'spot' ? EDGE_SPOTS.map((_, i) => <button type="button" class="desk-edge-spot" aria-label={EDGE_SPOT_NAMES[i]} style={at(i)} onClick={(e: Stop) => { e.stopPropagation(); onSpot(i) }} />) : null}
      {phase === 'shape' || phase === 'spot' ? null : t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
      {phase === 'ready' && !run.auto ? <button type="button" class="desk-edge-go" disabled={!edgeCanStart(run)} onClick={(e: Stop) => { e.stopPropagation(); onStart() }}>Tap to start</button> : null}
      {t.small ? <span class="desk-game-sub">{t.small}</span> : null}
      {menuButton(onMenu)}
      {view.state === 'cancelled' ? null : <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>}
    </div>
  )
}

// The game: the rounds run here, a frame at a time (edgeLoop) while the phone says play. onTap: any touch (the phone's 30 s starts again).
// onRound: a judged round. onOver: the finished game.
export function EdgePanel({ view, fixed, onStop, onMenu, onTap, onRound, onOver }: {
  view: EdgeView; fixed: number; onStop: () => void; onMenu: () => void; onTap: () => void; onRound: (row: EdgeRow) => void; onOver: (res: EdgeResult) => void
}) {
  const run = useRef<EdgeRun>(runOf(view, fixed))
  const root = useRef<HTMLDivElement | null>(null)
  const [, bump] = useState(0)
  const redraw = () => bump((n) => n + 1)
  const cb = useRef({ onOver, onStop })
  cb.current = { onOver, onStop }
  useEffect(() => {
    if (view.state !== 'play' || view.sticky) return
    return edgeLoop((t) => {
      const s = edgeFrame(run.current, t)
      if (s.phase && root.current) root.current.dataset.phase = run.current.phase // the frame-exact switch for the flash and the mask
      if (s.draw) redraw()
      if (s.over) cb.current.onOver(s.over)
      if (s.quit) cb.current.onStop() // no score: the phone stops the game as Stop does
    })
  }, [view.state, view.sticky])
  const r = run.current
  return (
    <EdgeBoard view={view} run={r} rootRef={root} onMenu={onMenu}
      onStart={() => { if (edgeStart(r, performance.now())) { onTap(); redraw() } }}
      onShape={(s) => { if (edgeShape(r, s)) { onTap(); redraw() } }}
      onSpot={(i) => { const row = edgeSpot(r, i, performance.now()); if (row) { onTap(); onRound(row); redraw() } }} />
  )
}
