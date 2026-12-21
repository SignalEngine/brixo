import { useState } from 'preact/hooks'
import { api } from '../api'
import { Ring } from './Ring'
import { MoreMenu } from '../ui/MoreMenu'
import { STAT_NAME } from '../game/gains'
import { offeredQuests, skippable, type GameQuest, type GameSheet } from '../game/sheet'

export const reward = (q: GameQuest) => `+${q.xp} ${STAT_NAME[q.stat]}${q.gold > 0 ? ` · ${q.gold} gold` : ''}`

// Lily's quests for today: offered ones to take or wave off, the picked one with its progress.
export function QuestCard(p: { game: GameSheet | null; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const offered = offeredQuests(p.game?.quests ?? [])
  const picked = (p.game?.quests ?? []).filter((q) => q.status === 'picked')
  if (!offered.length && !picked.length) return null
  const run = async (f: () => Promise<unknown>) => { setBusy(true); try { await f() } catch { /* the card refreshes either way */ } setBusy(false); p.onChanged() }
  return (
    <section class="card quests" aria-label="Quests">
      <h3 class="card-title">Quests</h3>
      {picked.length > 0 && (
        <div class="quest-rings">
          {picked.map((q) => {
            const have = Math.min(q.progress.have, q.progress.need)
            return (
              <div class="ring-cell" key={q.id}>
                <Ring have={have} need={q.progress.need} label={`${q.title} progress`} />
                <b class="ring-title">{q.title}</b>
                <span class="ring-val">{have} of {q.progress.need}</span>
              </div>
            )
          })}
        </div>
      )}
      {offered.map((q) => (
        <div class="quest quest-offer" key={q.id}>
          <div class="quest-info"><b>{q.title}</b><span class="muted">{q.weekly ? 'This week · ' : ''}{reward(q)}</span></div>
          <button class="key" type="button" disabled={busy} aria-label={`Take it: ${q.title}`} onClick={() => run(() => api.questPick(q.id))}>Take it</button>
          <MoreMenu name={q.title} actions={[{ label: 'Stop showing this quest', run: () => void run(() => api.questNever(q.id)) }]} />
        </div>
      ))}
      {skippable(p.game?.quests ?? []).length > 0 && <button class="textbtn" type="button" disabled={busy} onClick={() => run(() => Promise.allSettled(skippable(p.game?.quests ?? []).map((q) => api.questSkip(q.id))))}>Not today</button>}
    </section>
  )
}
