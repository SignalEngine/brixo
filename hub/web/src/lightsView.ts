import type { Lamp } from './types'

// The 12 swatches, in order: the same names and values the voice command knows (hub/src/govee.ts COLOURS).
export const SWATCHES: [string, number][] = [
  ['red', 0xff0000], ['orange', 0xff7a00], ['yellow', 0xffd400], ['lime', 0x9dff00], ['green', 0x00c832], ['teal', 0x00b3a4],
  ['cyan', 0x00d5ff], ['blue', 0x0000ff], ['purple', 0x8000ff], ['magenta', 0xff00c8], ['pink', 0xff6fa5], ['white', 0xffffff],
]
export const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`
const WARM = '#ffd9a8', COOL = '#dcebff'

// The row's dot: the read-back colour, the white tint in white mode, null (a hollow ring) when the lamp is off or unreachable.
export function lampDot(l: Lamp): string | null {
  if (!l.on || !l.online) return null
  if (l.kelvin) return l.kelvin < 4000 ? WARM : COOL
  return l.rgb === null ? WARM : hex(l.rgb)
}
// Lit segments of a 10-segment meter for a 0-100 value.
export const segs = (pct: number | null) => Math.max(0, Math.min(10, Math.round((pct ?? 0) / 10)))
// One step of 10, kept inside what the lamp accepts (1 to 100).
export const stepBrightness = (now: number | null, dir: 1 | -1) => Math.max(1, Math.min(100, Math.round((now ?? 50) / 10) * 10 + dir * 10))
export const stepVolume = (now: number, dir: 1 | -1) => Math.max(0, Math.min(100, Math.round(now / 10) * 10 + dir * 10))
