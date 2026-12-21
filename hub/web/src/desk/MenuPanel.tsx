import { menuCols, menuRows, menuText, menuTiles, type MenuView } from './menu'

// The game menu, every picture: one tile for each game or app, Close top right, one line under the tiles. It sits where a card sits.
// Each tile is a button: a tap is sent to the phone (onPick, the tile's index in the phone's list, even where this page draws fewer), which decides; nothing is drawn here until the phone's next picture.
// The ring round a tile's icon is the cursor: it is keyed on the picture, so it starts to fill again with every new picture, as the
// phone's wait does. "No game picked" is the whole panel: no tiles, no Close.
// More rows than fit: the grid scrolls. It follows the phone's top row (his finger on a strip), and a touch scrolls it too. A strip's place is
// always there, so the tiles never move when one shows or goes.
export function MenuPanel({ view, onPick, onStop }: { view: MenuView; onPick: (tile: number) => void; onStop: () => void }) {
  const t = menuText(view)
  const tiles = menuTiles(view.tiles), cols = menuCols(view), { rows, vis } = menuRows(view.tiles.length, cols), scrolls = rows > vis // laid out by the phone's count: its rows and top are the ones it points at
  if (view.state === 'cancelled') return (
    <div class="desk-game desk-menu" data-state="cancelled">
      <span class="sr" aria-live="polite">{t.say}</span>
      {t.lines.map((l) => <span class="desk-game-line">{l}</span>)}
    </div>
  )
  // Docked with a dock bridge: "Undock" sits beside Close. In the hand the app shows Life Hub, not this menu.
  const hd = typeof window !== 'undefined' ? window.HubDesk : undefined
  const mode: 'robot' | null = hd?.dock && hd.docked?.() ? 'robot' : null
  const press = (fn: () => void) => (e: { stopPropagation(): void }) => { e.stopPropagation(); fn() }
  const pitch = (el: HTMLElement) => { const k = el.querySelectorAll<HTMLElement>('.desk-menu-tile'); return k.length > cols ? k[cols].offsetTop - k[0].offsetTop : 0 }
  // scroll to the phone's top row when it changes (not on every redraw: his own touch scroll stays)
  const follow = (el: HTMLElement | null) => { const at = `${view.top}/${tiles.length}/${cols}`; if (el && scrolls && el.dataset.at !== at) { el.dataset.at = at; el.scrollTop = view.top * pitch(el) } }
  // a touch scroll: the strips show where there are rows now
  const strips = (el: HTMLElement) => { const p = pitch(el); if (!p) return; const row = Math.round(el.scrollTop / p); for (const s of el.parentElement!.querySelectorAll('.desk-menu-strip')) s.toggleAttribute('data-on', s.getAttribute('data-dir') === 'up' ? row > 0 : row < rows - vis) }
  const strip = (dir: 'up' | 'down', on: boolean) => (
    <span class="desk-menu-strip" data-dir={dir} data-on={on ? '' : undefined} data-cur={view.strip === dir ? '' : undefined} aria-hidden="true">
      {dir === 'up' ? '↑' : 'More ↓'}
      {view.strip === dir && view.fill > 0 ? <i key={view.at + '-' + view.top} style={`--fill:${view.fill}ms`} /> : null}
    </span>
  )
  return (
    <div class="desk-game desk-menu" data-state={view.state} data-tall={view.tall ? '' : undefined} data-n={Math.min(8, tiles.length)} data-scroll={scrolls ? '' : undefined} data-mode={mode ?? undefined}>
      <span class="sr" aria-live="polite">{t.say}</span>
      <span class="desk-menu-top">{t.top}</span>
      {scrolls ? strip('up', view.top > 0) : null}
      <span class="desk-menu-view" ref={follow} style={`--vis:${vis}`} onScroll={(e: { currentTarget: HTMLElement }) => strips(e.currentTarget)}>
        <span class="desk-menu-tiles">
          {tiles.map((tile) => { const i = view.tiles.indexOf(tile.game); return ( // cur, pick and a tap all count through the phone's list
            <button type="button" class="desk-menu-tile" data-cur={i === view.cur ? '' : undefined} data-fill={i === view.cur && view.fill > 0 ? '' : undefined}
              data-picked={i === view.pick ? '' : undefined} data-dim={view.pick >= 0 && i !== view.pick ? '' : undefined}
              aria-label={tile.full} onClick={(e: { stopPropagation(): void }) => { e.stopPropagation(); onPick(i) }}>
              <span class="desk-menu-icon">
                {tile.path ? <svg class="desk-menu-art" data-line="" viewBox="0 0 24 24" aria-hidden="true"><path d={tile.path} /></svg>
                  : tile.icon ? <svg class="desk-menu-art" viewBox="0 0 24 24" aria-hidden="true"><use href={`#desk-s-${tile.icon}`} /></svg> : null}
                {i === view.cur ? <svg class="desk-menu-ring" key={`${view.cur}-${view.at}`} viewBox="0 0 100 100" style={`--fill:${view.fill}ms`} aria-hidden="true"><circle class="track" cx="50" cy="50" r="46" /><circle class="fill" cx="50" cy="50" r="46" pathLength={100} /></svg> : null}
              </span>
              <span class="desk-menu-name">{tile.name}</span>
            </button>
          ) })}
        </span>
      </span>
      {scrolls ? strip('down', view.top < rows - vis) : null}
      <span class="desk-menu-text">{t.lines.map((l) => <span class="desk-game-line">{l}</span>)}</span>
      {mode === 'robot' ? <button type="button" class="desk-ttt-stop desk-menu-dock" data-beside="" aria-label="Undock" onClick={press(() => hd!.dock!(false))}>Undock</button> : null}
      <button type="button" class="desk-ttt-stop" aria-label="Close the menu" onClick={press(onStop)}>Close</button>
    </div>
  )
}
