import { useEffect, useState } from 'preact/hooks'
import { api } from '../api'
import { Sheet } from '../ui/Sheet'
import { muted, setMuted } from './sfx'
import { statFrac } from './ring'
import { reward } from '../cards/QuestCard'
import type { GameSheet } from './sheet'
import { STAT_NAME } from './gains'
import { GearRows, PortraitHeader } from './Portrait'
import { shrink } from '../photo'
import { Memories } from './Memories'

const REST_KEY = 'hub_rest_day'
const londonDay = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(new Date())
const restingNow = (): boolean => { try { return localStorage.getItem(REST_KEY) === londonDay() } catch { return false } }
const dateOf = (iso: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'short' }).format(new Date(iso))

export function CharacterSheet(p: { game: GameSheet; onClose: () => void; onStreak: () => void; onShop: () => void; onChanged: () => void }) {
  const g = p.game
  const [resting, setResting] = useState(restingNow)
  const [sound, setSound] = useState(!muted())
  const [busy, setBusy] = useState(false)
  const rest = async () => {
    setBusy(true)
    try { await api.gameRest(); setResting(true); try { localStorage.setItem(REST_KEY, londonDay()) } catch { /* the label just resets on reload */ } p.onChanged() } catch { /* the key stays; try again */ }
    setBusy(false)
  }
  const take = async (id: number) => { setBusy(true); try { await api.questPick(id) } catch { /* the sheet refreshes either way */ } setBusy(false); p.onChanged() }
  const [titleOpen, setTitleOpen] = useState(false)
  const drawing = g.portrait.state === 'drawing'
  useEffect(() => { if (!drawing) return; const t = setInterval(p.onChanged, 5000); return () => clearInterval(t) }, [drawing]) // the picture arrives while the sheet is open
  const [note, setNote] = useState<string | null>(null) // Lily's reply to a selfie, shown under the portrait
  const selfie = async (f: File) => { setBusy(true); setNote(null); try { setNote((await api.capturePhoto(await shrink(f), 'my look')).reply) } catch { setNote("That selfie didn't upload. Try again.") } setBusy(false); p.onChanged() }
  const change = async (f: () => Promise<unknown>) => { setBusy(true); try { await f() } catch { /* the sheet refreshes either way */ } setBusy(false); p.onChanged() }
  const quests = g.quests.filter((q) => q.status !== 'done')
  const earned = g.achievements.filter((a) => a.earned), hidden = g.achievements.filter((a) => !a.earned && a.id === 'hidden').length
  const open = g.achievements.filter((a) => !a.earned && a.id !== 'hidden')
  return (
    <Sheet title="Character" onClose={p.onClose}>
      <PortraitHeader game={g} titleOpen={titleOpen} busy={busy} onTitle={() => setTitleOpen(!titleOpen)} onPick={(t) => { setTitleOpen(false); void change(() => api.gameTitle(t)) }} onRedraw={() => void change(() => api.portraitRedraw())} note={note} onSelfie={(f) => void selfie(f)} />
      {g.season && <p class="notice">{g.season.name} · {g.season.daysLeft} day{g.season.daysLeft === 1 ? '' : 's'} left</p>}
      <ul class="cs-stats" aria-label="Stats">
        {g.stats.map((s) => (
          <li key={s.stat} class="cs-stat">
            <span class="cs-cap">{STAT_NAME[s.stat]}</span>
            <span class="cs-num">{s.level}<small> {s.rank}</small></span>
            <div class="lvbar thin" role="progressbar" aria-label={`${STAT_NAME[s.stat]} progress to next level`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(statFrac(s.xp, s.level) * 100)}><i style={{ width: `${statFrac(s.xp, s.level) * 100}%` }} /></div>
          </li>
        ))}
      </ul>
      <p class="muted">Letters are ranks: E, then D, C, B, A, up to S.</p>
      <p class="cs-gold"><span class="cs-cap">Gold</span> <b>{g.gold}</b></p>
      {quests.length > 0 && (
        <section><h4 class="card-title">Quests</h4>
          <ul class="cs-list">{quests.map((q) => <li key={q.id}><b>{q.title}</b> {q.status === 'picked' ? `${Math.min(q.progress.have, q.progress.need)} of ${q.progress.need}` : `${q.weekly ? 'This week · ' : ''}${reward(q)}`}{q.status === 'offered' && <> <button class="key" type="button" disabled={busy} aria-label={`Take it: ${q.title}`} onClick={() => take(q.id)}>Take it</button></>}</li>)}</ul>
        </section>
      )}
      <GearRows game={g} onEquip={(slot, item) => void change(() => api.gameGear(slot, item))} />
      <Memories items={g.memories ?? []} />
      <button class="key" type="button" onClick={p.onShop}>Treat shop · {g.gold} gold</button>
      {(g.buffs.length > 0 || g.restedLeft > 0) && (
        <section><h4 class="card-title">Buffs</h4>
          <ul class="cs-list">
            {g.buffs.map((b) => <li key={b.id}><b>{b.label}</b> {b.line}</li>)}
            {g.restedLeft > 0 && <li><b>Rested</b> {g.restedLeft} bonus XP banked.</li>}
          </ul>
        </section>
      )}
      {(earned.length > 0 || hidden > 0 || open.length > 0) && (
        <details class="cs-more"><summary class="card-title">Achievements ({earned.length} of {earned.length + open.length + hidden})</summary>
          <ul class="cs-list">
            {earned.map((a) => <li key={a.id}><b>{a.title}</b> {a.at ? dateOf(a.at) : ''}</li>)}
            {open.map((a) => <li key={a.id} class="muted"><b>{a.title}</b> {a.line}</li>)}
            {hidden > 0 && <li class="muted">{hidden} hidden</li>}
          </ul>
        </details>
      )}
      {g.records.length > 0 && (
        <section><h4 class="card-title">Records</h4>
          <ul class="cs-list">{g.records.map((r) => <li key={r.id}>{r.label}</li>)}</ul>
        </section>
      )}
      <button class="key" type="button" onClick={p.onStreak}>Streak and week</button>
      <button class="key" type="button" disabled={resting || busy} onClick={rest}>{resting ? 'Rest day on' : 'Resting today'}</button>
      <div class="cs-sound">
        <span id="sfx-label">Sounds</span>
        <button class="switch" type="button" role="switch" aria-checked={sound} aria-labelledby="sfx-label" onClick={() => { setMuted(sound); setSound(!sound) }}><i /></button>
      </div>
      <p class="cs-build muted">build {__BUILD__}</p>
    </Sheet>
  )
}
