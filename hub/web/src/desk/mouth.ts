// The mouth shapes the app times from the real letters (Hub's visemes.ts): lips shut, lip on teeth, o, oo, wide, open, tongue.
export const VISEME_SHAPES = ['mbp', 'fv', 'o', 'u', 'e', 'ai', 'l'] as const
export type Viseme = (typeof VISEME_SHAPES)[number] | 'rest'
export const isViseme = (v: unknown): v is Viseme => v === 'rest' || (VISEME_SHAPES as readonly unknown[]).includes(v)
// With no visemes for this long while she talks, the mouth goes back to following the sound bands.
export const VISEME_QUIET_MS = 1500

// Her voice as three bands (low, mid, high; 0-1 each, about 12 a second from the app) to one of four mouth shapes.
export type Mouth = 'closed' | 'open' | 'wide' | 'round' | (typeof VISEME_SHAPES)[number]
export function mouthFor([l, m, h]: [number, number, number]): Mouth {
  const max = Math.max(l, m, h)
  if (max < 0.05) return 'closed'
  if (h === max) return 'wide' // s, i
  if (l === max && l > 1.3 * m) return 'round' // o, u
  return 'open'
}

// A shape stays at least this long: under one 80 ms piece, so every syllable shows, but a one-frame flicker does not.
export const MOUTH_HOLD_MS = 70
export function holdMouth(): (next: Mouth, now: number) => Mouth {
  let shape: Mouth | null = null, at = 0
  return (next, now) => {
    if (shape === null || (next !== shape && now - at >= MOUTH_HOLD_MS)) { shape = next; at = now }
    return shape
  }
}

// Auto-gain, the way an animator reads a track: loud and quiet sentences both use the whole jaw range, and a dip under a
// quarter of the recent peak closes the mouth (the gap between syllables). jaw is 0-1, the drop of the jaw on this piece.
// The app sends bands when it writes audio, a buffer (about 160 ms) before the sound. Minus the 1-2 frames an animator
// leads the sound by. shortcut: not measured on the Fold; measure with a clap test if the mouth looks early or late.
export const MOUTH_DELAY_MS = 100
export const CLOSE_BELOW = 0.25
export function autoGain(): (b: [number, number, number]) => { mouth: Mouth; jaw: number } {
  let peak = 0.1
  return (b) => {
    const max = Math.max(...b)
    peak = Math.max(max, peak * 0.97, 0.1) // the peak halves in about 1.8 s of quiet; 0.1 floor so hiss is not gained up
    const jaw = Math.min(1, max / peak)
    return { mouth: jaw < CLOSE_BELOW ? 'closed' : mouthFor(b), jaw }
  }
}
