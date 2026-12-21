import type { GameSheet } from './sheet'

export const HINT_NO_LOOK = 'Add a selfie and your painted portrait is drawn from it.'
export const LINE_DRAWING = 'Drawing your portrait…'
export const LINE_WAITING = "New portrait waiting for tomorrow's drawing allowance"
const SLOT_LABEL = { head: 'Head', body: 'Body', hand: 'Hand', back: 'Back' } as const

// The line under the portrait: what is happening to it, or null when nothing needs saying.
export const portraitLine = (g: Pick<GameSheet, 'portrait' | 'look'>): string | null =>
  !g.look ? HINT_NO_LOOK : g.portrait.state === 'drawing' ? LINE_DRAWING : g.portrait.state === 'waiting' ? LINE_WAITING : null

// Head and shoulders, shown on the orange field until the first portrait exists.
const Silhouette = () => (
  <svg class="cs-sil" viewBox="0 0 168 168" aria-hidden="true"><circle cx="84" cy="66" r="30" /><path d="M24 168c4-40 30-62 60-62s56 22 60 62z" /></svg>
)

export function PortraitHeader(p: { game: GameSheet; titleOpen: boolean; busy: boolean; note?: string | null; onTitle: () => void; onPick: (title: string) => void; onRedraw: () => void; onSelfie: (f: File) => void }) {
  const g = p.game, line = p.note ?? portraitLine(g)
  const pick = (e: Event) => { const input = e.currentTarget as HTMLInputElement, f = input.files?.[0]; input.value = ''; if (f) p.onSelfie(f) }
  return (
    <div class="cs-head">
      <div class="cs-portrait">{g.portrait.url ? <img src={g.portrait.url} alt="Your character portrait" width="168" height="168" /> : <Silhouette />}</div>
      <div class="cs-who">
        <h3 class="cs-name">Level {g.level} · {g.class.name}</h3>
        {(g.titles.length > 1 || g.title !== g.class.name) && <button class="cs-title" type="button" aria-expanded={p.titleOpen} aria-label={g.title === g.class.name ? 'Choose a title' : `Title: ${g.title}. Change it`} onClick={p.onTitle}>{g.title === g.class.name ? 'Choose a title' : g.title}</button>}
        {p.titleOpen && (
          <div class="chips" role="group" aria-label="Title">
            {g.titles.map((t) => <button key={t} class="chipbtn" type="button" aria-pressed={t === g.title} onClick={() => p.onPick(t)}>{t}</button>)}
          </div>
        )}
        {line && <p class="notice cs-line">{g.portrait.state === 'drawing' && g.look && <i class="making-dot" aria-hidden="true" />}{line}</p>}
        {g.look && <button class="key" type="button" disabled={p.busy || g.portrait.state === 'drawing'} onClick={p.onRedraw}>Redraw portrait</button>}
        <label class={g.look ? 'textbtn cs-selfie' : 'key cs-selfie'} aria-disabled={p.busy}>
          <input class="sr" type="file" accept="image/*" capture="user" onChange={pick} disabled={p.busy} />{g.look ? 'New selfie' : 'Add your look'}
        </label>
      </div>
    </div>
  )
}

export function GearRows(p: { game: GameSheet; onEquip: (slot: string, item: string | null) => void }) {
  return (
    <section><h4 class="card-title">Gear</h4>
      <ul class="cs-list">
        {p.game.gear.every((s) => s.owned.length === 0) && <li class="muted">Nothing yet. Your first piece, a Traveller's Cloak, comes at level 5.</li>}
        {p.game.gear.filter((s) => s.owned.length > 0).map((s) => (
          <li key={s.slot} class="cs-gear">
            <b>{SLOT_LABEL[s.slot]}</b>
            {(
              <div class="chips" role="group" aria-label={SLOT_LABEL[s.slot]}>
                {s.owned.map((item) => <button key={item} class="chipbtn" type="button" aria-pressed={s.item === item} onClick={() => p.onEquip(s.slot, item)}>{item}</button>)}
                <button class="chipbtn" type="button" aria-pressed={s.item === null} onClick={() => p.onEquip(s.slot, null)}>None</button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
