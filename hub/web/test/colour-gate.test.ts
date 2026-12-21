import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'

// The look is token-only: no colour literal outside src/tokens.css except what colour-allow.txt lists, and the old orange is gone everywhere.
const ROOT = new URL('..', import.meta.url).pathname
const NAMES = 'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle tomato turquoise violet wheat white whitesmoke yellow yellowgreen'.split(' ')
const NAME_RE = new RegExp(`(?<![\\w-])(${NAMES.join('|')})(?![\\w-])(?!\\()`, 'i')
const HEX_RE = /(?<![\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b/
const FUNC_RE = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(\s*[\d.]/i
const BANNED_HEX = /#f07a2e|#e8803f|#f2a65a|#d8601a|#b84f12/i
const COLOUR_CTX = /color|colour|fill|stroke|background|shadow|border|palette|confetti|style/i

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, out)
    else out.push(p)
  }
  return out
}
const blank = (s: string) => s.replace(/[^\n]/g, ' ')
// comments out, line numbers kept
function strip(file: string, text: string): string {
  if (/\.(css|ts|tsx)$/.test(file)) text = text.replace(/\/\*[\s\S]*?\*\//g, blank)
  if (/\.(ts|tsx)$/.test(file)) text = text.replace(/(^|\s)\/\/.*$/gm, (m, g) => g + ' '.repeat(m.length - g.length))
  if (/\.(ts|tsx)$/.test(file)) text = text.replace(/data-body=(["'])\w+\1/g, blank) // body-scope names, not colours
  if (/\.html$/.test(file)) text = text.replace(/<!--[\s\S]*?-->/g, blank)
  return text
}
const allow = readFileSync(join(ROOT, 'test/colour-allow.txt'), 'utf8').split('\n')
  .filter(l => l.trim() && !l.startsWith('#'))
  .map(l => { const body = l.split(/\s+#\s/)[0]; const i = body.indexOf(':'); return { file: body.slice(0, i), re: new RegExp(body.slice(i + 1)) } })
const allowed = (file: string, line: string) => allow.some(a => a.file === file && a.re.test(line))

export function gate(): { hits: string[]; banned: string[] } {
  const hits: string[] = [], banned: string[] = []
  const files = [...walk(join(ROOT, 'src')), ...walk(join(ROOT, 'public')), join(ROOT, 'index.html')]
    .filter(f => /\.(css|ts|tsx|html|svg|webmanifest|js)$/.test(f))
  for (const f of files) {
    const rel = relative(ROOT, f)
    const raw = readFileSync(f, 'utf8')
    // the old orange is banned everywhere, comments included
    raw.split('\n').forEach((l, i) => { if (BANNED_HEX.test(l)) banned.push(`${rel}:${i + 1}: ${l.trim().slice(0, 110)}`) })
    if (rel === 'src/tokens.css') continue
    const lines = strip(f, raw).split('\n')
    lines.forEach((line, i) => {
      let bad = HEX_RE.test(line) || FUNC_RE.test(line)
      if (!bad && /\.css$/.test(f)) {
        const decl = line.replace(/--[\w-]+/g, ' ').replace(/(['"]).*?\1/g, ' ').replace(/url\([^)]*\)/g, ' ')
        for (const m of decl.matchAll(/:\s*([^;{}]+)/g)) if (NAME_RE.test(m[1])) bad = true
      } else if (!bad && /\.(ts|tsx)$/.test(f) && COLOUR_CTX.test(line)) {
        for (const m of line.matchAll(/(['"`])([a-z]+)\1/gi)) if (NAMES.includes(m[2].toLowerCase())) bad = true
      }
      if (bad && !allowed(rel, line)) hits.push(`${rel}:${i + 1}: ${line.trim().slice(0, 110)}`)
    })
  }
  return { hits, banned }
}

describe('colour gate', () => {
  const { hits, banned } = gate()
  it('no colour literal outside tokens.css and colour-allow.txt', () => {
    expect(hits.length, `${hits.length} literals:\n${hits.slice(0, 40).join('\n')}`).toBe(0)
  })
  it('the old orange is gone from src and public', () => {
    expect(banned.length, `${banned.length} banned oranges:\n${banned.slice(0, 40).join('\n')}`).toBe(0)
  })
  it('catches a planted literal (negative control)', () => {
    expect(HEX_RE.test('color: #abc')).toBe(true)
    expect(FUNC_RE.test('x: rgba(0,0,0,.3)')).toBe(true)
    expect(FUNC_RE.test('x: rgba(var(--c), .3)')).toBe(false)
    expect(NAME_RE.test('border: 1px solid white')).toBe(true)
    expect(NAME_RE.test('--white')).toBe(false)
    expect(BANNED_HEX.test('#F07A2E')).toBe(true)
  })
})
