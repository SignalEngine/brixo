import { describe, it, expect, vi } from 'vitest'
import type { VNode } from 'preact'
import { PermissionsView, afterAll, afterDelete, newest, allowGate } from '../src/cards/LaptopCard'
import type { AllowData } from '../src/api'

const find = (v: unknown, hit: (n: VNode<any>) => boolean, out: VNode<any>[] = []): VNode<any>[] => {
  if (Array.isArray(v)) v.forEach((c) => find(c, hit, out))
  else if (v && typeof v === 'object') { if (hit(v as VNode<any>)) out.push(v as VNode<any>); find((v as VNode<any>).props?.children, hit, out) }
  return out
}
const text = (v: unknown): string => Array.isArray(v) ? v.map(text).join('') : typeof v === 'string' || typeof v === 'number' ? String(v) : v && typeof v === 'object' ? text((v as VNode<any>).props?.children) : ''
const base: AllowData = { all: false, rules: [{ id: 7, kind: 'button', routine: null, app: 'ms-teams.exe', appName: 'Teams', word: 'send', uses: 3, lastUsed: null }, { id: 8, kind: 'routine', routine: 'mail', app: 'ms-teams.exe', appName: 'Teams', word: 'send', uses: 1, lastUsed: null }], recent: [{ at: '2026-12-17T10:00:00.000Z', routine: 'mail', app: 'ms-teams.exe', appName: 'Teams', element: 'Send', label: 'allowed: Send in Teams' }] }
const view = (data: AllowData = base) => { const onAll = vi.fn(), onDelete = vi.fn(); return { onAll, onDelete, tree: PermissionsView({ data, busy: false, failed: false, onAll, onDelete }) as VNode<any> } }

describe('PermissionsView', () => {
  it('has a labelled switch that flips the setting, and the helper line', () => {
    const { tree, onAll } = view()
    const sw = find(tree, (n) => n.props?.role === 'switch')[0]
    expect(sw.props['aria-checked']).toBe(false); expect(sw.props['aria-labelledby']).toBe('allow-all-label')
    expect(find(tree, (n) => n.props?.id === 'allow-all-label').map(text)).toEqual(['Allow everything'])
    sw.props.onClick(); expect(onAll).toHaveBeenCalledWith(true)
    expect(text(tree)).toContain('Only recorded routines press allowed buttons, and only when every step before ran as recorded. One-off jobs, written routines, money pages and Delete always ask or stop.')
  })
  it('lists each rule in plain words with a named Delete, and the recent presses', () => {
    const { tree, onDelete } = view()
    expect(text(tree)).toContain('Send in Teams'); expect(text(tree)).toContain('Send in Teams, only for mail'); expect(text(tree)).toContain('used 3 times'); expect(text(tree)).toContain('used once')
    const del = find(tree, (n) => n.type === 'button' && String(n.props['aria-label'] ?? '').startsWith('Delete rule'))
    expect(del).toHaveLength(2); del[0].props.onClick(); expect(onDelete).toHaveBeenCalledWith(7)
    expect(text(tree)).toContain('10:00 · Send in Teams · allowed: Send in Teams')
  })
  it('has the card heading', () => {
    expect(find(view().tree, (n) => n.type === 'h3').map(text)).toContain('Computer permissions')
  })
  it('empty, no Telegram: says how to add a rule by voice, and shows no recent heading', () => {
    const t = text(view({ all: false, rules: [], recent: [] }).tree)
    expect(t).toContain('Nothing is allowed in advance. Brixo asks each time. To add a rule, answer: yes, allow this from now on.')
    expect(t).not.toContain('Telegram'); expect(t).not.toContain('Pressed without asking')
  })
  it('empty, Telegram set up: keeps the text that names it', () => {
    expect(text(view({ all: false, rules: [], recent: [], telegram: true }).tree)).toContain('No saved rules. Tap Allow on a Telegram line, or answer "yes, allow this from now on" when Brixo asks.')
  })
  it('after a save worked the screen follows the answer: the switch flips, the rule goes', () => {
    expect(afterAll(base, true).all).toBe(true)
    expect(afterDelete(base, 7).rules.map((r) => r.id)).toEqual([8])
  })
  it('a failed save shows the error line', () => {
    expect(text(PermissionsView({ data: base, busy: false, failed: true, onAll: vi.fn(), onDelete: vi.fn() }) as VNode<any>)).toContain('Could not save that.')
  })
  it('R2-F13: only the newest request may set state; a late older answer is dropped', () => {
    const next = newest()
    const readA = next(), save = next(), readB = next()
    expect([readA(), save(), readB()]).toEqual([false, false, true]) // the read that started before the save, and the save's own token once a newer read began, are stale
    const lone = newest()(); expect(lone()).toBe(true)
  })
  it('R3-D: a read never discards a save, and a read that was out across a save is dropped', () => {
    const g = allowGate()
    const writing = g.write()           // a save starts
    const focusRead = g.read()          // the focus refresh starts while it is out
    writing()                           // the save fails or finishes
    expect(focusRead()).toBe(false)     // that read may hold the old list: dropped, and nothing about the save was tied to it
    expect(g.read()()).toBe(true)       // a read started after the save counts
    const old = g.read(), young = g.read()
    expect(old()).toBe(false); expect(young()).toBe(true) // newest read wins
  })
})
