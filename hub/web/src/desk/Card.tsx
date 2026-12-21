import type { Card as CardData } from './faceState'

// M:SS, or H:MM:SS from an hour up. A part second counts as a whole one, so a timer never shows 0:00 while it still runs.
export function clock(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60)
  const two = (n: number) => String(n).padStart(2, '0')
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`
}

// One card: a heading, then at most 5 lines (and up to 3 table rows for the weather). Tapping it closes it.
// It has no aria-label: its own text is what a screen reader should read.
// leaving: the card has closed and is fading out. dotsLeaving: the loading dots are fading out over the lines that replaced them.
export function Card({ card, endsAt, now, onClose, onImageError, leaving, dotsLeaving }: { card: CardData; endsAt?: number; now: number; onClose: () => void; onImageError: () => void; leaving?: boolean; dotsLeaving?: boolean }) {
  const quiet = card.state === 'empty' || card.state === 'error'
  return (
    <button type="button" class="desk-card" data-kind={card.kind} data-state={card.state} data-sticky={card.sticky ? '' : undefined} data-leaving={leaving ? '' : undefined} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onClose() }}>
      <span class="desk-card-heading">{card.heading}</span>
      {card.state === 'loading' ? <span class="desk-card-dots"><i /><i /><i /><span class="sr">Loading</span></span>
        : dotsLeaving ? <span class="desk-card-dots" data-leaving="" aria-hidden="true"><i /><i /><i /></span> : null}
      {card.state === 'loading' ? null
        : quiet ? card.lines.slice(0, 5).map((l) => <span class="desk-card-note">{l}</span>)
        : <>
          {card.kind === 'timer' && !card.sticky ? <span class="desk-card-count">{clock((endsAt ?? now) - now)}</span> : null}
          {card.image ? <img class="desk-card-img" src={card.image} alt={card.heading} onError={() => onImageError()} /> : null}
          {card.lines.slice(0, 5).map((l) => <span class="desk-card-line">{l}</span>)}
          {(card.rows ?? []).slice(0, 3).map((r) => <span class="desk-card-row">{r.slice(0, 3).map((c) => <span>{c}</span>)}</span>)}
        </>}
    </button>
  )
}
