import { menuButton } from './MenuButton'
import { gameText, type GameView, type Shape } from './game'

// One hand of the two (left = his, right = Jarvis's, as the ready picture's top line says). No shape yet: a "?" for his hand.
// fist: Jarvis's side at "Shoot!" is a closed fist, so his pick cannot be copied; it turns into his pick at the reveal. dim: the hand that lost.
const Slot = ({ who, shape, dim, fist }: { who: 'you' | 'jarvis'; shape: Shape | null; dim: boolean; fist?: boolean }) => (
  <span class={`desk-game-slot desk-game-${who}`} data-wait={!fist && !shape ? '' : undefined} data-dim={dim ? '' : undefined} data-fist={fist ? '' : undefined}>
    <svg class="desk-game-hand" aria-hidden="true"><use href={`#desk-s-${fist ? 'rock' : shape ?? 'q'}`} /></svg>
  </span>
)

// Rock paper scissors, every game picture. It sits where a card sits. Menu is in the top right corner, the same button as in noughts and crosses
// and connect 4; a tap anywhere else on the panel stops the game too. No aria-label: its own text is what a screen reader should read.
export function GamePanel({ view, onStop, onMenu }: { view: GameView; onStop: () => void; onMenu: () => void }) {
  const t = gameText(view)
  const line = (l: string) => <span class="desk-game-line">{l}</span>
  const stop = (e: { stopPropagation(): void }) => { e.stopPropagation(); onStop() }
  return (
    <div class="desk-game desk-rps" data-state={view.state} onClick={stop}>
      <span class="sr" aria-live="polite">{t.say}</span>
      {t.top ? <span class="desk-game-top">{t.top}</span> : null}
      {view.state === 'ready' ? <svg class="desk-game-fist" aria-hidden="true"><use href="#desk-s-rock" /></svg> : null}
      {t.big ? <span class="desk-game-big" key={`${view.state}${view.n}`}>{t.big}</span> : null}
      {/* the count dots: empty on the ready picture (his pumps are live), one lit for each pump */}
      {view.state === 'ready' || view.state === 'count' ? <span class="desk-game-dots" aria-hidden="true">{[1, 2, 3].map((i) => <i data-on={view.state === 'count' && i <= view.n ? '' : undefined} />)}</span> : null}
      {view.state === 'shoot' ? <span class="desk-game-hands"><Slot who="you" shape={null} dim={false} /><Slot who="jarvis" shape={null} dim={false} fist /></span> : null}
      {view.state === 'reveal' ? <span class="desk-game-hands"><Slot who="you" shape={view.his} dim={view.winner === 'jarvis'} /><Slot who="jarvis" shape={view.pick} dim={view.winner === 'james'} /></span> : null}
      {t.lines.map(line)}
      {t.score ? <span class="desk-game-score">{t.score}</span> : null}
      {t.after.map(line)}
      {t.sub ? <span class="desk-game-sub">{t.sub}</span> : null}
      {menuButton(onMenu)}
      <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>
    </div>
  )
}

// Start pumps 1 and 2 from idle: a small dot row at the bottom, so he knows the pumps are seen. Not a game picture: the face does not change.
export const StartDots = ({ n }: { n: 1 | 2 }) => <span class="desk-game-start" aria-hidden="true">{Array.from({ length: n }, () => <i />)}</span>
