// Mouth shapes from the letters ElevenLabs timed (the with-timestamps stream), for the desk robot's mouth.
// Eight shapes, cut from the Preston Blair set. Times are ms from the clause start.
export type Viseme = 'mbp' | 'fv' | 'o' | 'u' | 'e' | 'ai' | 'l' | 'rest'
export type Alignment = { characters: string[]; character_start_times_seconds: number[]; character_end_times_seconds: number[] }

const GAP_REST_MS = 120 // a longer silence between words closes the mouth
const MIN_SHAPE_MS = 60 // a shorter shape is not seen (the app polls every 40 ms): the one before it holds
const SHAPE: Record<string, Viseme> = { m: 'mbp', b: 'mbp', p: 'mbp', f: 'fv', v: 'fv', o: 'o', u: 'u', w: 'u', a: 'ai', l: 'l' }
const isLetter = (c: string) => c.toLowerCase() !== c.toUpperCase()
const DIGRAPH: Record<string, Viseme> = { t: 'l', s: 'u', c: 'u' } // th, sh, ch

// One per clause. The alignment comes in several pieces, so the last letter waits for the next piece (th/sh/ch, a silent e)
// and the last shape waits until the next one's start is known (the 60 ms rule).
export function visemeStream(): { push(a: Alignment): [number, Viseme][]; end(): [number, Viseme][] } {
  let out: [number, Viseme][] = []
  let letter: { c: string; ms: number; before: string; vowel: boolean } | null = null // before: the letter ahead of it in the word, '' at a word start; vowel: the word had a vowel before it
  let before = '', vowel = false, skip = false // skip: the h of a digraph
  let gapAt: number | null = null // where the current run of spaces and punctuation began
  let held: [number, Viseme] | null = null, last: Viseme | null = null, lastEnd = 0

  const shape = (ms: number, v: Viseme) => {
    if (held) {
      if (v === held[1] && v !== 'mbp') return
      if (held[1] !== 'mbp' && ms - held[0] < MIN_SHAPE_MS) held = null
      else { out.push(held); last = held[1]; held = null }
    }
    if (v !== last || v === 'mbp') held = [ms, v]
  }
  // next: the character after the waiting letter ('' = a word end)
  const flush = (next: string) => {
    const p = letter
    if (!p) return
    letter = null
    if (next === 'h' && DIGRAPH[p.c]) { skip = true; return shape(p.ms, DIGRAPH[p.c]) }
    if (p.c === 'e' && !next && p.vowel && !'aeio'.includes(p.before)) return // silent e: after a consonant or u, at a word end, never the word's only vowel (me, the)
    shape(p.ms, SHAPE[p.c] ?? 'e')
  }
  const take = () => { const o = out; out = []; return o }

  return {
    push(a) {
      a.characters.forEach((raw, i) => {
        const c = raw.toLowerCase(), ms = Math.round(a.character_start_times_seconds[i] * 1000)
        lastEnd = Math.round(a.character_end_times_seconds[i] * 1000)
        if (!isLetter(c)) { flush(''); before = ''; vowel = false; gapAt ??= ms; return }
        flush(c)
        if (gapAt !== null) { if (ms - gapAt > GAP_REST_MS) shape(gapAt, 'rest'); gapAt = null }
        if (skip) skip = false
        else letter = { c, ms, before, vowel }
        if ('aeiouy'.includes(c)) vowel = true
        before = c
      })
      // the first shape goes out at once, so the mouth moves with the first audio; later ones wait for the 60 ms rule
      if (held && last === null) { out.push(held); last = held[1]; held = null }
      return take()
    },
    end() {
      flush('')
      shape(lastEnd, 'rest')
      if (held) out.push(held)
      held = null
      return take()
    },
  }
}
