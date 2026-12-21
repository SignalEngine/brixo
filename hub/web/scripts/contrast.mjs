// WCAG contrast of the token pairs in src/tokens.css: both bodies x every colour preset. Exit 1 if any pair is under its threshold.
// Run: node scripts/contrast.mjs   (the colour-gate and contrast tests import `run`.)
// Also holds the colour maths that derives each preset's white-body tone (`whiteAccent`); tokens.css carries the result as a literal and a test checks they agree.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const CSS = readFileSync(fileURLToPath(new URL('../src/tokens.css', import.meta.url)), 'utf8')
const vars = (body) => Object.fromEntries([...body.matchAll(/--([\w-]+):\s*(#[0-9a-fA-F]{6})\b/g)].map((x) => [x[1], x[2]]))
const block = (re) => { const m = CSS.match(re); if (!m) throw new Error(`no block ${re}`); return vars(m[1]) }
const BODIES = {
  black: block(/:root, \[data-body='black'\] \{([^}]*)\}/),
  white: block(/:root\[data-body='white'\], \[data-body='white'\] \{([^}]*)\}/),
}
export const PRESETS = ['teal', 'blue', 'purple', 'pink', 'lime', 'red', 'yellow', 'white']
export const SEEDS = Object.fromEntries(PRESETS.map((n) => [n, block(new RegExp(`:root \\{([^}]*--seed-${n}:[^}]*)\\}`))[`seed-${n}`]]))
// A preset's tokens for one body, over that body's base. The block is `[data-accent='x'] [data-body='b']` (a scope inside the page) plus `[data-accent='x'][data-body='b']` (the page itself).
export const presetBlock = (name, body) => block(new RegExp(`\\[data-accent='${name}'\\]\\[data-body='${body}'\\], \\[data-accent='${name}'\\] \\[data-body='${body}'\\] \\{([^}]*)\\}`))
const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const hex = (c) => '#' + c.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')
const mix = (a, b, pct) => hex(rgb(a).map((v, i) => v * pct + rgb(b)[i] * (1 - pct))) // pct of a over b (color-mix in srgb)
const lum = (h) => { const [r, g, b] = rgb(h).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }); return 0.2126 * r + 0.7152 * g + 0.0722 * b }
export const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }

// ---- OKLCH: derive a preset's white-body tone (R-11) ----
const lin = (v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4 }
const unlin = (v) => 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055)
const toOklch = (h) => {
  const [r, g, b] = rgb(h).map(lin)
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b), m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b), s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b)
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s
  return { L, C: Math.hypot(A, B), h: Math.atan2(B, A) }
}
const fromOklch = ({ L, C, h }) => { // null when outside sRGB
  const A = C * Math.cos(h), B = C * Math.sin(h)
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3, m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3, s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3
  const c = [4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s]
  if (c.some((v) => v < -1e-4 || v > 1 + 1e-4)) return null
  return hex(c.map((v) => unlin(Math.min(1, Math.max(0, v)))))
}
const inGamut = ({ L, C, h }) => { for (let c = C; c >= 0; c -= 0.002) { const x = fromOklch({ L, C: c, h }); if (x) return x } return fromOklch({ L, C: 0, h }) } // keep the hue, clamp chroma
export const WHITE_BG = ['#e8e7e2', '#f6f5f0'] // ground and card of the white body
const WHITE_SLAB = '#fbfaf7'
export const ACCENT_TINT = 0.12 // the accent's wash behind tabs and done rows (tokens.css: --tab-pictures-bg, --done-bg, --chk-bg-done)
// Step lightness down by 0.01 until the tone reads 4.5:1 on both white-body surfaces AND on its own wash over the slab. Under L .35, or for the white preset, fall back to the ink tone.
export function whiteAccent(seed, preset) {
  const INK = '#151716'
  if (preset === 'white') return INK
  const { L, C, h } = toOklch(seed)
  for (let l = L; l >= 0.35; l -= 0.01) { const x = inGamut({ L: l, C, h }); if ([...WHITE_BG, mix(x, WHITE_SLAB, ACCENT_TINT)].every((b) => ratio(x, b) >= 4.5)) return x }
  return INK
}
// Text on an accent fill: whichever of the two inks reads better.
export const onAccent = (accent) => (ratio('#04140f', accent) >= ratio('#ffffff', accent) ? '#04140f' : '#ffffff')
export const lcdMuted = (seed) => mix('#ffffff', seed, 0.4) // a lighter tint of the face colour for secondary text on the black screen
export const lcdOff = (seed) => mix(seed, '#070a09', 0.15) // the unlit LCD segment
const TABS = { pictures: 'accent', people: 'work', book: 'good', amber: 'warn', chapters: 'blue' }
const SCREEN = '#070a09'

export function run() {
  const rows = []
  for (const preset of PRESETS) for (const [body, base] of Object.entries(BODIES)) {
    const t = { ...base, ...presetBlock(preset, body) }
    const add = (name, fg, bg, min) => rows.push({ preset, body, name, fg, bg, min, ratio: ratio(fg, bg) })
    for (const bgName of ['ground', 'slab', 'card']) {
      for (const k of ['ink', 'dim', 'accent', 'good', 'warn', 'bad', 'work', 'blue']) add(`${k} on ${bgName}`, t[k], t[bgName], 4.5)
      for (const [tab, k] of Object.entries(TABS)) add(`tab-${tab} on ${bgName}`, t[k], t[bgName], 4.5)
    }
    for (const [tab, k] of Object.entries(TABS)) {
      const tint = mix(t[k], t.slab, k === 'accent' ? ACCENT_TINT : 0.14)
      add(`tab-${tab} on its own 14% tint`, t[k], tint, 4.5)
      add(`tab-ink on tab-${tab}`, t['on-accent'], t[k], 4.5)
    }
    add('on-accent on badge', t['on-accent'], t.badge, 4.5)
    add('lcd-fg on screen', t['lcd-fg'], SCREEN, 4.5)
    // Players and alerts (--p1 is the accent, --p2 and --alert are fixed): apart from each other, and readable on the always-black LCD.
    add('p1 vs p2 (players)', t['lcd-fg'], t.p2, 1.5)
    add('alert vs p1 (alert beside the accent)', t.alert, t['lcd-fg'], 1.5)
    add('alert vs p2 (alert beside player two)', t.alert, t.p2, 1.5)
    add('alert on screen', t.alert, SCREEN, 4.5)
    for (const k of ['lcd-fg', 'p2']) add(`${k === 'lcd-fg' ? 'p1' : k} on screen`, t[k], SCREEN, 3)
    add('lcd-muted on screen', t['lcd-muted'], SCREEN, 4.5)
    for (const bgName of ['ground', 'slab']) add(`edge on ${bgName}`, t.edge, t[bgName], 3)
    add('accent on ground (outlines)', t.accent, t.ground, 3)
    add('ink on done panel (accent wash on slab)', t.ink, mix(t.accent, t.slab, ACCENT_TINT), 4.5)
    add('dim on done panel', t.dim, mix(t.accent, t.slab, ACCENT_TINT), 4.5)
    add('ru-accent (warn) on slab', t.warn, t.slab, 4.5)
    add('ru-go ink on accent', t['on-accent'], t.accent, 4.5)
    add('ink on screen (clock bezel panel)', BODIES.black.ink, SCREEN, 4.5) // the panel is black in both bodies, so it reads the black ink
    // Colour sheet: the chosen swatch's ring is ink; the swatch itself is the seed, outlined in --edge so a pale seed on a pale body still shows.
    add('swatch ring (ink) on card', t.ink, t.card, 3)
    add('swatch (fill, or its edge outline) on card', ratio(SEEDS[preset], t.card) >= 1.5 ? SEEDS[preset] : t.edge, t.card, 1.5)
  }
  return rows
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rows = run(); let bad = 0
  for (const r of rows) { const ok = r.ratio >= r.min; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${r.preset.padEnd(6)} ${r.body.padEnd(5)} ${r.name.padEnd(42)} ${r.fg} on ${r.bg}  ${r.ratio.toFixed(2)} (min ${r.min})`) }
  console.log(`${rows.length} pairs, ${bad} failing`)
  process.exit(bad ? 1 : 0)
}
