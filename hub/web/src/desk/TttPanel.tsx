import { menuButton } from './MenuButton'
import { tttLineEnds, tttText, TTT_CELLS, type TttView } from './ttt'

// Noughts and crosses, every picture: the status line with Menu in the corner, the board, what to do. It sits where a card sits.
// Each square is a button: a tap is sent to the phone (onCell), which decides; nothing is drawn here until the phone's next picture.
// The ring is the cursor: it is keyed on the picture, so it starts to fill again with every new picture, as the phone's wait does.
export function TttPanel({ view, onCell, onMenu }: { view: TttView; onCell: (cell: number) => void; onMenu: () => void }) {
  const t = tttText(view)
  const ends = view.line ? tttLineEnds(view.line) : null
  return (
    <div class="desk-game desk-ttt" data-state={view.state} data-win={view.line ? '' : undefined}>
      <span class="sr" aria-live="polite">{t.say}</span>
      <span class="desk-ttt-top">{t.top}</span>
      <span class="desk-ttt-board">
        {view.board.map((m, i) => (
          <button type="button" class="desk-ttt-cell" data-mark={m ? m.toLowerCase() : undefined} data-new={i === view.last ? '' : undefined} data-win={view.line?.includes(i) ? '' : undefined}
            data-fill={i === view.cur && view.fill > 0 ? '' : undefined} aria-label={`${TTT_CELLS[i]}: ${m ?? 'empty'}`} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onCell(i) }}>
            {m ? <svg class="desk-ttt-mark" viewBox="0 0 24 24" aria-hidden="true"><use href={`#desk-s-${m.toLowerCase()}`} /></svg> : null}
            {i === view.cur ? <svg class="desk-ttt-ring" key={`${view.cur}-${view.at}`} viewBox="0 0 100 100" style={`--fill:${view.fill}ms`} aria-hidden="true"><circle class="track" cx="50" cy="50" r="44" /><circle class="fill" cx="50" cy="50" r="44" pathLength={100} /></svg> : null}
          </button>
        ))}
        {ends ? <svg class="desk-ttt-line" viewBox="0 0 3 3" data-who={view.winner ?? undefined} aria-hidden="true"><line x1={ends[0]} y1={ends[1]} x2={ends[2]} y2={ends[3]} pathLength={100} /></svg> : null}
      </span>
      <span class="desk-ttt-text">
        {t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
        {t.sub ? <span class="desk-game-sub">{t.sub}</span> : null}
      </span>
      {menuButton(onMenu)}
      <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>
    </div>
  )
}
