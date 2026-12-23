// Every shipped extra has a setup entry, and every entry points at a real question key and a real doctor row.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { ROW_FEATURE } from '../src/doctor.js'
import { FEATURES, shippedFeatures } from '../src/features.js'

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')
// The three extras the public copy leaves out (tools/brixo-export/swaps_text.py sets NOT_SHIPPED to them).
export const LEFT_OUT = ['spa', 'cinema', 'laptop']
const SHIPPED = FEATURES.filter((f) => !LEFT_OUT.includes(f))

type Entry = { id: string; does: string; needs: string; keys: string[]; row: string[] | 'none'; why_none?: string; cost: string }
const list = (v: string): string[] | 'none' => (v === 'none' ? 'none' : v.replace(/^\[|\]$/g, '').split(',').map((s) => s.trim()).filter(Boolean))
export function parseExtras(text: string = read('../setup/extras.yaml')): Entry[] {
  return text.split(/^- id: /m).slice(1).map((b) => {
    const f = (k: string) => new RegExp(`^  ${k}: (.*)$`, 'm').exec(b)?.[1]?.trim()
    return { id: b.split('\n')[0]!.trim(), does: f('does') ?? '', needs: f('needs') ?? '', keys: list(f('keys') ?? '') as string[], row: list(f('row') ?? ''), why_none: f('why_none'), cost: f('cost') ?? '' }
  })
}
const questions = read('../setup/questions.yaml').split(/^- key: /m).slice(1).map((b) => ({ key: b.split('\n')[0]!, feature: /^  feature: (\S+)$/m.exec(b)?.[1] }))
const rowNames = new Set([...(read('../src/doctor.ts') + read('../src/envGaps.ts')).matchAll(/(?:name: |check\()'([^']+)'/g)].map((m) => m[1]!))

describe('extras map', () => {
  const entries = parseExtras()
  it('one entry per shipped extra, none for a left-out one', () => {
    expect(entries.map((e) => e.id).sort()).toEqual([...SHIPPED].sort())
    for (const f of LEFT_OUT) expect(entries.find((e) => e.id === f)).toBeUndefined()
  })
  it('in the public copy the computed shipped set is the same list', () => {
    if (shippedFeatures().length === FEATURES.length) return // the owner's Hub ships all of them
    expect([...shippedFeatures()].sort()).toEqual([...SHIPPED].sort())
  })
  it('every entry has its words and a cost', () => {
    for (const e of entries) for (const k of ['does', 'needs', 'cost'] as const) expect(e[k].length, `${e.id}.${k}`).toBeGreaterThan(3)
  })
  it('the keys an entry names are exactly the questions that carry its feature', () => {
    for (const e of entries) {
      const asked = questions.filter((q) => q.feature === e.id).map((q) => q.key).sort()
      expect([...e.keys].sort(), e.id).toEqual(asked)
    }
    for (const q of questions) if (q.feature) expect(SHIPPED, `${q.key} feature`).toContain(q.feature)
  })
  it('every doctor row an entry names exists; none needs a why_none', () => {
    for (const e of entries) {
      if (e.row === 'none') { expect((e.why_none ?? '').length, `${e.id}.why_none`).toBeGreaterThan(10); continue }
      expect(e.row.length, e.id).toBeGreaterThan(0)
      for (const r of e.row) expect(rowNames.has(r), `${e.id} row "${r}"`).toBe(true)
    }
  })
  it('exactly gym, takeaway and music are not ready, and each says why', () => {
    const blocks = read('../setup/extras.yaml').split(/^- id: /m).slice(1)
    const unready = blocks.filter((b) => /^  ready: no$/m.test(b))
    expect(unready.map((b) => b.split('\n')[0]).sort()).toEqual(['gym', 'music', 'takeaway'])
    for (const b of unready) expect(b).toMatch(/^  missing: .{20,}$/m)
  })
  it('the code that hides doctor rows matches extras.yaml', () => {
    const want: Record<string, string[]> = {}
    for (const e of entries) if (e.row !== 'none') for (const r of e.row) (want[r] ??= []).push(e.id)
    expect(Object.fromEntries(Object.entries(ROW_FEATURE).map(([r, f]) => [r, [...f].sort()]))).toEqual(Object.fromEntries(Object.entries(want).map(([r, f]) => [r, f.sort()])))
  })
})
