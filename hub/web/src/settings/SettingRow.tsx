// One setting as a row: label, one line under it (hint, saving, saved or what went wrong) and its control.
import { createContext } from 'preact'
import { useContext, useEffect, useRef, useState } from 'preact/hooks'
import { ACCENTS } from '../look'
import { show, valueOf, type Item, type View } from './table'
import type { RowState } from './saver'

export interface RowProps {
  item: Item
  view: View
  state?: RowState
  path?: string // the group name, shown in search results
  onChange: (value: string, delayMs?: number) => void
  onRetry: () => void
  onOpen: (page: string) => void
  onRefused: (text: string) => void // a typed number was refused and this row is already gone
}

// Every half-typed field registers here, so leaving a page or closing Settings saves it without waiting for a blur.
export const Drafts = createContext<Set<() => void>>(new Set())
function useDraft(value: string, commit: (text: string) => void) {
  const all = useContext(Drafts)
  const [draft, setDraft] = useState<string | null>(null)
  const typed = useRef<string | null>(null)
  const now = useRef({ value, commit })
  now.current = { value, commit }
  const set = (t: string | null) => { typed.current = t; setDraft(t) }
  const show = (t: string) => { typed.current = null; setDraft(t) } // a focused box he has not typed in: never sent
  const done = useRef(() => {
    const t = typed.current
    set(null)
    if (t !== null && t !== now.current.value) now.current.commit(t)
  })
  useEffect(() => { const f = done.current; all.add(f); return () => { f(); all.delete(f) } }, [])
  return { draft, set, show, done: done.current }
}

const onEnter = (done: () => void) => (e: KeyboardEvent) => { if (e.key === 'Enter') { e.preventDefault(); done() } }
const Icon = ({ d, size = 20, width = 2.2 }: { d: string; size?: number; width?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} fill="none" stroke="currentColor" stroke-width={width} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d={d} /></svg>
)
export const Chevron = () => <Icon d="M9 5l7 7-7 7" />
const Tick = () => <Icon d="M5 12.5l4.5 4.5L19 7.5" size={16} width={3} />
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

export function Swatches({ value, onPick }: { value: string; onPick: (accent: string) => void }) {
  return (
    <div class="set-swatches" role="group" aria-label="Colour">
      {ACCENTS.map((a) => (
        <button key={a} type="button" aria-label={cap(a)} aria-pressed={value === a} onClick={() => onPick(a)}>
          <i style={{ background: `var(--seed-${a})` }}>{value === a && <Tick />}</i>
        </button>
      ))}
    </div>
  )
}

const TIME_MS = 1500 // a time typed on a keyboard is a valid time after every digit; send only the one he stops at

export function SettingRow(p: RowProps) {
  const { item: i, view } = p
  const value = i.key ? valueOf(i.key, view) : ''
  const [note, setNote] = useState('') // what a typed number out of range was told
  const [setting, setSetting] = useState(false) // the empty fluid limit, opened with Set
  const box = useRef<HTMLInputElement>(null)
  const limit = (v: number) => (v <= i.min! ? `${show(i, String(i.min))} is the lowest.` : v >= i.max! ? `${show(i, String(i.max))} is the highest.` : '')
  const send = (v: string, delay?: number) => { setNote(''); p.onChange(v, delay) }

  const refused = useRef({ text: '', at: 0 })
  const refuse = (t: string) => { setNote(t); refused.current = { text: t, at: Date.now() } }

  const number = useDraft(value, (t) => {
    setSetting(false)
    const bare = t.replace(/[a-z\s]+$/i, '') // after Enter the box shows "2500 ml" and keeps focus, so the unit may still be there
    const n = Number(i.decimal ? bare.replace(',', '.') : bare) // many phone keypads type a comma
    if (t.trim() === '') return
    if (bare === '' || !Number.isFinite(n) || (!i.decimal && !Number.isInteger(n))) { refuse(i.decimal ? 'Not changed: type a number.' : 'Not changed: type a whole number.'); return }
    if (n < i.min! || n > i.max!) { refuse(`Not changed: ${limit(n)}`); return }
    send(String(Math.round(n * 100) / 100))
  })
  const text = useDraft(value, (t) => { if (i.kind === 'text') send(t.trim()); else if (t) send(t, TIME_MS) })

  const atLimit = i.kind === 'stepper' && value !== '' ? limit(Number(value)) : ''
  const step = (by: number) => {
    const next = Math.round(Math.min(i.max!, Math.max(i.min!, Number(value) + by)) * 100) / 100
    if (String(next) !== value) send(String(next), 600)
  }
  const numberInput = (
    <input class="set-num" type="text" inputMode={i.decimal ? 'decimal' : 'numeric'} aria-label={i.label} ref={box}
      value={number.draft ?? (value === '' ? '' : show(i, value))}
      onFocus={(e) => { setNote(''); number.show(value); const el = e.currentTarget; setTimeout(() => el.select?.()) }}
      onInput={(e) => number.set(e.currentTarget.value)} onBlur={() => { number.done(); setSetting(false) }} onKeyDown={onEnter(() => number.done())} />
  )

  // After useDraft's own cleanup, which commits what he typed: leaving the page takes the note with it, so the sheet says it.
  useEffect(() => () => { const r = refused.current; if (Date.now() - r.at < 1500) p.onRefused(`${i.label}: ${r.text}`) }, [])
  useEffect(() => { if (setting) box.current?.focus() }, [setting]) // autofocus works once per page load, so Set asks for it itself

  const s = p.state
  const under = s?.state === 'failed' ? <span class="set-bad" role="alert">{s.text}</span>
    : note || atLimit || i.hint ? <span class="set-hint">{note || atLimit || i.hint}</span> : null

  return (
    <div class="set-row" data-setting={i.id}>
      {/* its own spot above the control: the hint stays and nothing moves under his thumb */}
      {s?.state === 'saved' ? <span class="set-saved set-flag" role="status"><Tick />Saved</span>
        : s?.state === 'saving' && s.slow ? <span class="set-hint set-flag" role="status">Saving…</span> : null}
      <div class="set-top">
        <div class="set-text">
          {p.path && <span class="set-path">{p.path}</span>}
          <span class="set-label">{i.label}</span>
          {under}
        </div>
        {i.kind === 'switch' && (
          <button class="set-switch" type="button" role="switch" aria-checked={value === i.on} aria-label={i.label} onClick={() => send(value === i.on ? i.off! : i.on!)}><span><i /></span></button>
        )}
        {i.kind === 'stepper' && (value !== '' || setting || number.draft !== null ? (
          <div class="set-step">
            {value !== '' && <button type="button" aria-label={`Less: ${i.label}`} aria-disabled={Number(value) <= i.min!} onClick={() => step(-i.step!)}>−</button>}
            {numberInput}
            {value !== '' && <button type="button" aria-label={`More: ${i.label}`} aria-disabled={Number(value) >= i.max!} onClick={() => step(i.step!)}>+</button>}
          </div>
        ) : (
          <div class="set-unset"><span>Not set</span><button class="set-well" type="button" aria-label={`Set ${i.label}`} onClick={() => setSetting(true)}>Set</button></div>
        ))}
        {i.kind === 'time' && (
          <input class="set-well set-time" type="time" aria-label={i.label} value={text.draft ?? value}
            onInput={(e) => text.set(e.currentTarget.value)} onChange={(e) => { text.set(e.currentTarget.value); text.done() }} onBlur={() => text.done()} />
        )}
        {i.kind === 'open' && (
          <button class="set-open" type="button" data-open={i.page} aria-label={`Open ${i.label}`} onClick={() => (i.tool ? window.HubDesk!.openTool!(i.tool) : p.onOpen(i.page!))}>
            {i.id === 'voice_id' && view.voiceName && <span>{view.voiceName}</span>}<Chevron />
          </button>
        )}
        {i.kind === 'extra' && <span class="set-state">{view.settings?.extras?.find((e) => `extra:${e.id}` === i.id)?.on ? 'On' : 'Off'}</span>}
      </div>
      {i.kind === 'text' && (
        <input class="set-well set-name" type="text" maxLength={12} aria-label={i.label} value={text.draft ?? value}
          onInput={(e) => text.set(e.currentTarget.value)} onBlur={() => text.done()} onKeyDown={onEnter(() => text.done())} />
      )}
      {i.kind === 'choice' && (
        <div class="set-choice" role="radiogroup" aria-label={i.label}>
          {i.options!.map(([v, label]) => <button key={v} type="button" role="radio" aria-checked={value === v} onClick={() => send(v)}>{label}</button>)}
        </div>
      )}
      {i.kind === 'swatches' && <Swatches value={value} onPick={(a) => send(a)} />}
      {i.kind === 'stepper' && i.none && value !== '' && <button class="set-remove" type="button" aria-label={`Remove ${i.label}`} onClick={() => send('')}>Remove</button>}
      {s?.state === 'failed' && s.retry && <button class="set-again" type="button" aria-label={`Try again: ${i.label}`} onClick={p.onRetry}>Try again</button>}
    </div>
  )
}
