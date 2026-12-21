import type { ComponentChildren } from 'preact'

export function Field(p: { label: string; hint?: string; children: ComponentChildren }) {
  return <label class="field"><span>{p.label}</span>{p.children}{p.hint && <small>{p.hint}</small>}</label>
}

// Client / Own / Life
export type Where = 'client' | 'own' | 'life'
const WHERE: { id: Where; label: string }[] = [{ id: 'client', label: 'Client' }, { id: 'own', label: 'Own' }, { id: 'life', label: 'Life' }]

export function WhereControl(p: { value: Where; onChange: (w: Where) => void }) {
  return (
    <div class="field">
      <span id="where-label">Goes to</span>
      <div class="segc" role="radiogroup" aria-labelledby="where-label">
        {WHERE.map((w) => (
          <button key={w.id} type="button" role="radio" aria-checked={p.value === w.id} onClick={() => p.onChange(w.id)}>{w.label}</button>
        ))}
      </div>
    </div>
  )
}

// Work / Life, for things that have a side but no lane (ideas, links).
export function SideControl(p: { value: 'work' | 'life'; onChange: (s: 'work' | 'life') => void }) {
  return (
    <div class="field">
      <span id="side-label">Goes to</span>
      <div class="segc" role="radiogroup" aria-labelledby="side-label">
        {(['work', 'life'] as const).map((s) => (
          <button key={s} type="button" role="radio" aria-checked={p.value === s} onClick={() => p.onChange(s)}>{s === 'work' ? 'Work' : 'Life'}</button>
        ))}
      </div>
    </div>
  )
}

export const whereToTask = (w: Where): { side: 'work' | 'life'; lane: 'client' | 'own' | null } =>
  w === 'life' ? { side: 'life', lane: null } : { side: 'work', lane: w }

export const taskWhere = (t: { side: 'work' | 'life'; lane: 'client' | 'own' | null }): Where => (t.side === 'life' ? 'life' : t.lane ?? 'client')

export const numOrUndef = (s: string): number | undefined => (s.trim() === '' || Number.isNaN(Number(s)) ? undefined : Number(s))
