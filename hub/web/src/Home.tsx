import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from './api'
import { nextCard, nextCardId, tiles, type Extras, type TileId } from './homeView'
import { ICON } from './tileIcons'
import { NextCard } from './cards/NextCard'
import { focusBlock } from './fun'
import { mailState } from './mailView'
import { stackRows } from './cards/StackCard'
import { useNow } from './useNow'
import type { HeaterRow, HooverState, LightsData, Side, SpotifyStatus, Today } from './types'
import { QuestCard } from './cards/QuestCard'
import type { GameSheet } from './game/sheet'

// Mail and Sessions counts come from the endpoints those cards read; null = failed or not connected, absent = not answered yet, so the tile never says 0 by guessing.
// Kept per side outside the component: Home remounts on every Back, and the tile shouldn't flash checking each time.
import { langOf, setPageLang, tileStatus } from './learnView'
const lastCounts: Record<Side, { mail?: number | null; mailIn: number | null; sessions?: number | null; hoover?: HooverState | null; heaters?: HeaterRow[] | null; music?: SpotifyStatus | null; lights?: LightsData | null; russian?: { due: number; newLeft: number; deck: number; status?: string | null } | null; engineer?: Extras['engineer'] }> = { life: { mailIn: null }, work: { mailIn: null } }
function useCounts(today: Today, side: Side, features?: string[]) {
  const [, redraw] = useState(0)
  useEffect(() => {
    let live = true
    const on = (f: string) => !features || features.includes(f) // an off feature answers 404: do not ask
    const set = (k: 'mail' | 'mailIn' | 'sessions', n: number | null) => { lastCounts[side][k] = n; if (live) redraw((c) => c + 1) }
    if (side === 'life' && on('hoover')) api.hooverState().then((h) => { lastCounts.life.hoover = h; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.hoover = null; if (live) redraw((c) => c + 1) })
    if (side === 'life' && on('heaters')) api.heaterState().then((h) => { lastCounts.life.heaters = h; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.heaters = null; if (live) redraw((c) => c + 1) })
    if (side === 'life' && on('music')) api.spotifyState().then((m) => { lastCounts.life.music = m; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.music = null; if (live) redraw((c) => c + 1) })
    if (side === 'life' && on('lights')) api.lightsState().then((l) => { lastCounts.life.lights = l; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.lights = null; if (live) redraw((c) => c + 1) })
    if (side === 'life' && on('language')) Promise.all([api.russian(), api.learn()]).then(([r, l]) => { setPageLang(langOf(l)); lastCounts.life.russian = { due: r.progress.due, newLeft: r.progress.newLeft, deck: r.deck, status: tileStatus(l) }; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.russian = null; if (live) redraw((c) => c + 1) })
    if (side === 'life' && on('engineer')) api.engList().then((e) => { lastCounts.life.engineer = e; if (live) redraw((c) => c + 1) }).catch(() => { lastCounts.life.engineer = null; if (live) redraw((c) => c + 1) })
    if (on('mail')) api.mail(side).then((m) => { const s = mailState(m); set('mailIn', m.arrived.count); set('mail', s === 'list' ? m.items.length : s === 'empty' ? 0 : null) }).catch(() => set('mail', null))
    if (side === 'work' && on('work')) api.stack().then((v) => {
      const n = stackRows(v).spaces.flatMap((sp) => sp.rows).filter((r) => r.group === 'Working' || r.group === 'Starting').length
      set('sessions', n)
    }).catch(() => set('sessions', null))
    return () => { live = false }
  }, [today, side, features?.join(',')]) // today is a new object after every load
  return lastCounts[side]
}

// Tile icons fade and rise in a stagger on the first Home mount per side per app open; Back never replays it.
const introDone: Record<Side, boolean> = { life: false, work: false }

export function Home(p: { game?: GameSheet | null; reloadGame?: () => void; today: Today; side: Side; onBreak: boolean; pickTitle?: string; pickLane?: 'client' | 'own'; flip: TileId | null; onOpen: (id: TileId, el: HTMLElement) => void; reload: () => Promise<void>; onStartNext: () => void; features?: string[] }) {
  const counts = useCounts(p.today, p.side, p.features)
  const [intro, setIntro] = useState(() => !introDone[p.side])
  useEffect(() => { setIntro(!introDone[p.side]); introDone[p.side] = true }, [p.side])
  const [undo, setUndo] = useState<{ text: string; run: () => Promise<unknown>; failed?: boolean; busy?: boolean } | null>(null)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => () => clearTimeout(timer.current), [])
  const arm = (u: typeof undo) => { clearTimeout(timer.current); setUndo(u); if (u) timer.current = window.setTimeout(() => setUndo(null), 6000) }
  useEffect(() => { arm(null) }, [p.side]) // an Undo belongs to the side it was pressed on
  const doUndo = async () => {
    if (!undo || undo.busy) return
    const u = undo
    const busy = { ...u, busy: true }
    clearTimeout(timer.current); setUndo(busy)
    try { await u.run(); setUndo((cur) => (cur === busy ? null : cur)); await p.reload() } catch { arm({ text: 'Could not undo that', run: u.run, failed: true }); void p.reload() }
  }
  const ticking = p.side === 'work' && !!focusBlock(p.today.running)
  const now = useNow(ticking)
  const extras: Extras = { now: ticking ? now : Date.now(), ...counts, onBreak: p.onBreak, pickTitle: p.pickTitle, features: p.features }
  const n = nextCard(p.today, p.side, p.onBreak, extras.now, p.pickTitle, p.pickLane)
  // Work: the tile the hero card already opens would only repeat it, so it steps aside (it is back whenever the hero points elsewhere).
  const ts = tiles(p.today, p.side, extras).filter((t) => !(p.side === 'work' && t.id === n.tile && n.head !== null && !n.quiet))
  return (
    <>
      <h1 class="sr">{p.side === 'work' ? 'Work' : 'Life'}</h1>
      {/* Life: no hero card, it only repeated a tile (Robin 2026-11-10). Work keeps it for Start next block. */}
      {p.side === 'work' && <NextCard key={nextCardId(n)} card={n} stamp={p.today} side={p.side} onOpen={p.onOpen} reload={p.reload} onStart={p.onStartNext} onDone={arm} />}
      <QuestCard game={p.game ?? null} onChanged={p.reloadGame ?? (() => {})} />
      <div class="home-grid" data-side={p.side}>
        {ts.map((t, i) => (
          <button key={t.id} class={`tile${t.quiet ? ' quiet' : ''}${p.side === 'work' && t.id === n.tile && n.head !== null && !n.quiet ? ' echo' : ''}`} type="button" style={p.flip === t.id ? { viewTransitionName: 'tile' } : undefined} onClick={(e) => p.onOpen(t.id, e.currentTarget as HTMLElement)}>
            <span class="tile-head">
              <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class={`tile-icon${intro ? ' intro' : ''}`} style={intro ? { '--i': i } : undefined}><path d={ICON[t.id]} /></svg>
              <span class="tile-label">{t.label}</span>
            </span>
            <span class="tile-foot">
              <span class={`tile-big${/^[a-z ]{6,}$/i.test(t.big) ? ' word' : ''}`}>{t.big}</span>
              <span class="tile-small">{t.small}</span>
            </span>
          </button>
        ))}
      </div>
      {undo && (
        <div class="next-undo">
          <span role="status">{undo.text}</span>
          {!undo.failed && <button class="key-sm" type="button" disabled={undo.busy} onClick={() => void doUndo()}>Undo</button>}
        </div>
      )}
    </>
  )
}
