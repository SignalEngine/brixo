import { readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { PARTICLES } from '../src/desk/DeskScreen'
import { dotsBox } from '../src/desk/dots'

const dir = new URL('../src/desk/', import.meta.url)
const css = readFileSync(new URL('desk.css', dir), 'utf8')
// every @media (prefers-reduced-motion: reduce) { ... } block, braces matched
function reducedBlocks(): string[] {
  const out: string[] = []
  const re = /@media \(prefers-reduced-motion: reduce\)\s*\{/g
  for (let m = re.exec(css); m; m = re.exec(css)) {
    let depth = 1, i = re.lastIndex
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++ }
    out.push(css.slice(re.lastIndex, i - 1))
  }
  return out
}

// The two named exceptions: Edge Spot's flash clock, and the emotion director's loop (brain decision 5, 2026-11-30).
const PER_FRAME = ['edgeLoop.ts', 'emotionLoop.ts']

describe('desk.css perf and motion rules (face-design/SPEC.md section 9)', () => {
  it('has a reduced-motion block', () => { expect(reducedBlocks().length).toBeGreaterThan(0) })
  it('under reduced motion no transition moves anything: only opacity fades and the mouth rect', () => {
    for (const block of reducedBlocks()) {
      const transitions = [...block.matchAll(/transition:\s*([^;}]+)/g)].map((m) => m[1].trim())
      expect(transitions.length).toBeGreaterThan(0)
      for (const t of transitions) expect(t, t).toMatch(/^(none|opacity \d+ms [a-z-]+)( !important)?$/)
      expect(block).not.toMatch(/transition[^;}]*transform/)
    }
  })
  it('the reduced-motion block switches the breathing loop and the blink off', () => {
    expect(reducedBlocks().join('\n')).toMatch(/\.desk-breath[^{]*\{[^}]*animation: none/)
  })
  it('never transitions a filter, a shadow or a gradient', () => {
    for (const t of [...css.matchAll(/transition:\s*([^;}]+)/g)].map((m) => m[1])) expect(t, t).not.toMatch(/filter|box-shadow|background-image/)
  })
  it('no canvas and no per-frame JS in the desk code', () => {
    for (const f of readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && !PER_FRAME.includes(n))) {
      const src = readFileSync(new URL(f, dir), 'utf8')
      expect(src, f).not.toMatch(/requestAnimationFrame|<canvas|getContext\(/)
    }
  })
  it.each(PER_FRAME)('%s starts a frame loop and can cancel it', (f) => {
    const src = readFileSync(new URL(f, dir), 'utf8')
    expect(src).toContain('requestAnimationFrame')
    expect(src).toContain('cancelAnimationFrame')
  })
  it('edgeLoop.ts and the emotion loop are the only files in src/desk/ that run per frame', () => {
    const users = readdirSync(dir).filter((n) => /\.tsx?$/.test(n) && /requestAnimationFrame/.test(readFileSync(new URL(n, dir), 'utf8')))
    expect(users.sort()).toEqual([...PER_FRAME].sort())
  })
  it('will-change is on particles only', () => {
    const uses = [...css.matchAll(/([^{}]+)\{[^}]*will-change/g)].map((m) => m[1].trim())
    expect(uses.length).toBeGreaterThan(0)
    for (const sel of uses) expect(sel).toMatch(/^\.desk-p\b/)
  })
})

// The Fold's inner screen is portrait: its edge is 50 vmin from the centre. 44 leaves room for the glow and the gaze parallax.
describe('particles stay on a portrait screen', () => {
  const EDGE = 44
  // x moves (vmin) in the first and last stop of a keyframes block
  function endsOf(name: string): number[] {
    const at = css.indexOf(`@keyframes ${name} {`)
    if (at < 0) throw new Error(`no keyframes ${name}`)
    let depth = 1, i = at + `@keyframes ${name} {`.length
    const from = i
    while (depth && i < css.length) { if (css[i] === '{') depth++; else if (css[i] === '}') depth--; i++ }
    const xs: number[] = []
    for (const [, sel, body] of css.slice(from, i - 1).matchAll(/([^{}]+)\{([^}]*)\}/g)) {
      if (!/\b(0%|100%|from|to)/.test(sel)) continue
      for (const m of body.matchAll(/translate(?:X)?\(calc\((-?[\d.]+) \* var\(--u\)\)/g)) xs.push(Number(m[1]))
    }
    return xs
  }
  // particle class -> the x moves of every animation a rule gives it
  const moves = new Map<string, number[]>()
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^}]*animation:[^}]*)\}/g)) {
    const names = [...body.matchAll(/desk-p-[a-z]+/g)].map((m) => m[0])
    for (const [, cls] of sel.matchAll(/\.desk-p\.([a-z0-9]+)/g)) moves.set(cls, [...(moves.get(cls) ?? []), ...names.flatMap(endsOf)])
  }
  it('reads the moves from the CSS (the Z drifts 2 left to 2 right)', () => { expect(moves.get('z')).toEqual([-2, 2]) })
  // A group draws one shape (a trail of dots, rising Z's, "..."): it is moved in as one piece. x as designed in face-design/SPEC.md section 8.
  const GROUPS: Record<string, number[]> = { dot: [-44, -50, -57], z: [43, 46, 49], puff: [36, 38, 30] }
  const xsOf = (cls: string) => PARTICLES.filter(([c]) => c.split(' ')[0] === cls).map(([, , x]) => x)
  it.each(Object.entries(GROUPS))('the %s group is shifted as one piece: same order, same spacing, no two at one x', (cls, designed) => {
    const xs = xsOf(cls)
    expect(xs).toHaveLength(designed.length)
    const shifts = xs.map((x, i) => +(x - designed[i]).toFixed(3))
    expect(new Set(shifts).size, `${cls} is at ${xs}, designed ${designed}: shifts ${shifts}`).toBe(1)
    expect(new Set(xs).size).toBe(xs.length) // the keyframe moves are per class, so start and end x stay distinct too
  })
  // Cheeky, not cute (2026-11-30): no hearts, no stars round the head, no music notes, no confetti.
  it.each(['heart', 'star', 'star2', 'note', 'confetti', 'glint', 'udot'])('the %s particle is gone: no PARTICLES row and no CSS rule that shows it', (cls) => {
    expect(PARTICLES.map(([c]) => c.split(' ')[0])).not.toContain(cls)
    expect(css).not.toMatch(new RegExp(`\\.desk-p\\.${cls}\\b`))
    expect(css).not.toMatch(new RegExp(`desk-p-${cls === 'heart' ? 'float' : cls}\\b`))
  })
  it('the heart, note and confetti symbols are gone; the star symbol stays for Edge Spot', () => {
    const tsx = readFileSync(new URL('DeskScreen.tsx', dir), 'utf8')
    for (const sym of ['heart', 'note', 'bit']) expect(tsx, sym).not.toContain(`desk-s-${sym}`)
    expect(tsx).toContain('id="desk-s-star"')
  })
  it('every class with more than one particle is a known group or the stars', () => {
    const many = [...new Set(PARTICLES.map(([c]) => c.split(' ')[0]))].filter((c) => xsOf(c).length > 1)
    expect(many.sort()).toEqual(Object.keys(GROUPS).sort())
  })
  it('no particle is over 44 vmin from the centre, at rest, at the start or at the end of its motion', () => {
    for (const [cls, , x, , w] of PARTICLES) {
      const dx = moves.get(cls.split(' ')[0])
      expect(dx, `${cls} has an animation rule`).toBeDefined()
      for (const d of [0, ...dx!]) {
        expect(x + d, `${cls} at x=${x}: left edge, move ${d}`).toBeGreaterThanOrEqual(-EDGE)
        expect(x + w + d, `${cls} at x=${x} w=${w}: right edge, move ${d}`).toBeLessThanOrEqual(EDGE)
      }
    }
  })
})

// The salute (plan 2026-11-15): a flat hand comes up to the brow and holds, the head nods once. Its own particle, so the wave's hand is untouched.
describe('the salute move', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const body = (sel: string) => { const i = bare.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return bare.slice(i + sel.length, bare.indexOf('}', i)) }
  // a keyframes block, braces matched
  const frames = (name: string) => {
    const at = bare.indexOf(`@keyframes ${name} {`)
    expect(at, name).toBeGreaterThan(-1)
    let depth = 1, i = at + `@keyframes ${name} {`.length
    while (depth && i < bare.length) { if (bare[i] === '{') depth++; else if (bare[i] === '}') depth--; i++ }
    return bare.slice(at, i)
  }
  it('the hand shows only in the salute, for 1600 ms, with the held pose as its static transform', () => {
    const hand = body('.desk[data-move="salute"] .desk-p.salute')
    expect(hand).toContain('display: block;')
    expect(hand).toContain('transform: rotate(-12deg);')
    expect(hand).toContain('animation: desk-p-salute 1600ms both;')
    expect(bare.replace(/\.desk\[data-move="salute"\] \.desk-p\.salute \{[^}]*\}/g, '')).not.toMatch(/\.desk-p\.salute[^{]*\{[^}]*display: block/)
  })
  it('the hand never moves sideways: translateY and rotate only, held at -12deg', () => {
    const k = frames('desk-p-salute')
    expect(k).toContain('30%, 80% { opacity: 1; transform: translateY(0) rotate(-12deg) scale(1);')
    expect(k).not.toMatch(/translateX|translate\(/)
  })
  it('the salute has no stars to hide: the proud look floats none, so nothing sits on the hand', () => {
    expect(PARTICLES.map(([c]) => c.split(' ')[0])).not.toContain('star')
    expect(bare).not.toContain('.desk-p.star')
    expect(bare).not.toContain('.desk[data-mood="proud"] .desk-p')
    expect(bare).not.toContain('.desk[data-mood="excited"] .desk-p')
    expect(bare).not.toContain('.desk[data-mood="happy"] .desk-p')
  })
  it('the nod replaces the breathing for the move, by a rule that comes after the breathing rule', () => {
    const breathe = bare.indexOf('.desk.breathing .desk-breath {'), nod = bare.indexOf('.desk[data-move="salute"] .desk-breath {')
    expect(breathe).toBeGreaterThan(-1)
    expect(nod).toBeGreaterThan(breathe) // same specificity: the later rule wins
    expect(body('.desk[data-move="salute"] .desk-breath')).toContain('animation: desk-salute-nod 1600ms both;')
    expect(frames('desk-salute-nod')).toContain('35%, 45% { transform: translateY(calc(3 * var(--u)));')
  })
  it('reduced motion: the hand is shown in its held pose', () => {
    expect(reducedBlocks().join('\n')).toMatch(/\.desk\[data-move="salute"\] \.desk-p\.salute \{ opacity: 1; \}/)
  })
})

describe('card exit fade', () => {
  it('a leaving card and leaving dots fade out over 200 ms, opacity only', () => {
    expect(css).toMatch(/@keyframes desk-card-out \{ to \{ opacity: 0; \} \}/)
    expect(css).toMatch(/\.desk-card\[data-leaving\] \{[^}]*animation: desk-card-out 200ms /)
    expect(css).toMatch(/\.desk-card-dots\[data-leaving\] \{[^}]*animation: desk-card-out 200ms /)
  })
})

// Emotion idle moves (plan 2026-11-14): a talk, a mood or a card that starts mid-move wins at once, so every rule is scoped.
describe('emotion idle moves are scoped to the calm idle face', () => {
  const MOVES = ['wink', 'hum', 'daydream', 'sigh', 'doze']
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '') // comments sit in front of a selector
  const rules = [...bare.matchAll(/([^{}]+)\{[^}]*\}/g)].flatMap((m) => m[1].split(',').map((s) => s.trim())).filter((sel) => MOVES.some((mv) => new RegExp(`\\.${mv}\\b`).test(sel)))
  it.each(['wink', 'hum', 'daydream', 'sigh'])('%s has a rule', (mv) => { expect(rules.some((sel) => new RegExp(`\\.${mv}\\b`).test(sel))).toBe(true) })
  it('the old greet hop is gone: the director greets (brain decision 10)', () => { expect(bare).not.toMatch(/\.greet\b|desk-greet/) })
  it('every selector carries the idle face, no card and no mood', () => {
    for (const sel of rules) {
      expect(sel, sel).toMatch(/^\.desk\[data-face=["']idle["']\]/)
      expect(sel, sel).toContain(':not([data-card])')
      expect(sel, sel).toContain(':not([data-mood])')
    }
  })
  it('puffs are in the page but invisible until their move; the hum floats no notes', () => {
    expect(css).toMatch(/\.desk-p\.puff \{[^}]*display: block;[^}]*opacity: 0;/)
    expect(rules.filter((sel) => sel.includes('.desk-p.note'))).toEqual([])
    expect(rules.filter((sel) => sel.includes('.desk-p.puff')).every((sel) => /\.daydream\b/.test(sel))).toBe(true)
  })
  it('the new moves never touch the mouth', () => {
    for (const m of bare.matchAll(/([^{}]+)\{([^}]*)\}/g)) if (MOVES.some((mv) => new RegExp(`\\.${mv}\\b`).test(m[1]))) expect(m[2], m[1]).not.toMatch(/--sd|--mo|--ro|desk-talk|desk-smile/)
  })
})

describe('desk.css viseme shapes (2026-11-14)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return css.slice(i, css.indexOf('}', i)) }
  const SHAPES: Record<string, string> = {
    mbp: 'x: -10px; y: -1px; width: 20px; height: 2px; rx: 1px;', fv: 'x: -9px; y: -1.5px; width: 18px; height: 3px; rx: 1.5px;',
    o: 'x: -6px; y: -6.5px; width: 12px; height: 13px; rx: 6px;', u: 'x: -4px; y: -4.5px; width: 8px; height: 9px; rx: 4px;',
    e: 'x: -15px; y: -3px; width: 30px; height: 6px; rx: 3px;', ai: 'x: -11px; y: -6px; width: 22px; height: 12px; rx: 5px;',
    l: 'x: -9px; y: -4px; width: 18px; height: 8px; rx: 4px;',
  }
  const GLOW: Record<string, string> = { mbp: 'scale(.9, .3)', fv: 'scale(.85, .4)', o: 'scale(.5, 1)', u: 'scale(.4, .8)', e: 'scale(1, .7)', ai: 'scale(.85, .9)', l: 'scale(.7, .8)' }
  const BOB: Record<string, string> = { mbp: '0', fv: '-.2', o: '.3', u: '.3', e: '-.9', ai: '-.5', l: '-.4' }
  it('the open mouth has a size in every state, not under one mood only', () => {
    expect(css).toMatch(/\n\.desk-talk \{ left: [^}]*width: calc\(32 \* var\(--u\)\); height: calc\(14 \* var\(--u\)\);/)
  })
  it('each shape has its rect, glow and bob from the plan table', () => {
    for (const s of Object.keys(SHAPES)) {
      expect(rule(`.desk[data-mouth="${s}"] .desk-talk rect`), s).toContain(SHAPES[s])
      expect(rule(`.desk[data-mouth="${s}"] .desk-mglow`), s).toContain(`transform: ${GLOW[s]};`)
      expect(rule(`.desk[data-face="talking"][data-mouth="${s}"]`), s).toContain(`--bob: ${BOB[s]};`)
    }
  })
  it('closed lips and fv take no jaw; o and u stay round (jaw clamped .85-1.1); the jaw rules come after the general one', () => {
    const general = css.indexOf('.desk[data-face="talking"][data-mouth] .desk-talk rect {')
    const flat = css.indexOf('.desk[data-face="talking"][data-mouth="mbp"] .desk-talk rect, .desk[data-face="talking"][data-mouth="fv"] .desk-talk rect {')
    const round = css.indexOf('.desk[data-face="talking"][data-mouth="o"] .desk-talk rect, .desk[data-face="talking"][data-mouth="u"] .desk-talk rect {')
    expect(general).toBeGreaterThan(-1); expect(flat).toBeGreaterThan(general); expect(round).toBeGreaterThan(general)
    expect(css.slice(flat, css.indexOf('}', flat))).toContain('transform: scaleY(1);')
    expect(css.slice(round, css.indexOf('}', round))).toContain('transform: scaleY(clamp(.85, calc(.55 + var(--jaw, .7) * .65), 1.1));')
  })
})

// K-VRC upgrades (plan 2026-11-15): snap + overshoot, a tilt per mood, symbol eyes, teeth, the comedy freeze.
describe('desk.css K-VRC face (2026-11-15)', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const body = (sel: string) => { const i = bare.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return bare.slice(i + sel.length, bare.indexOf('}', i)) }
  const IDLE = '.desk[data-face="idle"]:not([data-mood]):not([data-card])'
  it('snap: 120 ms with the overshoot curve', () => {
    expect(body('.desk.snap')).toContain('--t: 120ms;')
    expect(body('.desk.snap')).toContain('--e: cubic-bezier(.3, 1.6, .5, 1);')
  })
  it('the squash uses the scale property (the bob owns transform), 260 ms, and skips the thinking face, sorry and worried', () => {
    const at = bare.indexOf('@keyframes desk-squash {')
    expect(at).toBeGreaterThan(-1)
    const frames = bare.slice(at, bare.indexOf('\n', at))
    expect(frames).toContain('30% { scale: 1.08 .9; }')
    expect(frames).not.toContain('transform')
    expect(body(".desk.snap:not([data-face='thinking']):not([data-mood='sorry']):not([data-mood='worried']) .desk-eyes")).toContain('animation: desk-squash 260ms ease-out;')
  })
  it('reduced motion still stops every animation on the eyes (the squash) and every morph', () => {
    const block = reducedBlocks().join('\n')
    expect(block).toMatch(/\.desk \.desk-eyes[^{]*\{ animation: none !important; \}/)
    expect(block).toMatch(/\.desk \.desk-head, \.desk \.desk-eyes,[^{]*\{ transition: none; \}/)
  })
  const TILT: Record<string, string> = { happy: '3deg', proud: '-2deg', excited: '4deg', thinking: '-3deg', curious: '-5deg', sorry: '-4deg', worried: '3deg', sleepy: '4deg',
    really: '3deg', dead: '7deg' }
  it.each(Object.entries(TILT))('%s tilts the head %s', (mood, tilt) => { expect(body(`.desk[data-mood="${mood}"]${mood === 'sleepy' ? ':not([data-emo])' : ''}`)).toContain(`--tilt: ${tilt};`) })
  it.each(['surprised'])('%s stays straight', (mood) => { expect(body(`.desk[data-mood="${mood}"]`)).not.toContain('--tilt') })
  it('the wiggle lands on the mood tilt, not on 0', () => {
    expect(bare).toContain('82.5%, 100% { transform: translateY(0) scaleY(1) rotate(var(--tilt)); }')
  })
  it('symbol eyes: lit like the eyes, a thicker hum dash, no fade, the smile glow', () => {
    expect(body('.g-joy, .g-hum, .g-dead')).toContain('stroke: var(--eye);')
    expect(body('\n.g-hum')).toContain('stroke-width: 3.2;') // the rule of its own, not the hum move's
    const swap = body('.desk .desk-glyph :is(.g-joy, .g-hum, .g-dead)')
    expect(swap).toContain('transition: none;')
    expect(swap).toContain('filter: drop-shadow(0 0 calc(1.6 * var(--u)) rgba(var(--glowc), .55));')
  })
  it.each([['joy', 'g-joy', '.desk.joy'], ['ko', 'g-dead', '.desk.ko'], ['hum', 'g-hum', `${IDLE}.hum`]])('%s hides ball, lids and bloom and shows %s', (_n, glyph, at) => {
    const flat = bare.replace(/,\s*\n\s*/g, ', ')
    expect(flat, at).toContain(`${at} .desk-ball, ${at} .desk-lid, ${at} .desk-bloom { opacity: 0; }`)
    expect(body(`${at} .${glyph}`)).toContain('opacity: 1;')
  })
  it('the hum is the dash eyes only: no bottom-lid squint any more', () => {
    expect(bare).not.toMatch(/\.hum \{[^}]*--lb/)
  })
  it('dead: tilt, lift, a wavy mouth, and the glow stays on (not the offline look)', () => {
    const dead = body('.desk[data-mood="dead"]')
    expect(dead).toContain('--lift: 2;')
    expect(dead).toContain('--sd: path("M7 6 C10 3 13 9 16 6 C19 3 22 9 25 6");')
    expect(dead).not.toContain('--glow')
    expect(css).toContain('the 11 moods')
  })
  it('no teeth anywhere (Robin 2026-11-16); the smile draws its own d', () => {
    expect(css).not.toContain('desk-teeth')
    expect(body('.desk-smile path')).toContain('d: var(--sd);')
    const wave = body('.desk[data-mood="excited"][data-move="wave"]') // the wave keeps the plain happy smile (Robin 2026-11-15)
    expect(wave).toContain('--sf: 0;'); expect(wave).toContain('--sd: path("M3 3 C9 11.5 23 11.5 29 3");')
    expect(body(".desk[data-face='muted'] .desk-smile path:not(.desk-sgloss)")).toContain('stroke-width: 1.5;')
  })
  it('symbol eyes: the bloom drops on the same frame as ball and lids (review 2026-11-15)', () => {
    expect(body(`.desk:is(.ko, .joy) .desk-bloom, ${IDLE}.hum .desk-bloom`)).toContain('transition: none;')
  })
  it('the sass looks, the comedy freeze, the CSS tickle and the turned-away beat are gone: the director draws these now (brain decision 12)', () => {
    expect(bare).not.toMatch(/data-mood=["'](sideeye|unimpressed|smug|eyeroll|angry)["']/)
    expect(bare).not.toMatch(/\.(freeze|tickle|turned)\b|desk-tickle|--dir\b/)
    for (const kept of ['.desk[data-mood="really"] {', '.desk.glitch .desk-eyes {']) expect(bare, kept).toContain(kept)
  })
})

describe('face colour (Robin 2026-11-15: teal, never orange)', () => {
  const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
  it('no orange left on the face', () => {
    expect(css).not.toMatch(/var\(--own\)|var\(--work\)|#f0792b|240, ?121, ?43|216, ?96, ?26/)
    expect(css).toContain('--teal: var(--bezel)')
    expect(readFileSync(new URL('../src/desk/DeskScreen.tsx', import.meta.url), 'utf8')).not.toMatch(/f0792b|240,121,43/)
  })
})

describe('listening (Robin 2026-11-15: teal ring, calm eyes, head tilt and a slow nod)', () => {
  const css = readFileSync(new URL('../src/desk/desk.css', import.meta.url), 'utf8')
  it('no tall surprised eyes, a teal ring, a tilt and a nod that reduced motion stops', () => {
    expect(css).not.toMatch(/data-face='listening'\] \.desk-eye-in \{ transform/)
    expect(css).toMatch(/\.desk-ring, \.desk-ping \{[^}]*solid var\(--teal\)/)
    expect(css).toContain(".desk[data-face='listening'] { --tilt: 5deg; }")
    expect(css).toContain(".desk[data-face='listening'] .desk-breath { animation: desk-listen-nod 2600ms ease-in-out infinite; }")
    expect(css).toMatch(/prefers-reduced-motion: reduce[\s\S]*\.desk \.desk-breath[^{]*\{ animation: none !important; \}/)
  })
  it('the talking mouth glow is teal', () => {
    expect(css).toMatch(/\.desk-mglow \{[^}]*rgba\(var\(--tealc\), \.5\)/)
  })
})

describe('gesture hands (Robin 2026-11-15: teal, never gold)', () => {
  it.each(['move="wave"] .desk-p.hand', 'move="salute"] .desk-p.salute'])('the %s is teal', (sel) => {
    const rule = css.slice(css.indexOf(`.desk[data-${sel}`)).split('}')[0]
    expect(rule).toContain('--pc: var(--teal)')
    expect(rule).not.toMatch(/ffd97a|255,190,70/)
  })
})

describe('quiet mode on the face (2026-11-16)', () => {
  it('the reply card is one wrapping block with no heading', () => {
    expect(css).toMatch(/\.desk-card\[data-kind='reply'\] \.desk-card-heading \{ display: none; \}/)
    expect(css).toMatch(/\.desk-card\[data-kind='reply'\] \.desk-card-line \{[^}]*white-space: normal;/)
  })
  it('the quiet badge sits top left and never animates', () => {
    expect(css).toMatch(/\.desk-quiet \{[^}]*left: 4vmin; top: 4vmin;/)
    expect(css).toMatch(/\.desk \.desk-digits, \.desk \.desk-quiet \{ transition: none; \}/)
  })
})
describe('the clap hint on the face (2026-11-16)', () => {
  it('sits where the quiet badge sits and never animates', () => {
    expect(css).toMatch(/\.desk-hint \{[^}]*left: 4vmin; top: 4vmin;/)
    expect(css).toMatch(/\.desk \.desk-hint \{ transition: none; \}/)
  })
})

describe('rock paper scissors panel (2026-11-17)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return css.slice(i, css.indexOf('}', i)) }
  const from = css.indexOf('/* ---- rock paper scissors'), game = css.slice(from, css.indexOf('/* a photo being taken', from)) // the game's block, up to the next rules
  it('the panel has its own unit, the bottom 62%, and the face\'s teal', () => {
    const r = rule('.desk-game')
    expect(r).toContain('--gu: min(1vmin, .885vh);'); expect(r).toContain('height: 62%;'); expect(r).toContain('--teal: var(--bezel);')
  })
  it('every text row is one row with an ellipsis backstop', () => {
    expect(rule('.desk-game-big, .desk-game-line, .desk-game-sub, .desk-game-top, .desk-game-score')).toContain('white-space: nowrap; overflow: hidden; text-overflow: ellipsis;')
  })
  it('lines, sub and top are 8 units (read from 1 m); the dots are 6', () => {
    expect(rule('.desk-game')).toContain("font: 600 calc(8 * var(--gu))/1.2")
    expect(rule('.desk-game-sub, .desk-game-top')).toContain('font-size: calc(8 * var(--gu));')
    expect(rule('.desk-game-dots i')).toContain('width: calc(6 * var(--gu));')
    expect(rule('.desk-game-start i')).toContain('width: calc(6 * var(--gu));')
  })
  it('the Stop corner is the noughts and crosses button: no rps rule restyles it', () => { expect(game).not.toContain('.desk-ttt-stop {') })
  it('in landscape the sub line is hidden', () => { expect(css).toMatch(/@media \(orientation: landscape\) \{ \.desk-game-sub \{ display: none; \} \}/) })
  it('nothing of the game comes in slower than 180 ms, and no orange', () => {
    expect(game.length).toBeGreaterThan(500)
    const oneShot = [...game.matchAll(/animation: [\w-]+ (\d+)ms [^;]*;/g)].filter((m) => !m[0].includes('infinite')).map((m) => Number(m[1]))
    expect(oneShot.length).toBeGreaterThanOrEqual(4)
    for (const ms of oneShot) expect(ms).toBeLessThanOrEqual(180)
    expect(rule('.desk[data-card][data-game] .desk-stage')).toContain('transition-duration: 150ms, 180ms, 180ms;')
    expect(game).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/)
  })
  it('Jarvis\'s fist shakes at shoot and turns into his pick within 180 ms at the reveal', () => {
    expect(rule('.desk-game-slot[data-fist] .desk-game-hand')).toMatch(/animation: desk-game-shake \d+ms ease-in-out infinite/)
    expect(rule(".desk-game[data-state='reveal'] .desk-game-jarvis .desk-game-hand")).toContain('animation: desk-game-flip 180ms')
  })
  it('reduced motion: the panel fades in and nothing in it moves', () => {
    expect(reducedBlocks().join('\n')).toMatch(/\.desk-game \{ animation: desk-card-fade 150ms linear both; \} \.desk-game \* \{ animation: none !important; \}/)
  })
})

describe('noughts and crosses panel (2026-11-17)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return css.slice(i, css.indexOf('}', i)) }
  const from = css.indexOf('/* ---- noughts and crosses'), ttt = css.slice(from, css.indexOf('/* waking from the night face', from))
  it('the block sits after the flash rules, so the rps block is as it was', () => { expect(from).toBeGreaterThan(css.indexOf('@keyframes desk-flash')) })
  it('the board is as wide as the panel or as tall as its rows allow; landscape puts it on the left', () => {
    expect(rule('.desk-ttt')).toContain('--b: min(88vmin, calc(62vh - 46 * var(--gu)));'); expect(rule('.desk-ttt')).toContain('display: grid;')
    expect(ttt).toMatch(/@media \(orientation: landscape\) \{\s*\.desk-ttt \{ --b: calc\(62vh - 6 \* var\(--gu\)\);/)
  })
  it('X is the face colour, O is teal', () => {
    expect(rule('.desk-ttt-cell')).toContain('color: var(--p1);'); expect(rule(".desk-ttt-cell[data-mark='o']")).toContain('color: var(--p2);')
  })
  it('a mark pops in 180 ms, the win line draws in 200 ms, the ring fills in the time the phone gives', () => {
    expect(ttt).toContain('animation: desk-game-pop 180ms cubic-bezier(.3, 1.6, .5, 1) both;')
    expect(ttt).toContain('animation: desk-ttt-line 200ms ease-out both;')
    expect(ttt).toContain('animation: desk-ttt-fill var(--fill) linear both;')
  })
  it('Stop is 14 units high (a finger fits)', () => { expect(rule('.desk-ttt-stop')).toContain('height: calc(14 * var(--gu));') })
  it('no orange', () => { expect(ttt.length).toBeGreaterThan(500); expect(ttt).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
})

describe('connect 4 panel (2026-11-17)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return css.slice(i, css.indexOf('}', i)) }
  const from = css.indexOf('/* ---- connect 4'), c4 = css.slice(from, css.indexOf('/* particles move by keyframes only', from))
  it('the block sits after the wake rules, so the rps and ttt blocks are as they were', () => { expect(from).toBeGreaterThan(css.indexOf('.desk[data-wake] .desk-head')) })
  it('a square is as wide as the panel or as tall as its rows allow; landscape puts the board on the left', () => {
    expect(rule('.desk-c4')).toContain('--s: min(calc(88vmin / 7), calc((62vh - 46 * var(--gu)) / 7));'); expect(rule('.desk-c4')).toContain('display: grid;')
    expect(c4).toMatch(/@media \(orientation: landscape\) \{\s*\.desk-game\.desk-c4 \{ height: 100%; --s: calc\(\(100vh - 6 \* var\(--gu\)\) \/ 7\);/)
  })
  it('connect 4 is bigger than a card (Robin 11-17): 76% tall upright with the face above, the whole screen sideways with the face hidden', () => {
    expect(c4).toContain('.desk-game.desk-c4 { height: 76%; padding-inline: 2vmin; --s: min(calc(94vmin / 7), calc((76vh - 46 * var(--gu)) / 7)); }')
    expect(c4).toContain('.desk[data-card]:has(.desk-c4) .desk-stage { scale: .22; }')
    expect(c4).toMatch(/\.desk\[data-card\]:has\(\.desk-c4\) \.desk-stage \{ opacity: 0; \}/)
  })
  it('his discs are the face colour, Jarvis\'s are teal', () => {
    expect(rule('.desk-c4-col')).toContain('color: var(--p1);'); expect(rule('.desk-c4-cell[data-disc] i')).toContain('background: currentColor;')
    expect(rule(".desk-c4-cell[data-disc='o']")).toContain('color: var(--p2);')
  })
  it('a disc falls in at most 250 ms, the win bar draws in 200 ms, the ring fills in the time the phone gives', () => {
    expect(c4).toContain('animation: desk-c4-drop calc(100ms + var(--fall) * 25ms) both;')
    expect(c4).toContain('animation: desk-ttt-line 200ms ease-out both;')
    expect(c4).toContain('animation: desk-ttt-fill var(--fill) linear both;')
  })
  it('the clock is muted, and teal in the last 30 s', () => {
    expect(rule('.desk-c4-timer')).toContain('color: var(--lcd-muted);'); expect(rule('.desk-c4-timer[data-low]')).toContain('color: var(--alert);')
  })
  it('"Back to work" is 12 units and comes in 180 ms', () => {
    expect(rule('.desk-c4-over')).toContain('font-size: calc(12 * var(--gu));'); expect(rule('.desk-c4-over')).toContain('animation: desk-card-fade 180ms ease-out both;')
  })
  it('no orange', () => { expect(c4.length).toBeGreaterThan(500); expect(c4).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
})

// Quick cards: while an app card is up, two hands under the small face point down at it.
describe('present pose (an app card is up)', () => {
  const block = (sel: string) => { const at = css.indexOf(`${sel} {`); if (at < 0) throw new Error(`no rule ${sel}`); return css.slice(at, css.indexOf('}', at)) }
  it('the particle layer is shown again for an app card, after the rule that hides it for every card', () => {
    expect(block('.desk[data-card="app"] .desk-fx')).toContain('display: block;')
    expect(css.indexOf('.desk[data-card="app"] .desk-fx {')).toBeGreaterThan(css.indexOf('.desk[data-card] .desk-fx { display: none; }'))
  })
  it('every other particle is hidden; only the two pointing hands show', () => {
    expect(block('.desk[data-card="app"] .desk-p')).toContain('display: none !important;')
    const hands = block('.desk[data-card="app"] .desk-p.pointl, .desk[data-card="app"] .desk-p.pointr')
    expect(hands).toContain('display: block !important;')
    expect(hands).toContain('rotate: 180deg;')
    expect(hands).toContain('--pc: var(--teal);')
    expect(hands).toContain('animation: desk-p-point 280ms ease-out both;')
  })
  it('the left hand is the right one mirrored', () => { expect(block('.desk[data-card="app"] .desk-p.pointl')).toContain('scale: -1 1;') })
  it('the hands rise 4u and fade in: transform and opacity only', () => {
    expect(css).toContain('@keyframes desk-p-point { 0% { opacity: 0; transform: translateY(calc(4 * var(--u))); } 100% { opacity: 1; transform: translateY(0); } }')
  })
  it('one hand on each side of the centre, the same size, at the same height', () => {
    const [l, r] = ['pointl', 'pointr'].map((c) => PARTICLES.find(([cls]) => cls === c)!)
    expect(l[1]).toBe('hand'); expect(r[1]).toBe('hand')
    expect([l[3], l[4]]).toEqual([r[3], r[4]])
    expect(l[2] + l[4] / 2).toBe(-(r[2] + r[4] / 2)) // their centres mirror
  })
  it('the header comment lists data-card among what JS writes', () => { expect(css.slice(0, css.indexOf('.desk {'))).toContain('data-card') })
})

describe('the game menu block (2026-11-17)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); expect(i, sel).toBeGreaterThan(-1); return css.slice(i, css.indexOf('}', i)) }
  const from = css.indexOf('/* ---- the game menu'), menu = css.slice(from, css.indexOf('/* ---- reduced motion'))
  it('the block sits after the hint rule, so the rps, ttt and c4 blocks are as they were', () => { expect(from).toBeGreaterThan(css.indexOf('.desk .desk-hint { transition: none; }')) })
  it('a tile is 54 by 40 units 3 across, 30 high 2 across (a grid with room for 6); its icon is 26', () => {
    expect(rule('.desk-menu-tile')).toContain('width: calc(54 * var(--gu)); height: calc(40 * var(--gu));')
    expect(rule('.desk-menu-tile')).toContain('border: calc(.5 * var(--gu)) solid color-mix(in srgb, var(--white) 16%, transparent);') // a quiet edge on a faint raised fill (design-gate 11-27)
    expect(rule('.desk-menu[data-tall] .desk-menu-tile')).toContain('height: calc(30 * var(--gu));')
    expect(rule('.desk-menu-icon')).toContain('width: calc(34 * var(--gu)); height: calc(34 * var(--gu)); margin: calc(-4 * var(--gu)) 0;') // 30% bigger art, still 26 units of layout (11-27)
    expect(rule('.desk-menu[data-tall] .desk-menu-icon')).toContain('width: calc(22 * var(--gu)); height: calc(22 * var(--gu)); margin: calc(-2.5 * var(--gu)) 0;') // still 17 units of layout
  })
  it('the ring fills in the time the phone gives; the pick pulses 300 ms', () => {
    expect(menu).toContain('animation: desk-ttt-fill var(--fill) linear both;')
    expect(menu).toContain('animation: desk-menu-pulse 300ms ease-out both;')
  })
  it('the panel is as big as the connect 4 panel: 76% upright with the face small, the whole screen sideways with the face hidden (A1)', () => {
    expect(rule('.desk-game.desk-menu')).toContain('height: 76%;')
    expect(menu).toContain('.desk[data-card]:has(.desk-menu) .desk-stage { scale: .22; }')
    const wide = menu.slice(menu.indexOf('@media (orientation: landscape)'))
    expect(wide).toContain('.desk-game.desk-menu { height: 100%; }'); expect(wide).toContain('.desk[data-card]:has(.desk-menu) .desk-stage { opacity: 0; }')
  })
  it('"Lower your fists" is 8 units, on one line', () => { expect(rule('.desk-menu-hint')).toContain('calc(8 * var(--gu))'); expect(rule('.desk-menu-hint')).toContain('white-space: nowrap;') })
  it('no orange', () => { expect(menu.length).toBeGreaterThan(500); expect(menu).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
  it('the menu fits the panel at 412x915, 915x412 and 375x812 (computed)', () => {
    for (const [w, h, tall] of [[412, 915, true], [375, 812, true], [915, 412, false]] as const) {
      const gu = Math.min(Math.min(w, h) / 100, 0.885 * h / 100)
      const panelH = (tall ? 0.76 : 1) * h - 6 * gu // A1: the connect 4 panel's size (76% upright, the whole screen sideways), less the padding
      const panelW = w - 12 * Math.min(w, h) / 100
      if (tall) {
        expect((14 + 2 + 3 * 30 + 2 * 2.5 + 2 + 9.6) * gu, `${w}x${h} height`).toBeLessThanOrEqual(panelH)
        expect((26 + 4 + 10 * 0.6 * 8) * gu, `${w}x${h} tile`).toBeLessThanOrEqual(panelW - 5 * gu)
      } else {
        expect((46 + 2 + 9.6) * gu, `${w}x${h} height`).toBeLessThanOrEqual(panelH)
        expect((3 * 54 + 2 * 4) * gu, `${w}x${h} tiles`).toBeLessThanOrEqual(panelW - 2 * 28 * gu)
        expect(10 * 0.6 * 8).toBeLessThanOrEqual(54 - 5)
      }
      expect(16 * 0.6 * 8 * gu, `${w}x${h} hint`).toBeLessThanOrEqual(w) // "Lower your fists": 16 characters at 8 units
    }
  })
  it('four tiles (2026-11-24): 2 by 2 both ways, taller upright tiles with the full-size icon', () => {
    expect(menu).toContain(".desk-menu:not([data-tall])[data-n='4'] .desk-menu-tiles { grid-template-columns: repeat(2, auto); }")
    expect(menu).toContain(".desk-menu[data-tall][data-n='4'] .desk-menu-tile { height: calc(44 * var(--gu)); }")
    expect(menu).toContain(".desk-menu[data-tall][data-n='4'] .desk-menu-icon { width: calc(34 * var(--gu)); height: calc(34 * var(--gu)); margin: calc(-4 * var(--gu)) 0; }")
  })
  it('four tiles fit the panel at 412x915, 375x812 and 915x412 (computed)', () => {
    for (const [w, h, tall] of [[412, 915, true], [375, 812, true], [915, 412, false]] as const) {
      const gu = Math.min(Math.min(w, h) / 100, 0.885 * h / 100)
      const panelH = (tall ? 0.76 : 1) * h - 6 * gu
      const panelW = w - 12 * Math.min(w, h) / 100
      if (tall) expect((14 + 2 + 2 * 44 + 2.5 + 2 + 9.6) * gu, `${w}x${h} height`).toBeLessThanOrEqual(panelH)
      else {
        expect((2 * 40 + 3 + 2 + 9.6) * gu, `${w}x${h} height`).toBeLessThanOrEqual(panelH)
        expect((2 * 54 + 4) * gu, `${w}x${h} tiles`).toBeLessThanOrEqual(panelW)
      }
    }
  })
})

describe('Edge Spot block', () => {
  const at = css.indexOf('/* ---- Edge Spot')
  const block = css.slice(at)
  it('exists, at the end of the file', () => { expect(at).toBeGreaterThan(0) })
  it('the panel is the whole screen', () => { expect(block).toMatch(/\.desk-game\.desk-edge \{[^}]*height: 100%/) })
  it('every word is hidden from the dot to the mask', () => {
    expect(block).toMatch(/\[data-phase='mask'\]\) > :is\([^)]*\.desk-game-sub[^)]*\) \{ visibility: hidden/)
  })
  it('the four layers are hidden by default and shown only by their phase', () => {
    expect(block).toMatch(/\.desk-edge-dot, \.desk-edge-glyph, \.desk-edge-star, \.desk-edge-mask \{[^}]*visibility: hidden/)
    for (const [phase, layer] of [['fix', 'dot'], ['flash', 'glyph'], ['flash', 'star'], ['mask', 'mask']]) expect(block, phase + layer).toContain("[data-phase='" + phase + "']")
    expect(block).toMatch(/\[data-phase='fix'\] \.desk-edge-dot \{ visibility: visible/)
    expect(block).toMatch(/\[data-phase='mask'\] \.desk-edge-mask \{ visibility: visible/)
  })
  it('a fake star is the star turned 45 degrees, the same size, shown only by the flash', () => {
    expect(block).toMatch(/\.desk-edge-decoy \{[^}]*width: calc\(10 \* var\(--gu\)\)[^}]*height: calc\(10 \* var\(--gu\)\)[^}]*rotate\(45deg\)[^}]*visibility: hidden/)
    expect(block).toMatch(/\.desk-edge-star \{[^}]*width: calc\(10 \* var\(--gu\)\)/)
    expect(block).toMatch(/\.desk-edge\[data-phase='flash'\] \.desk-edge-decoy \{ visibility: visible/)
    expect(block).not.toMatch(/\[data-phase='(fix|mask|wrong|spot)'\] \.desk-edge-decoy/)
  })
  it('nothing in the block animates or transitions', () => {
    expect(block).not.toMatch(/animation:/)
    expect(block).not.toMatch(/transition:/)
  })
  it('spot targets are at least 48 px', () => {
    expect(block).toMatch(/\.desk-edge-spot \{[^}]*width: max\(48px, [^}]*height: max\(48px, /)
    expect(block).toMatch(/\.desk-edge-go \{[^}]*min-height: max\(48px, /)
  })
  it('uses no orange', () => { expect(block).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
})

describe('Join the Dots block', () => {
  const at = css.indexOf('/* ---- Join the Dots')
  const block = css.slice(at)
  it('exists, after the Edge Spot block', () => { expect(at).toBeGreaterThan(css.indexOf('/* ---- Edge Spot')) })
  it('the panel is the whole screen', () => { expect(block).toMatch(/\.desk-game\.desk-dots \{[^}]*height: 100%/) })
  it('the board takes no browser pan and takes pointer events only in the three board phases', () => {
    expect(block).toMatch(/\.desk-dots-board \{[^}]*touch-action: none/)
    expect(block).toMatch(/\.desk-dots-board \{[^}]*pointer-events: none/)
    expect(block).toMatch(/\.desk-dots:is\(\[data-phase='practice'\], \[data-phase='armed'\], \[data-phase='playing'\]\) \.desk-dots-board \{ pointer-events: auto/)
  })
  it('nothing in the block animates or transitions', () => {
    expect(block).not.toMatch(/animation:/)
    expect(block).not.toMatch(/transition:/)
  })
  it('the start button is at least 56 px both ways', () => { expect(block).toMatch(/\.desk-dots-go \{[^}]*width: max\(56px, [^}]*height: max\(56px, /) })
  it('the Again button is at least 48 px both ways, teal outline, bottom centre', () => {
    expect(block).toMatch(/\.desk-dots-again \{[^}]*min-width: max\(48px, [^}]*min-height: max\(48px, /)
    expect(block).toMatch(/\.desk-dots-again \{[^}]*border: [^;]*solid var\(--teal\)/)
    expect(block).toMatch(/\.desk-dots-again \{[^}]*left: 50%[^}]*bottom: /)
  })
  it('uses no orange', () => { expect(block).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
  it('the board sums are the same as dotsBox()', () => {
    expect(block).toContain('top: calc(22 * var(--gu)); width: calc(100% - 4 * var(--gu)); height: calc(100% - 24 * var(--gu));')
    expect(block).toContain('width: calc(100% - 46 * var(--gu)); height: calc(100% - 4 * var(--gu));')
    expect(dotsBox(375, 812)).toEqual({ w: 360, h: 722 })
  })
  it('the header comment names desk-dots', () => { expect(css.slice(0, css.indexOf('.desk {'))).toContain('desk-dots') })
})

describe('the menu grid for eight and the polish (2026-11-24)', () => {
  const rule = (sel: string) => { const i = css.indexOf(sel + ' {'); return i < 0 ? '' : css.slice(i, css.indexOf('}', i)) }
  it('the cursor tile is teal; a press scales to .97; the tile transitions transform in 120 ms; the last tile is two wide; the line is 6 units', () => {
    expect(css).toContain(".desk-menu-tile[data-cur] { border-color: var(--teal); background: color-mix(in srgb, var(--teal) 14%, transparent); }")
    expect(css).toContain('.desk-menu-tile:active { border-color: var(--teal); background: color-mix(in srgb, var(--teal) 14%, transparent); transform: scale(.97); }')
    expect(css.slice(css.indexOf('.desk-menu-tile {'), css.indexOf('}', css.indexOf('.desk-menu-tile {')))).toContain('transition: transform 120ms ease-out;')
    expect(css).toContain(".desk-menu:is([data-n='5'], [data-n='7']) .desk-menu-tile:last-child { grid-column: span 2; width: 100%; }")
    expect(css).toContain('.desk-menu-text .desk-game-line { font-size: calc(6 * var(--gu)); }')
    expect(rule('.desk-menu-top')).toContain('color: var(--lcd-fg)')
  })
  it('reduced motion: no tile transition or press scale', () => { expect(reducedBlocks().join('\n')).toContain('.desk-menu-tile { transition: none; } .desk-menu-tile:active { transform: none; }') })
  it('the Touch game line is on the Countdown tile', () => { expect(css).toContain("content: 'Touch game'") })
  it('eight tiles fit (computed): upright 4 rows at 412x915 and 375x812, sideways 4 across at 915x412', () => {
    for (const [w, h, tall] of [[412, 915, true], [375, 812, true], [915, 412, false]] as const) {
      const gu = Math.min(Math.min(w, h) / 100, tall ? 0.47 * h / 100 : Math.min(0.885 * h / 100, 0.43 * w / 100))
      const panelH = (tall ? 0.76 : 1) * h - 6 * gu, panelW = w - 12 * Math.min(w, h) / 100
      if (tall) expect((14 + 2 + 4 * 30 + 3 * 2.5 + 2 + 7.2) * gu, w + 'x' + h).toBeLessThanOrEqual(panelH)
      else { expect((14 + 2 + 2 * 36 + 3 + 2 + 7.2) * gu, w + 'x' + h + ' h').toBeLessThanOrEqual(panelH); expect((4 * 48 + 3 * 3) * gu, w + 'x' + h + ' w').toBeLessThanOrEqual(panelW) }
    }
    expect(10 * 0.6 * 7).toBeLessThanOrEqual(48 - 5)
  })
})

describe('Countdown block', () => {
  const at = css.indexOf('/* ---- Countdown')
  const block = css.slice(at, css.indexOf('/* ---- Edge Spot'))
  it('exists, before the Edge Spot block', () => { expect(at).toBeGreaterThan(0); expect(at).toBeLessThan(css.indexOf('/* ---- Edge Spot')) })
  it('the panel is the whole screen', () => { expect(block).toMatch(/\.desk-game\.desk-cd \{[^}]*height: 100%/) })
  it('every target is at least 44 px (48 for Undo, Done, Start, the result button)', () => {
    expect(block).toMatch(/\.desk-cd-tile \{[^}]*min-height: 44px/)
    expect(block).toMatch(/\.desk-cd-op \{[^}]*min-width: 44px[^}]*min-height: 44px/)
    expect(block).toMatch(/\.desk-cd-undo, \.desk-cd-done \{[^}]*min-height: 48px/)
    expect(block).toMatch(/\.desk-cd-go, \.desk-cd-again \{[^}]*min-width: max\(48px,[^}]*min-height: max\(48px,/)
  })
  it('its one animation is the 180 ms pop; no transition', () => {
    expect([...block.matchAll(/animation:\s*([^;]+)/g)].map((m) => m[1].split(' ')[0] + ' ' + m[1].split(' ')[1])).toEqual(['desk-cd-in 180ms'])
    expect(block).not.toMatch(/transition:/)
  })
  it('uses no orange', () => { expect(block).not.toMatch(/amber|orange|#f2a65a|var\(--own\)|var\(--work\)/) })
  it('every play and result line is at least 18 px (amendment 5)', () => {
    for (const sel of ['.desk-cd .desk-game-sub', '.desk-cd .desk-game-line', '.desk-cd-clock', '.desk-cd-status', '.desk-cd-hint', '.desk-cd-who', '.desk-cd-step', '.desk-cd-step[data-long]', '.desk-cd-thumbs']) {
      const rules = [...block.matchAll(/([^{}]+)\{([^}]*)\}/g)].filter((m) => m[1].split(',').some((s) => s.trim() === sel) && /font-size/.test(m[2]))
      expect(rules.length, sel).toBeGreaterThan(0)
      for (const m of rules) expect(m[2], sel).toMatch(/font-size: max\(18px, /)
    }
  })
  it('computed fit (the unit --gu as the block sets it)', () => {
    for (const [w, h] of [[412, 915], [375, 812]] as const) {
      const gu = Math.min(Math.min(w, h) / 100, 0.65 * h / 100)
      expect((22 + 10.8 + 5.4 + 47 + 35 + 12) * gu, w + 'x' + h).toBeLessThanOrEqual(h - 26 * gu)
    }
    const [w, h] = [915, 412], gu = Math.min(Math.min(w, h) / 100, 0.885 * h / 100, 0.47 * w / 100)
    expect((16 + 10.8 + 5.4 + 22 + 18 + 12) * gu).toBeLessThanOrEqual(h)
    expect((6 * 30 + 15) * gu).toBeLessThanOrEqual(w - 8 * gu)
  })
  it('the header comment names desk-cd', () => { expect(css.slice(0, css.indexOf('.desk {'))).toContain('desk-cd') })
})

// While the emotion director runs (root data-emo) it writes every frame: CSS must not ease, nod or dim over it (brain decisions 1, 6, 8).
describe('desk.css under the emotion director', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sels: m[1].split(/,(?![^(]*\))/).map((x) => x.trim()), body: m[2].trim(), at: m.index }))
  const DRIVEN = ['.desk-head', '.desk-eye', '.desk-eye-in', '.desk-lid', '.desk-bloom', '.desk-brow', '.desk-brow path', '.desk-mouth', '.desk-smile path', '.desk-glyph']
  it('no transition on any part it drives, after the calm face 300 ms rule', () => {
    const off = rules.find((r) => r.sels.includes('.desk[data-emo] .desk-lid') && /(^|;)\s*transition: none;/.test(r.body))
    expect(off).toBeDefined()
    expect(off!.sels).toEqual(DRIVEN.map((x) => `.desk[data-emo] ${x}`))
    expect(off!.at).toBeGreaterThan(rules.find((r) => r.sels.includes('.desk:not([data-mood]) *'))!.at)
  })
  it('the old listening nod is off', () => {
    expect(rules.find((r) => r.sels.includes(".desk[data-emo][data-face='listening'] .desk-breath"))?.body).toBe('animation: none;')
  })
  it('the sleepy dim, droop, slow breath and Zzz (the daytime away look) are off; the night face keeps them', () => {
    const sleepy = rules.flatMap((r) => r.sels).filter((x) => x.includes('[data-mood="sleepy"]'))
    expect(sleepy).toHaveLength(3)
    for (const x of sleepy) expect(x, x).toContain('[data-mood="sleepy"]:not([data-emo])')
  })
})

// brain decision 2 = B: the director writes --sqy every frame; the symbol eyes are drawn squashed by it.
describe('the symbol eyes squash by --sqy', () => {
  const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const rules = [...bare.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ sel: m[1].trim(), body: m[2].trim() }))
  it('only the swipe and smile symbols, never the error face on its own; no squash without the var', () => {
    const using = rules.filter((r) => r.body.includes('var(--sqy'))
    expect(using).toEqual([{ sel: '.desk:is(.joy, .chev) .desk-glyph', body: 'transform: scaleY(var(--sqy, 1));' }])
  })
  it('nothing eases the squash while the director runs', () => {
    expect(rules.find((r) => r.sel.split(',').map((x) => x.trim()).includes('.desk[data-emo] .desk-glyph'))?.body).toBe('transition: none;')
  })
})

// The small face on the cook screens: above the recipe, eyes and mouth only, never takes a tap.
describe('the face in the corner while cooking', () => {
  const block = (sel: string) => { const at = css.indexOf(`${sel} {`); if (at < 0) throw new Error(`no rule ${sel}`); return css.slice(at, css.indexOf('}', at)) }
  it('sits over the recipe, clear, and lets taps through', () => {
    const face = block('.desk[data-card="cook"]')
    for (const d of ['z-index: 3;', 'background: transparent;', 'pointer-events: none;']) expect(face).toContain(d)
  })
  it('nothing else of the face screen comes with it: no timer, badge or glass sheet', () => {
    expect(block('.desk[data-card="cook"] > :not(.desk-stage, .sr, .desk-symbols), .desk[data-card="cook"] .desk-glass')).toContain('display: none;')
    expect(css.indexOf('.desk[data-card="cook"] .desk-glass')).toBeGreaterThan(css.indexOf('.desk.plate .desk-glass { display: block; }'))
  })
  it('small, top right, after the rule it overrides; the timer rail stops short of it', () => {
    expect(block('.desk[data-card="cook"] .desk-stage')).toContain('scale: .2;')
    expect(css.indexOf('.desk[data-card="cook"] .desk-stage {')).toBeGreaterThan(css.indexOf('.desk[data-card] .desk-stage {'))
    expect(css).toMatch(/\.desk-cook-rail \{[^}]*margin-right: calc\(16 \* var\(--cu\)\);/)
  })
})

describe('the Stop key (.desk-stoplisten)', () => {
  it('is never smaller than 48 px either way', () => {
    const rule = /\n\.desk-stoplisten \{([^}]*)\}/.exec(css)?.[1] ?? ''
    for (const side of ['min-width', 'min-height']) expect(Number(new RegExp(`${side}: (?:max\\()?(\\d+)px`).exec(rule)?.[1]), side).toBeGreaterThanOrEqual(48)
  })
  it('the corner badges start right of the key, as wide as the key is', () => {
    const width = /\n\.desk-stoplisten \{[^}]*? width: (max\([^)]*\))/.exec(css)?.[1]
    expect(width).toBeTruthy()
    expect(css).toContain(`:is(.desk-quiet, .desk-hint) { left: calc(6vmin + ${width}); }`)
  })
})
