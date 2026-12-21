import { useEffect, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { reviewLines, reviewView } from '../reviewView'
import { weekLine } from '../fun'
import type { Review, Today, WeekMinutes } from '../types'

const DAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S']
const LABEL = { done: 'done', skip: 'skip used', future: 'to come', none: 'no activity' }

export function StreakSheet(p: { today: Today; onClose: () => void }) {
  const { xp, level, nextLevelXp, streak, week } = p.today
  useEffect(() => {
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') p.onClose() }
    document.addEventListener('keydown', esc)
    return () => document.removeEventListener('keydown', esc)
  }, [])
  const [review, setReview] = useState<Review | null | undefined>(undefined)
  const [mins, setMins] = useState<WeekMinutes | null>(null)
  useEffect(() => { api.week().then(setMins).catch(() => setMins(null)) }, [])
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.review().then(setReview).catch(() => setReview(null)) }, [])
  const write = async () => {
    setBusy(true); setErr(null)
    try { setReview(await api.writeReview()) } catch (e) { setErr(e instanceof ApiError && e.detail ? e.detail : 'Could not write the review — try again') }
    setBusy(false)
  }
  const view = reviewView(review)
  const parsed = reviewLines(review?.text ?? '')
  const start = 50 * (level - 1) ** 2
  const n = streak.skipsLeftThisWeek
  return (
    <div class="scrim" onClick={p.onClose}>
      <div class="sheet" role="dialog" aria-modal="true" aria-label="Streak and level" onClick={(e) => e.stopPropagation()}>
        <h2>Level {level} · {streak.days} day{streak.days === 1 ? '' : 's'}</h2>
        <div class="lvbar" role="progressbar" aria-label="Progress to next level" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(((xp - start) / (nextLevelXp - start)) * 100)}>
          <i style={{ width: `${((xp - start) / (nextLevelXp - start)) * 100}%` }} />
        </div>
        <p class="notice">{nextLevelXp - xp} XP to level {level + 1}</p>
        <div class="weekstrip">
          {week.map((w, i) => (
            <div key={w.day}><b class={w.state} role="img" aria-label={`${w.day}: ${LABEL[w.state]}`} />{DAYS[i]}</div>
          ))}
        </div>
        <p class="notice">{n} skip{n === 1 ? '' : 's'} left this week</p>
        <h3>Weekly review</h3>
        {mins && <p class="notice">{weekLine(mins)}</p>}
        <div class="review" aria-live="polite">
          {view.label && <p class="notice">{[parsed.week, view.label].filter(Boolean).join(' · ')}</p>}
          {review ? parsed.lines.map((l, i) => (l.heading ? <h4 key={i}>{l.text}</h4> : <p key={i}>{l.text}</p>)) : view.text && <p>{view.text}</p>}
        </div>
        {err && <p class="notice err" role="alert">{err}</p>}
        <button class="key go" type="button" disabled={busy} onClick={write}>{busy ? 'Writing… about 20 s' : "Write this week's review"}</button>
        <button class="key" type="button" onClick={p.onClose}>Close</button>
      </div>
    </div>
  )
}
