import type { ComponentChildren } from 'preact'
import { useEffect, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { kitchenChanged } from '../kitchenEvent'
import type { ShoppingItem } from '../types'

// The list itself. readOnly (the desk card) leaves out both row buttons; the app passes its add form as children.
export function ShoppingView(p: { items: ShoppingItem[]; err?: string | null; readOnly?: boolean; onBought?: (k: ShoppingItem) => void; onRemove?: (k: ShoppingItem) => void; children?: ComponentChildren }) {
  return (
    <div class="list">
      <h3>Shopping</h3>
      {p.err && <p class="notice err" role="alert">{p.err}</p>}
      {!p.items.length && <p class="muted">Nothing to buy. Add items here or ask Brixo what you need for a dish.</p>}
      {p.items.map((k) => (
        <div class="row two" key={k.id}>
          <span class="grow"><b>{k.item}</b>{k.qty && <span class="muted">{k.qty}</span>}</span>
          {!p.readOnly && <button class="textbtn" type="button" aria-label={`Bought ${k.item}`} onClick={() => p.onBought?.(k)}>Got it</button>}
          {!p.readOnly && <button class="textbtn danger" type="button" aria-label={`Remove ${k.item}`} onClick={() => p.onRemove?.(k)}>Remove</button>}
        </div>
      ))}
      {p.children}
    </div>
  )
}

// What he still needs to buy. Items come from chat ("add milk to shopping", "what do I need for a curry") or the box below; Got it moves one into the kitchen.
export function ShoppingCard() {
  const [items, setItems] = useState<ShoppingItem[]>([])
  const [item, setItem] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = () => api.shopping().then(setItems).catch(() => setErr("Couldn't load the shopping list."))
  useEffect(() => { void load() }, [])
  const run = async (job: () => Promise<unknown>) => {
    setErr(null)
    try { await job(); await load() } catch (e) { setErr(e instanceof ApiError && e.detail ? e.detail : 'Could not save. Try again.') }
  }
  return (
    <ShoppingView items={items} err={err} onBought={(k) => void run(async () => { await api.boughtShopping(k.id); kitchenChanged() })} onRemove={(k) => void run(() => api.removeShopping(k.id))}>
      <form class="exact" onSubmit={(e) => { e.preventDefault(); const t = item.trim(); if (t) void run(async () => { await api.addShopping(t); setItem('') }) }}>
        <label class="field"><span>Add to shopping</span><input type="text" value={item} autocomplete="off" onInput={(e) => setItem(e.currentTarget.value)} /></label>
        <button class="key go" type="submit" disabled={!item.trim()}>Add</button>
      </form>
    </ShoppingView>
  )
}
