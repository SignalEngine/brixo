import type { BookFormat, BookMemory, BookPlace } from './types'

export const WEB_LABEL = 'web guess'
export const RESEARCH_LABEL = 'research'
const LABEL = { photo: 'your photo', chat: 'you', web: WEB_LABEL, research: RESEARCH_LABEL } as const
const PRIORITY = { photo: 3, chat: 2, research: 1, web: 0 } as const

// Comic styles he can pick for a book. The first is the dark default for the books he reads most.
export const STYLE_PRESETS = ['Grimdark painted', 'Gritty sci-fi graphic novel', 'Dystopian noir ink', 'Epic fantasy oil painting', 'Cozy storybook watercolour'] as const
export const STYLE_MAX = 80

export const placeLine = (p: BookPlace, format: BookFormat | null = 'audio'): string =>
  p.chapter !== null ? (p.page !== null ? `Ch ${p.chapter} · p ${p.page}` : `Ch ${p.chapter}`) : p.pct !== null ? `${p.pct}% ${format === 'audio' ? 'listened' : 'read'}` : 'No place yet'

export const chapterName = (n: number): string => (n === 0 ? 'Prologue' : `Ch ${n}`)

type Row = { kind: 'note'; chapter: number; heading: string; text: string; label: string } | { kind: 'gap'; from: number; to: number }

const headingOf = (chapter: number, title?: string | null): string => {
  const name = chapterName(chapter)
  const t = title?.trim()
  return t && t.toLowerCase() !== name.toLowerCase() ? `${name} · ${t}` : name
}

// One note row per chapter (photo > chat > research > web, a tie keeps the later note), newest chapter first.
// Chapters 1..place.chapter-1 with no note become gap ranges; the prologue comes last.
export function chapterRows(m: BookMemory): Row[] {
  const best = new Map<number, BookMemory['notes'][number]>()
  for (const n of m.notes) {
    const cur = best.get(n.chapter)
    if (!cur || PRIORITY[n.source] >= PRIORITY[cur.source]) best.set(n.chapter, n)
  }
  const rows = new Map<number, Row>([...best].map(([ch, n]) => [ch, { kind: 'note', chapter: ch, heading: headingOf(ch, n.title), text: n.note, label: LABEL[n.source] }]))
  const end = m.place.chapter
  const out: Row[] = []
  if (end === null) {
    out.push(...[...rows.values()].sort((a, b) => (a as { chapter: number }).chapter - (b as { chapter: number }).chapter))
    return out.reverse()
  }
  let gapFrom = 0
  const flush = (to: number) => { if (gapFrom) { out.push({ kind: 'gap', from: gapFrom, to }); gapFrom = 0 } }
  for (let ch = rows.has(0) ? 0 : 1; ch < end; ch++) { // 0 = prologue
    const r = rows.get(ch)
    if (r) { flush(ch - 1); out.push(r) } else if (!gapFrom) gapFrom = ch
  }
  flush(end - 1)
  // notes at or past the place chapter (his own page notes) follow the gaps
  out.push(...[...rows.values()].filter((r) => r.kind === 'note' && r.chapter >= end).sort((a, b) => (a as { chapter: number }).chapter - (b as { chapter: number }).chapter))
  return out.reverse()
}

// Progression sheet: per character, the latest entry of each kind with the chapter it came in, and the history behind it.
export type SheetKind = { kind: string; text: string; chapter: number; history: { chapter: number; text: string }[] }
export function sheetRows(progress: { character: string; chapter: number; kind: string; text: string }[] = []): { character: string; kinds: SheetKind[] }[] {
  const by = new Map<string, Map<string, SheetKind>>()
  for (const p of [...progress].sort((a, b) => a.chapter - b.chapter)) {
    const kinds = by.get(p.character) ?? by.set(p.character, new Map()).get(p.character)!
    const k = kinds.get(p.kind) ?? { kind: p.kind, text: p.text, chapter: p.chapter, history: [] }
    k.history.push({ chapter: p.chapter, text: p.text }); k.text = p.text; k.chapter = p.chapter
    kinds.set(p.kind, k)
  }
  return [...by].map(([character, kinds]) => ({ character, kinds: [...kinds.values()] }))
}
export const kindLabel = (k: string) => k.charAt(0).toUpperCase() + k.slice(1)

// A character chip's colour: the name hashed into the four tab colours plus amber, so the same name is always the same colour.
export const TONES = ['chapters', 'people', 'pictures', 'book', 'amber'] as const
export type Tone = (typeof TONES)[number]
export const toneOf = (name: string): Tone => {
  let h = 0
  for (const ch of name.trim().toLowerCase()) h = (h * 31 + ch.codePointAt(0)!) >>> 0
  return TONES[h % TONES.length]!
}
// First letters of the first two words, uppercased; one letter for a single word.
export const initialsOf = (name: string): string =>
  name.trim().split(/\s+/).filter(Boolean).slice(0, 2).map((w) => [...w][0]!.toUpperCase()).join('')
