const R = 15, C = 2 * Math.PI * R

// 0..1; no target (need <= 0) reads as full, over target stays full.
export const ringFrac = (have: number, need: number): number => (need <= 0 ? 1 : Math.min(1, Math.max(0, have / need)))

// One 36 px progress ring (quests, Fuel). The caller draws the words beside or under it.
export function Ring(p: { have: number; need: number; label: string }) {
  const frac = ringFrac(p.have, p.need)
  return (
    <span class="ring36" role="progressbar" aria-label={p.label} aria-valuemin={0} aria-valuemax={p.need} aria-valuenow={Math.min(p.have, p.need)}>
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden="true">
        <circle cx="18" cy="18" r={R} fill="none" stroke="var(--track)" stroke-width="4" />
        <circle class="ring36-fill" cx="18" cy="18" r={R} fill="none" stroke="var(--own)" stroke-width="4" stroke-linecap="round" stroke-dasharray={C} stroke-dashoffset={C * (1 - frac)} style={{ '--c': C }} transform="rotate(-90 18 18)" />
      </svg>
    </span>
  )
}
