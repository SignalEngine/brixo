import type { Stat } from './gains'

// One shape per stat on a 24 grid (2-unit round stroke): the SVG icon and the pixel swarm both draw from `s` / `f`.
// `dark` is the colour on the moment's dark surface: the --stat-* token, read inside the moment's black body scope.
export const EMBLEM: Record<Stat, { s: string; f?: string; dark: string }> = {
  STR: { dark: 'var(--stat-strength)', s: 'M7 12h10M7 6v12M17 6v12M4 8.5v7M20 8.5v7M2 12h2M20 12h2' },
  VIT: { dark: 'var(--stat-vitality)', s: 'M12 20.5S3.5 15.6 3.5 9.4A4.4 4.4 0 0 1 12 7.3a4.4 4.4 0 0 1 8.5 2.1c0 6.2-8.5 11.1-8.5 11.1zM6.5 12.5h2.5l1.5-2.5 2.5 5 1.5-2.5h3' },
  INT: { dark: 'var(--stat-intelligence)', s: 'M12 6.5C9.5 4.8 6.5 4.5 3 5v13.5c3.5-.5 6.5-.2 9 1.5 2.5-1.7 5.5-2 9-1.5V5c-3.5-.5-6.5-.2-9 1.5zM12 6.5V20' },
  FOCUS: { dark: 'var(--stat-focus)', s: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM12 7.5a4.5 4.5 0 1 0 0 9a4.5 4.5 0 1 0 0-9z', f: 'M12 10.3a1.7 1.7 0 1 0 0 3.4a1.7 1.7 0 1 0 0-3.4z' },
  SPIRIT: { dark: 'var(--stat-spirit)', s: 'M12 21.5c-3.6 0-6.5-2.7-6.5-6.3 0-3.7 2.6-5.6 3.6-8.7.9 1.4 1.4 2.5 1.6 3.8 1.6-1.8 2.6-4.3 2.4-7.8 3.3 2.2 5.4 6.3 5.4 10.9 0 4.4-2.9 8.1-6.5 8.1zM12 21.5c-1.5 0-2.6-1.1-2.6-2.6 0-1.6 1.2-2.6 2.6-4.4 1.4 1.8 2.6 2.8 2.6 4.4 0 1.5-1.1 2.6-2.6 2.6z' },
  CHARISMA: { dark: 'var(--stat-charisma)', s: 'M5 4h14a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z', f: 'M12 6.6l1.2 2.7 2.7 1.2-2.7 1.2L12 14.4l-1.2-2.7-2.7-1.2 2.7-1.2z' },
}

const TOKEN: Record<Stat, string> = { STR: 'strength', VIT: 'vitality', INT: 'intelligence', FOCUS: 'focus', SPIRIT: 'spirit', CHARISMA: 'charisma' }

export function Emblem(p: { stat: Stat; size: number; color?: string }) {
  const e = EMBLEM[p.stat], c = p.color ?? `var(--stat-${TOKEN[p.stat]})`
  return (
    <svg class="em" viewBox="0 0 24 24" width={p.size} height={p.size} fill="none" stroke={c} stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      <path d={e.s} />{e.f && <path d={e.f} fill={c} stroke="none" />}
    </svg>
  )
}
