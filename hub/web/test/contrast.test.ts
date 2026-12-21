import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
// @ts-expect-error plain .mjs script, no types
import { PRESETS, SEEDS, onAccent, presetBlock, ratio, run, whiteAccent } from '../scripts/contrast.mjs'

type Row = { preset: string; body: string; name: string; min: number; ratio: number }
const CSS = readFileSync(new URL('../src/tokens.css', import.meta.url), 'utf8')

describe('token contrast (both bodies, every colour preset)', () => {
  const rows = run() as Row[]
  it('covers both bodies and all eight presets', () => {
    expect(new Set(rows.map((r) => r.body))).toEqual(new Set(['black', 'white']))
    expect(PRESETS).toHaveLength(8)
    expect(new Set(rows.map((r) => r.preset))).toEqual(new Set(PRESETS))
    for (const p of PRESETS) for (const b of ['black', 'white']) expect(rows.filter((r) => r.preset === p && r.body === b).length).toBeGreaterThan(40)
  })
  it('every pair meets its threshold', () => {
    const bad = rows.filter((r) => r.ratio < r.min).map((r) => `${r.preset} ${r.body} ${r.name} ${r.ratio.toFixed(2)} < ${r.min}`)
    expect(bad).toEqual([])
  })
  it('negative control: the maths fails a bad pair and passes black on white', () => {
    expect(ratio('#777777', '#808080')).toBeLessThan(1.5)
    expect(ratio('#000000', '#ffffff')).toBeCloseTo(21, 0)
  })
  it('negative control: a pale seed used raw as the white-body accent would fail', () => {
    expect(ratio(SEEDS.yellow, '#e8e7e2')).toBeLessThan(4.5)
    expect(ratio(whiteAccent(SEEDS.yellow, 'yellow'), '#e8e7e2')).toBeGreaterThanOrEqual(4.5)
  })
})

describe('colour presets in tokens.css', () => {
  it('every preset has a block for both bodies, in both selector forms', () => {
    for (const p of PRESETS) for (const b of ['black', 'white']) {
      expect(CSS, `${p} ${b}`).toContain(`[data-accent='${p}'][data-body='${b}'], [data-accent='${p}'] [data-body='${b}'] {`)
      for (const k of ['accent', 'on-accent', 'badge', 'bezel', 'lcd-fg', 'lcd-muted', 'lcd-off']) expect(presetBlock(p, b)[k], `${p} ${b} --${k}`).toMatch(/^#[0-9a-f]{6}$/)
    }
  })
  it('black body takes the seed; white body takes the derived tone; on-accent is the readable ink', () => {
    for (const p of PRESETS) {
      expect(presetBlock(p, 'black').accent).toBe(SEEDS[p])
      expect(presetBlock(p, 'white').accent).toBe(whiteAccent(SEEDS[p], p))
      for (const b of ['black', 'white']) expect(presetBlock(p, b)['on-accent']).toBe(onAccent(presetBlock(p, b).accent))
      expect(presetBlock(p, 'white').bezel).toBe(SEEDS[p])
    }
    expect(presetBlock('white', 'white').accent).toBe('#151716')
  })
  it('teal, the default with no attribute, matches the base blocks', () => {
    const base = (re: RegExp) => Object.fromEntries([...(CSS.match(re)![1]).matchAll(/--([\w-]+):\s*(#[0-9a-f]{6})\b/g)].map((m) => [m[1], m[2]]))
    const black = base(/:root, \[data-body='black'\] \{([^}]*)\}/), white = base(/:root\[data-body='white'\], \[data-body='white'\] \{([^}]*)\}/)
    for (const k of ['accent', 'on-accent', 'badge', 'bezel']) { expect(presetBlock('teal', 'black')[k]).toBe(black[k]); expect(presetBlock('teal', 'white')[k]).toBe(white[k]) }
  })
  it('a nested black scope inside a white page takes the black tone: the descendant selector matches it, and no white-form selector can', () => {
    // html[data-accent=blue][data-body=white] > .clock[data-body=black]: only `[data-accent] [data-body=black]` applies to the child (it has no data-accent itself).
    for (const p of PRESETS) for (const b of ['black', 'white']) {
      const sel = `[data-accent='${p}'][data-body='${b}'], [data-accent='${p}'] [data-body='${b}']`
      expect(CSS.split(sel).length - 1, `${p} ${b} defined once`).toBe(1)
    }
    const i = CSS.indexOf("[data-accent='blue'][data-body='black']"), j = CSS.indexOf("[data-accent='blue'][data-body='white']")
    expect(presetBlock('blue', 'black').accent).not.toBe(presetBlock('blue', 'white').accent)
    expect(i).toBeGreaterThan(0); expect(j).toBeGreaterThan(i)
  })
  it('every accent-mapped token still follows --accent (nothing hardcodes teal)', () => {
    expect(CSS.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => /2fd4b0|47, 212, 176|#0b6f5e/i.test(l) && !/--seed-|--accent:|--bezel:|--lcd-fg|\[data-accent='teal'\]|--glow|--eye-glow|--lcd-muted|--lcd-off|--accent-rgb/i.test(l))).toEqual([])
  })
})
