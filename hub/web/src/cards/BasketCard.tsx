import type { Ref } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { basketFlow, canAdd, gbp, hasExtras, shownPrice, type BasketUi } from '../basketView'
import type { BasketChoice } from '../types'

const UBER = 'https://www.ubereats.com/gb'
const OFF = "Uber isn't connected. Ask Claude for a new Uber login link."
const EXTRAS = 'This one has extras to choose. Open in Uber to add it there.'
// A plain function, not a component: the view stays one tree of elements a test can read without rendering.
const openUber = (href: string) => <a class="textbtn" href={href} target="_blank" rel="noopener noreferrer">Open in Uber</a>

// Pure view so it can be rendered without hooks: the card below owns the fetching.
// Finds a takeaway item and puts it in his Uber basket. Hub never pays: he does that in the Uber app.
export function BasketView(p: BasketUi & {
  q: string; shop: string
  onQ: (v: string) => void; onShop: (v: string) => void; onFind: () => void; onPick: (c: BasketChoice) => void
  onOption: (group: string, option: string) => void; onQty: (n: number) => void; onAdd: () => void; onRetry: () => void
  sizeRef?: Ref<HTMLLegendElement>; addedRef?: Ref<HTMLParagraphElement>
}) {
  const s = p.state, busy = s.kind === 'searching' || (s.kind === 'choices' && !!s.loading)
  const retry = s.kind === 'error' && s.noRetry ? null : <button class="key" type="button" onClick={p.onRetry}>Try again</button>
  return (
    <div class="list basket">
      <h3>Uber basket</h3>
      <form class="exact" onSubmit={(e) => { e.preventDefault(); p.onFind() }}>
        <label class="field"><span>What do you want?</span><input type="search" enterkeyhint="search" maxLength={80} autocomplete="off" placeholder="large cheese and tomato" value={p.q} onInput={(e) => p.onQ(e.currentTarget.value)} /></label>
        <label class="field"><span>Shop (optional)</span><input type="text" maxLength={80} autocomplete="off" placeholder="papa johns" value={p.shop} onInput={(e) => p.onShop(e.currentTarget.value)} /></label>
        <button class="key go" type="submit" disabled={!p.q.trim() || busy || p.adding || s.kind === 'off'}>Find</button>
      </form>
      {s.kind === 'searching' && <p class="muted">Searching Uber…</p>}
      <div class={`bk-x${s.kind === 'empty' || s.kind === 'searching' ? '' : ' open'}`} aria-live="polite">
        <div class="xbody"><div>
          {s.kind === 'result' && (() => {
            const groups = s.r.groups ?? [], ready = canAdd(s.r, p.picks)
            const head = <p class="bk-item"><b>{s.r.item.title} — <span class="bk-price">{gbp(shownPrice(s.r, p.picks))}</span></b><span class="muted">{s.r.store}</span></p>
            if (hasExtras(s.r)) return <>{head}<p class="notice">{EXTRAS}</p>{openUber(s.r.storeUrl)}</>
            return (
              <>
                {head}
                {groups.map((g, gi) => (
                  <fieldset class="bk-size" key={g.uuid}>
                    <legend tabIndex={-1} ref={gi === 0 ? p.sizeRef : undefined}>{groups.length === 1 ? 'Size' : g.title}</legend>
                    {!g.options.some((o) => o.uuid === p.picks[g.uuid]) && <p class="muted">Pick a size to add it.</p>}
                    {g.options.map((o) => (
                      <label class="bk-opt" key={o.uuid}><input type="radio" name={`bk-${g.uuid}`} checked={p.picks[g.uuid] === o.uuid} disabled={p.adding} onChange={() => p.onOption(g.uuid, o.uuid)} /><span>{o.title}</span></label>
                    ))}
                  </fieldset>
                ))}
                <div class="ht-ctl">
                  <button class="key-sm" type="button" aria-label="One fewer" disabled={p.adding || p.qty <= 1} onClick={() => p.onQty(p.qty - 1)}>−</button>
                  <span class="ht-set" aria-live="polite">{p.qty}</span>
                  <button class="key-sm" type="button" aria-label="One more" disabled={p.adding || p.qty >= 10} onClick={() => p.onQty(p.qty + 1)}>+</button>
                </div>
                {s.added && (
                  <>
                    <p class="notice bk-added" tabIndex={-1} ref={p.addedRef}>Added {s.added.item}{s.added.option ? ` (${s.added.option})` : ''} ×{s.added.qty}, {gbp(s.added.price)}, to your {s.added.store} basket.</p>
                    <p class="notice">Pay in the Uber app.</p>
                    {openUber(s.r.storeUrl)}
                  </>
                )}
                <button class="key go" type="button" disabled={p.adding || !ready} onClick={p.onAdd}>{p.adding ? 'Adding…' : s.added ? 'Add another' : 'Add to basket'}</button>
              </>
            )
          })()}
          {s.kind === 'choices' && (
            <>
              <p class="notice">Which one?</p>
              {s.choices.map((c) => (
                <div class="row two" key={c.itemUuid}>
                  <span class="grow">{c.title}</span>
                  <span class="bk-price">{gbp(c.price)}</span>
                  <button class="textbtn" type="button" disabled={!!s.loading} aria-label={s.loading === c.itemUuid ? undefined : `Pick ${c.title}`} onClick={() => p.onPick(c)}>{s.loading === c.itemUuid ? 'Loading…' : 'Pick'}</button>
                </div>
              ))}
            </>
          )}
          {s.kind === 'none' && <p class="notice">No match on Uber Eats for {s.q}. Try a shorter name or add the shop.</p>}
          {s.kind === 'closed' && <><p class="notice">{s.store} is closed on Uber right now. Try another shop.</p>{openUber(s.storeUrl)}</>}
          {s.kind === 'soldOut' && <><p class="notice err" role="alert">{s.item} is sold out at {s.store} right now. Nothing was added.</p>{openUber(s.storeUrl)}</>}
          {s.kind === 'rejected' && <><p class="notice err" role="alert">Uber didn't take that. Open in Uber to add it there.</p>{openUber(s.storeUrl)}</>}
          {s.kind === 'extras' && <><p class="notice">{EXTRAS}</p>{openUber(s.storeUrl)}</>}
          {s.kind === 'unsure' && <><p class="notice err" role="alert">Couldn't reach Uber. Check your basket in Uber before adding again.</p>{openUber(s.storeUrl)}</>}
          {s.kind === 'off' && <p class="notice">{OFF}</p>}
          {s.kind === 'error' && s.error === 'expired' && <><p class="notice err" role="alert">{OFF}</p>{retry}</>}
          {s.kind === 'error' && s.error === 'captcha' && <><p class="notice err" role="alert">Uber asked for a robot check. Open Uber on your phone, then try again.</p>{retry}{openUber(s.storeUrl ?? UBER)}</>}
          {s.kind === 'error' && s.error === 'place' && <p class="notice err" role="alert">I need your address first. Ask your setup AI to add your place (HOME_LAT and HOME_LON, or UBER_LAT and UBER_LNG).</p>}
          {s.kind === 'error' && s.error === 'network' && <><p class="notice err" role="alert">Couldn't reach Uber.</p>{retry}</>}
          {s.kind === 'error' && s.error === 'owner' && <p class="notice err" role="alert">Uber only works from your own phone or PC.</p>}
        </div></div>
      </div>
    </div>
  )
}

export function BasketCard() {
  const [ui, setUi] = useState<BasketUi>({ state: { kind: 'empty' }, picks: {}, qty: 1, adding: false })
  const [q, setQ] = useState('')
  const [shop, setShop] = useState('')
  const flow = useRef(basketFlow({ find: api.findBasket, pick: api.pickBasket, add: api.addBasket }, (p) => setUi((u) => ({ ...u, ...p })))).current
  const sizeRef = useRef<HTMLLegendElement>(null), addedRef = useRef<HTMLParagraphElement>(null)
  const s = ui.state, shown = s.kind === 'result' ? `${s.r.item.uuid}:${s.added ? 'added' : 'found'}` : s.kind
  // Focus follows the result: the size legend when sizes appear, the added line once the item is in.
  useEffect(() => {
    if (s.kind !== 'result') return
    if (s.added) addedRef.current?.focus()
    else if (s.r.groups?.length) sizeRef.current?.focus()
  }, [shown])
  return (
    <BasketView {...ui} q={q} shop={shop} sizeRef={sizeRef} addedRef={addedRef}
      onQ={setQ} onShop={setShop}
      onFind={() => { if (q.trim()) void flow.find(q.trim(), shop.trim()) }}
      onPick={(c) => { if (s.kind === 'choices') void flow.pick(c, s.choices, q.trim()) }}
      onOption={(g, o) => setUi((u) => ({ ...u, picks: { ...u.picks, [g]: o } }))}
      onQty={(n) => setUi((u) => ({ ...u, qty: Math.max(1, Math.min(10, n)) }))}
      onAdd={() => { if (s.kind === 'result') void flow.add(s.r, ui.picks, ui.qty) }}
      onRetry={() => void flow.retry()} />
  )
}
