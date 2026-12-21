import { menuButton } from './MenuButton'
import { clock } from './Card'
import { c4Left, c4LineEnds, c4Text, C4_LOW_MS, type C4View } from './c4'

const COLS = [0, 1, 2, 3, 4, 5, 6], ROWS = [0, 1, 2, 3, 4, 5]

// Connect 4, every picture: the break's clock top left, Menu top right, the board, the status and what to do. It sits where a card sits.
// Each column is a button: a tap is sent to the phone (onCol), which decides; nothing is drawn here until the phone's next picture.
// The ring above a column is the cursor: it is keyed on the picture, so it starts to fill again with every new picture, as the phone's wait does.
// "Back to work" is the whole panel: no board, no clock, only Menu.
export function C4Panel({ view, now, onCol, onMenu }: { view: C4View; now: number; onCol: (col: number) => void; onMenu: () => void }) {
  const t = c4Text(view)
  if (view.state === 'over') return (
    <div class="desk-game desk-c4" data-state="over">
      <span class="sr" aria-live="polite">{t.say}</span>
      <span class="desk-c4-over">{t.big}</span>
      {menuButton(onMenu)}
    </div>
  )
  const left = c4Left(view, now)
  const ends = view.line ? c4LineEnds(view.line) : null
  const count = (c: number) => ROWS.filter((r) => view.board[r * 7 + c]).length
  return (
    <div class="desk-game desk-c4" data-state={view.state} data-win={view.line ? '' : undefined}>
      <span class="sr" aria-live="polite">{t.say}</span>
      <span class="desk-c4-timer" data-low={left <= C4_LOW_MS ? '' : undefined} aria-label={`${clock(left)} of the break left`}>{clock(left)}</span>
      <span class="desk-c4-board">
        {COLS.map((c) => (
          <button type="button" class="desk-c4-col" data-cur={c === view.cur ? '' : undefined} data-fill={c === view.cur && view.fill > 0 ? '' : undefined}
            aria-label={`Column ${c + 1}: ${count(c) === 6 ? 'full' : `${count(c)} of 6`}`} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onCol(c) }}>
            <span class="desk-c4-slot">
              {c === view.cur ? <svg class="desk-c4-ring" key={`${view.cur}-${view.at}`} viewBox="0 0 100 100" style={`--fill:${view.fill}ms`} aria-hidden="true"><circle class="track" cx="50" cy="50" r="42" /><circle class="fill" cx="50" cy="50" r="42" pathLength={100} /></svg> : null}
            </span>
            {ROWS.map((r) => {
              const i = r * 7 + c, d = view.board[i]
              return <span class="desk-c4-cell" data-disc={d ? d.toLowerCase() : undefined} data-new={i === view.last ? '' : undefined} data-win={view.line?.includes(i) ? '' : undefined} style={i === view.last ? `--fall:${r + 1}` : undefined}><i /></span>
            })}
          </button>
        ))}
        {ends ? <svg class="desk-c4-line" viewBox="0 0 7 7" data-who={view.winner ?? undefined} aria-hidden="true"><line x1={ends[0]} y1={ends[1]} x2={ends[2]} y2={ends[3]} pathLength={100} /></svg> : null}
      </span>
      <span class="desk-c4-text">{t.lines.map((l) => <span class="desk-game-line">{l}</span>)}</span>
      {menuButton(onMenu)}
      <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>
    </div>
  )
}
