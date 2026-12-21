import { useEffect, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { onKitchenChanged } from '../kitchenEvent'
import type { KitchenItem } from '../types'

// What is in the kitchen: Lily suggests meals from this list. Items come from chat ("I've got chicken and wraps") or the box below.
export function KitchenCard() {
  const [items, setItems] = useState<KitchenItem[]>([])
  const [item, setItem] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const load = () => api.kitchen().then(setItems).catch(() => setErr("Couldn't load the kitchen list."))
  useEffect(() => { void load(); return onKitchenChanged(() => void load()) }, [])
  const run = async (job: () => Promise<unknown>) => {
    setErr(null)
    try { await job(); await load() } catch (e) { setErr(e instanceof ApiError && e.detail ? e.detail : 'Could not save. Try again.') }
  }
  return (
    <div class="list">
      <h3>Kitchen</h3>
      {err && <p class="notice err" role="alert">{err}</p>}
      {!items.length && <p class="muted">Nothing listed yet. Add what you have and Brixo will suggest meals from it.</p>}
      {items.map((k) => (
        <div class="row two" key={k.id}>
          <span class="grow"><b>{k.item}</b>{k.qty && <span class="muted">{k.qty}</span>}</span>
          <button class="textbtn danger" type="button" aria-label={`Remove ${k.item}`} onClick={() => void run(() => api.removeKitchen(k.id))}>Remove</button>
        </div>
      ))}
      <form class="exact" onSubmit={(e) => { e.preventDefault(); const t = item.trim(); if (t) void run(async () => { await api.addKitchen(t); setItem('') }) }}>
        <label class="field"><span>Add to kitchen</span><input type="text" value={item} autocomplete="off" onInput={(e) => setItem(e.currentTarget.value)} /></label>
        <button class="key go" type="submit" disabled={!item.trim()}>Add</button>
      </form>
    </div>
  )
}
