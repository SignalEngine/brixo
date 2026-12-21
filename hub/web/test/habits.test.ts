import { describe, it, expect } from 'vitest'
import { h } from 'preact'
import type { VNode } from 'preact'
import { Habits } from '../src/cards/Habits'
import type { LogEntry } from '../src/types'

function text(v: unknown): string {
  if (v == null || typeof v === 'boolean') return ''
  if (Array.isArray(v)) return v.map(text).join(' ')
  if (typeof v !== 'object') return String(v)
  const n = v as VNode<any>
  if (n.type === 'button' || (typeof n.type === 'function' && n.type.name === 'MoreMenu')) return ''
  if (typeof n.type === 'function') return text((n.type as (p: unknown) => unknown)(n.props))
  return text(n.props?.children)
}
const log = (name: string, value: number | null, unit: string | null) => ({ id: 1, kind: 'metric', side: 'life', name, value, unit, raw: name, at: '2026-11-01T09:48:14.608Z' }) as unknown as LogEntry
const render = (e: LogEntry) => text(h(Habits as any, { entries: [e], onRemove: () => {}, onEdit: () => {} }))

describe('Habits list', () => {
  it('energy reads as a word, not a level number', () => {
    const t = render(log('energy', 3, 'level'))
    expect(t).toContain('Logged today')
    expect(t).toContain('Energy')
    expect(t).toContain('High')
    expect(t).not.toContain('level')
  })
  it('other measurements keep their unit, a bare habit has no amount', () => {
    expect(render(log('nap', 66, 'min'))).toContain('Nap')
    expect(render(log('nap', 66, 'min'))).toContain('66 min')
    expect(render(log('stretch', null, null))).toContain('Stretch')
  })
})
