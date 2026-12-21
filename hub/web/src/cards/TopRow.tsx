import { DockButton } from '../DockButton'
import { hhmm } from '../time'
import { ringFrac } from '../game/ring'
import type { GameSheet } from '../game/sheet'

const R = 20, C = 2 * Math.PI * R

// 48 px. With a portrait: the picture sits inside the ring track and the level is an orange badge at bottom-right. Without: "Lv" above the number.
export function LevelRing(p: { game: GameSheet }) {
  const g = p.game, frac = ringFrac(g.xp, g.level, g.nextLevelXp), url = g.portrait.url
  return (
    <span class="lvl-ring" aria-hidden="true">
      <svg viewBox="0 0 48 48" width="48" height="48">
        <circle cx="24" cy="24" r={R} fill="none" stroke="var(--track)" stroke-width="4" />
        <circle class="ring-fill" cx="24" cy="24" r={R} fill="none" stroke="var(--own)" stroke-width="4" stroke-linecap="round" stroke-dasharray={C} stroke-dashoffset={C * (1 - frac)} transform="rotate(-90 24 24)" />
        {!url && <text class="lv-cap" x="24" y="19" text-anchor="middle" dominant-baseline="central">Lv</text>}
        {!url && <text class="lv-num" x="24" y="31" text-anchor="middle" dominant-baseline="central">{g.level}</text>}
      </svg>
      {url && <img class="lv-img" src={url} alt="" width="36" height="36" />}
      {url && <span class="lv-badge">{g.level}</span>}
    </span>
  )
}

export function TopRow(p: { level?: number; days?: number; game?: GameSheet | null; stress?: { value: number; at: string } | null; onLevel: () => void; onStress: () => void; onSettings: () => void }) {
  return (
    <div class="top">
      {p.level !== undefined && (() => {
        const g = p.game, buffs = g?.buffs.slice(0, 2) ?? []
        const label = `Level ${g?.level ?? p.level}, ${p.days} day streak${buffs.length ? `. Buffs: ${buffs.map((b) => b.label).join(', ')}` : ''}${g?.portrait.url ? ', portrait' : ''}. Open details`
        return (
          <button class="level lvl" type="button" aria-label={label} onClick={p.onLevel}>
            {g ? <LevelRing game={g} /> : <span aria-hidden="true">Lv {p.level}</span>}
            {buffs.map((b) => <span key={b.id} class="buff-dot" style={{ background: b.id === 'well_rested' ? 'var(--work)' : 'var(--fg)' }} aria-hidden="true" />)}
            {p.days ? <span class="lvl-days" aria-hidden="true">{p.days} day{p.days === 1 ? '' : 's'}</span> : null}
          </button>
        )
      })()}
      {p.stress && (
        <button class="level stress-chip" type="button" aria-label={`Stress ${p.stress.value}, read at ${hhmm(p.stress.at)}. Open today by the hour`} onClick={p.onStress}>
          Stress {p.stress.value}<span class="stress-at"> · {hhmm(p.stress.at)}</span>
        </button>
      )}
      <span class="top-end">
        <DockButton />
        <button class="level gear" type="button" aria-label="Settings" onClick={p.onSettings}>
          <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
        </button>
      </span>
    </div>
  )
}
