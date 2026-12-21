import { menuButton } from './MenuButton'
import { copyText, type CopyShape, type CopyView } from './copy'

const Icon = ({ shape, cls }: { shape: CopyShape; cls: string }) => <svg class={cls} aria-hidden="true"><use href={`#desk-s-${shape}`} /></svg>

// Copy Me, every picture. It sits where a card sits. One thing to look at: the big line, or the shape being shown. The dots are the row: one for
// each shape, lit as he copies them, dimmed over the last 3 s. A tap anywhere stops the game, like rock paper scissors.
export function CopyPanel({ view, onStop, onMenu }: { view: CopyView; onStop: () => void; onMenu: () => void }) {
  const t = copyText(view)
  const stop = (e: { stopPropagation(): void }) => { e.stopPropagation(); onStop() }
  const showing = (view.state === 'show' || (view.state === 'miss' && view.ph === 'seq')) && view.i !== null && view.i >= 0 ? view.seq[view.i] : null
  const dots = view.state === 'turn' || view.state === 'show' || (view.state === 'miss' && view.ph !== 'new') || view.state === 'won' ? view.len : 0
  return (
    <div class="desk-game desk-copy" data-state={view.state} onClick={stop}>
      <span class="sr" aria-live="polite">{t.say}</span>
      {view.state === 'miss' && view.ph === 'read' ? (
        <span class="desk-copy-pair" aria-hidden="true">
          {view.read ? <span><Icon shape={view.read} cls="desk-copy-small" /><i>You</i></span> : null}
          {view.exp ? <span><Icon shape={view.exp} cls="desk-copy-small" /><i>Needed</i></span> : null}
        </span>
      ) : null}
      {showing ? <Icon shape={showing} cls="desk-copy-icon" /> : view.state === 'show' || (view.state === 'miss' && view.ph === 'seq') ? <span class="desk-copy-icon" aria-hidden="true" /> : null}
      {t.big ? <span class="desk-game-big" key={`${view.state}${view.ph}${view.n}${view.len}`}>{t.big}</span> : null}
      {dots ? <span class="desk-game-dots desk-copy-dots" data-dim={view.dim ? '' : undefined} aria-hidden="true">{Array.from({ length: dots }, (_, k) => <i data-on={(view.state === 'turn' && k < view.n) || view.state === 'won' ? '' : undefined} data-now={view.state === 'show' || view.state === 'miss' ? (k === view.i ? '' : undefined) : undefined} />)}</span> : null}
      {view.state === 'turn' && view.read ? <Icon shape={view.read} cls="desk-copy-small" /> : null}
      {t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
      {t.small ? <span class="desk-game-sub">{t.small}</span> : null}
      {menuButton(onMenu)}
      <span class="desk-game-say" aria-hidden="true">Or say: Jarvis, stop</span>
    </div>
  )
}
