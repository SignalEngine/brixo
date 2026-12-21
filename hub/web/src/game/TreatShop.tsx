import { useRef, useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import { Sheet } from '../ui/Sheet'
import { Field } from '../ui/Fields'
import { play } from './sfx'
import { inflight, type GameSheet } from './sheet'

export function TreatShop(p: { game: GameSheet; onClose: () => void; onChanged: () => void }) {
  const { gold, treats } = p.game
  const [short, setShort] = useState<Record<number, number>>({})
  const [title, setTitle] = useState('')
  const [price, setPrice] = useState('')
  const [err, setErr] = useState<string | null>(null)
  const guard = useRef(inflight())
  const [pending, setPending] = useState<Record<string, boolean>>({})
  const once = async (k: string, f: () => Promise<void>) => { if (guard.current.has(k)) return; setPending((s) => ({ ...s, [k]: true })); try { await guard.current.run(k, f) } finally { setPending((s) => ({ ...s, [k]: false })) } }
  const claim = (id: number) => once(`claim:${id}`, async () => {
    const r = await api.claimTreat(id).catch(() => null)
    if (!r) return
    if (r.ok) { play('shop'); setShort((s) => ({ ...s, [id]: 0 })); p.onChanged() } else setShort((s) => ({ ...s, [id]: r.short }))
  })
  const add = (e: Event) => {
    e.preventDefault(); setErr(null)
    return once('add', async () => {
      try { await api.addTreat(title.trim(), Number(price)); setTitle(''); setPrice(''); p.onChanged() } catch (x) { setErr(x instanceof ApiError && x.detail ? x.detail : 'Could not add that treat') }
    })
  }
  return (
    <Sheet title="Treat shop" onClose={p.onClose}>
      <p class="shop-gold"><span class="cs-cap">Gold</span> <b>{gold}</b></p>
      <ul class="shop-list">
        {treats.map((t) => {
          const need = Math.max(0, t.price - gold), left = short[t.id] ?? need
          return (
            <li key={t.id} class="shop-row">
              <div class="shop-info"><b>{t.title}</b><span class="muted">{t.price} gold</span>
                {need > 0 && <div class="lvbar thin" role="progressbar" aria-label={`${t.title}: gold saved`} aria-valuemin={0} aria-valuemax={t.price} aria-valuenow={Math.min(gold, t.price)}><i style={{ width: `${Math.min(100, (gold / t.price) * 100)}%` }} /></div>}
              </div>
              <button class="key claim" type="button" disabled={need > 0 || !!pending[`claim:${t.id}`]} onClick={() => claim(t.id)}>{need > 0 ? `${left || need} to go` : pending[`claim:${t.id}`] ? 'Claiming…' : 'Claim'}</button>
            </li>
          )
        })}
        {treats.length === 0 && <li class="muted">No treats yet. Add one below.</li>}
      </ul>
      <form class="shop-add" onSubmit={add}>
        <h4 class="card-title">Add a treat</h4>
        <Field label="Name"><input value={title} maxLength={60} required onInput={(e) => setTitle((e.target as HTMLInputElement).value)} /></Field>
        <Field label="Price in gold"><input type="number" inputMode="numeric" min={1} step={1} required value={price} onInput={(e) => setPrice((e.target as HTMLInputElement).value)} /></Field>
        {err && <p class="notice" role="alert">{err}</p>}
        <button class="key go" type="submit" disabled={!!pending.add}>{pending.add ? 'Adding…' : 'Add treat'}</button>
      </form>
    </Sheet>
  )
}
