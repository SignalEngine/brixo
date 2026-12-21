import { type Ai, type ComicBeat, type StoryboardBeat } from './ai.js'

export type Tag = 'now' | 'place' | 'thought' | 'mood' | 'past' | 'future' | 'trait'
export type Cast = { name: string; aliases: string[] }
export type Sentence = { id: string; noteId: number; text: string; names: string[] }
export type Beat = { scene: string; caption: string; bubbles: string[]; acting: string; src: string[]; place_id: string | null; cast?: string[] }

const esc = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const word = (w: string, text: string, flags: string) => new RegExp(`(?<![\\p{L}\\p{N}])${esc(w)}(?![\\p{L}\\p{N}])`, flags).test(text)

// Full name or alias, any case — except a single Capitalised word ("Ed", "Will"), which must be Capitalised in the text too.
// A multi-word name's first word counts only Capitalised ("Big Joel" is not named by "a big grin"). Blank aliases name nobody.
export const isNamed = (text: string, c: Cast) => {
  const one = (w: string) => word(w, text, /^\p{Lu}/u.test(w) && !/\s/.test(w) ? 'u' : 'iu')
  const parts = c.name.trim().split(/\s+/), first = parts[0]
  return (!!c.name.trim() && one(c.name.trim())) || c.aliases.some((a) => !!a.trim() && one(a.trim())) || (parts.length > 1 && first.length >= 3 && !/^(the|an?)$/i.test(first) && word(first, text, 'u'))
}

// Split each note into sentences with ids `noteId.k`; a leading "[Loc …]" stays with the first sentence.
export function breakdown(notes: { id: number; text: string; james: boolean }[], cast: Cast[]): Sentence[] {
  return notes.flatMap((n) =>
    n.text.trim().split(/(?<=[.!?])\s+(?=[A-Z'"])/).map((text, i) => ({
      id: `${n.id}.${i + 1}`, noteId: n.id, text, names: cast.filter((c) => isNamed(text, c)).map((c) => c.name),
    })))
}

// Only place phrases that appear word for word in some note survive.
export function placeList(phrases: string[], notes: { text: string }[]): { id: string; text: string }[] {
  const seen = new Set<string>()
  const kept = phrases.map((p) => p.trim()).filter((p) => {
    const k = p.toLowerCase()
    if (!p || seen.has(k) || !notes.some((n) => word(k, n.text.toLowerCase(), 'u'))) return false
    seen.add(k)
    return true
  })
  return kept.map((text, i) => ({ id: `P${i + 1}`, text }))
}

// The model proposes; code refuses. Returns beats that pass, why the rest failed, and notes no passing beat cites.
export function gate(
  beats: Beat[], sentences: Sentence[], places: { id: string }[], cast: Cast[],
  tags: Record<string, string[]>, skipped: number[] = [], opts: { james?: number[]; picture?: boolean } = {},
): { ok: Beat[]; violations: string[]; uncovered: number[] } {
  const byId = new Map(sentences.map((s) => [s.id, s]))
  const placeIds = new Set(places.map((p) => p.id))
  const violations: string[] = []
  // His own note is never dropped silently.
  for (const id of skipped) if (opts.james?.includes(id)) violations.push(`note ${id}: his note skipped`)
  const ok = beats.filter((b, i) => {
    const bad: string[] = []
    const cited = b.src.map((id) => byId.get(id))
    b.src.forEach((id, k) => { if (!cited[k]) bad.push(`unknown sentence id ${id}`) })
    if (b.place_id && !placeIds.has(b.place_id)) bad.push(`unknown place id ${b.place_id}`)
    const known = cited.filter((s): s is Sentence => !!s)
    const text = known.map((s) => s.text).join(' ')
    const nowText = known.filter((s) => tags[s.id]?.includes('now')).map((s) => s.text).join(' ')
    const picture = [b.scene, b.acting].join(' '), words = [b.caption, ...b.bubbles].join(' ')
    // What is drawn names only people a `now` sentence names; caption and speech may use any cited sentence.
    for (const c of cast) {
      if (isNamed(picture, c) && !isNamed(nowText, c)) bad.push(`names ${c.name}, whom its cited now sentences do not name`)
      else if (isNamed(words, c) && !isNamed(text, c)) bad.push(`names ${c.name}, whom its cited sentences do not name`)
    }
    for (const n of b.cast ?? []) { const c = cast.find((x) => x.name === n); if (!c) bad.push(`cast ${n} is not a character`); else if (!isNamed(nowText, c)) bad.push(`cast ${n} is not named in its cited now sentences`) }
    if (/\{[A-Z]\}/.test([picture, words].join(' '))) bad.push('unfilled slot')
    if (!b.scene.trim()) bad.push('no scene')
    // A single page may be a place or mood picture: no `now` sentence, nobody in it.
    else if (!b.src.some((id) => tags[id]?.includes('now')) && !(opts.picture && !(b.cast ?? []).length)) bad.push('draws a non-action sentence')
    bad.forEach((v) => violations.push(`beat ${i + 1}: ${v}`))
    return !bad.length
  })
  const cites = new Set(ok.flatMap((b) => b.src.map((id) => byId.get(id)?.noteId)))
  const uncovered = [...new Set(sentences.map((s) => s.noteId))].filter((id) => !cites.has(id) && !skipped.includes(id))
  return { ok, violations, uncovered }
}

export type Meanwhile = { ids: number[]; text: string; reason: string }
export type ScriptNote = { id: number; text: string; james: boolean }
export type ScriptChar = { name: string; aliases: string[]; facts: string[]; personality: string | null }
const MAX_RETRIES = 2

// Fill {A}..{D} with the cast; a slot with no cast member is left in place, so the gate refuses it ("unfilled slot").
const fill = (t: string, cast: string[]) => t.replace(/\{([A-D])\}/g, (m, k: string) => cast['ABCD'.indexOf(k)] ?? m)

const toGate = (b: StoryboardBeat): Beat => ({
  scene: fill(b.scene, b.cast), caption: fill(b.caption, b.cast), bubbles: b.bubbles.map((x) => fill(x.text, b.cast)),
  acting: b.acting.map((a) => `${a.who} ${fill(a.how, b.cast)}`).join('; '), src: b.src, place_id: b.place_id, cast: b.cast,
})

// Notes first have their own first beat, Robin's before the rest; then second beats. Story order is kept.
function trim(beats: StoryboardBeat[], sentences: Sentence[], notes: ScriptNote[], max: number): { kept: StoryboardBeat[]; cut: StoryboardBeat[] } {
  if (beats.length <= max) return { kept: beats, cut: [] }
  const noteOf = (b: StoryboardBeat) => sentences.find((s) => s.id === b.src[0])?.noteId
  const james = new Set(notes.filter((n) => n.james).map((n) => n.id)), seen = new Set<number | undefined>()
  const rank = beats.map((b, i) => { const n = noteOf(b), first = !seen.has(n); seen.add(n); return { i, k: (first ? 0 : 2) + (n !== undefined && james.has(n) ? 0 : 1) } })
  const keep = new Set(rank.sort((a, b) => a.k - b.k || a.i - b.i).slice(0, max).map((r) => r.i))
  return { kept: beats.filter((_, i) => keep.has(i)), cut: beats.filter((_, i) => !keep.has(i)) }
}

export type BuiltComic = { beats: ComicBeat[]; meanwhile: Meanwhile[]; places: string[]; rounds: number; violations: string[]; sentences: Sentence[]; tags: Record<string, string[]> }

// The model proposes, code refuses: tag the sentences, ask for a storyboard, gate it, retry with the violations (at most 2 times),
// then cut what still fails into Meanwhile. Nothing is drawn that cites a thought, a memory or a name its sentences do not carry.
export async function buildComic(
  ai: Pick<Ai, 'comicTags' | 'comicStoryboard'>,
  input: { title: string; style: string; chapter: number; notes: ScriptNote[]; characters: ScriptChar[]; places: string[]; max: number; single?: boolean },
): Promise<BuiltComic> {
  const cast: Cast[] = input.characters.map((c) => ({ name: c.name, aliases: c.aliases }))
  const sentences = breakdown(input.notes, cast)
  const places = placeList(input.places, input.notes)
  const tags = await ai.comicTags(sentences.map(({ id, text }) => ({ id, text })))
  const base = {
    title: input.title, style: input.style, chapter: input.chapter, max: input.max, places,
    sentences: sentences.map((s) => ({ id: s.id, tags: tags[s.id] ?? [], text: s.text })),
    characters: input.characters.map(({ name, facts, personality }) => ({ name, facts, personality })),
  }
  let problems: string[] | undefined, board = { beats: [] as StoryboardBeat[], skipped: [] as { noteId: number; reason: string }[] }
  let g: ReturnType<typeof gate> = { ok: [], violations: [], uncovered: [] }, rounds = 0
  for (; rounds <= MAX_RETRIES; rounds++) {
    board = await ai.comicStoryboard({ ...base, ...(problems ? { problems } : {}) })
    const skipped = board.skipped.map((x) => x.noteId)
    g = gate(board.beats.map(toGate), sentences, places, cast, tags, skipped, { james: input.notes.filter((n) => n.james).map((n) => n.id), picture: input.single })
    const over = board.beats.length > input.max ? [`${board.beats.length} beats; at most ${input.max}`] : []
    const list = [...g.violations, ...over, ...g.uncovered.map((id) => `note ${id} is neither drawn nor skipped`)]
    if (!list.length) break
    problems = list.map((v, i) => `${i + 1}. ${v}`)
  }
  // The beats that passed, in the story's order; a beat is an index into board.beats.
  const passing = board.beats.filter((_, i) => !g.violations.some((v) => v.startsWith(`beat ${i + 1}:`)))
  const { kept, cut } = trim(passing, sentences, input.notes, input.max)
  const byId = new Map(sentences.map((s) => [s.id, s]))
  const cites = (bs: StoryboardBeat[]) => new Set(bs.flatMap((b) => b.src.map((id) => byId.get(id)?.noteId)))
  const drawn = cites(kept)
  const skippedWhy = new Map(board.skipped.map((x) => [x.noteId, x.reason]))
  const meanwhile: Meanwhile[] = []
  for (const n of input.notes) {
    if (drawn.has(n.id)) continue
    const dropped = board.beats.some((b) => b.src.some((id) => byId.get(id)?.noteId === n.id))
    const reason = skippedWhy.get(n.id) ?? (cut.some((b) => b.src.some((id) => byId.get(id)?.noteId === n.id)) ? 'no room' : dropped ? 'could not be checked' : 'not drawn')
    meanwhile.push({ ids: [n.id], text: n.text, reason })
  }
  const label = (b: StoryboardBeat) => input.notes.find((n) => n.id === byId.get(b.src[0])?.noteId)?.text.match(/^\[(Loc [^\]]+)\]/)?.[1]
  const beats: ComicBeat[] = kept.map((b) => {
    const gb = toGate(b), loc = label(b), place = places.find((p) => p.id === b.place_id)?.text ?? ''
    const shot = (['wide', 'medium', 'close-up', 'over-the-shoulder', 'low-angle', 'high-angle'] as const).find((x) => x === b.shot) ?? 'medium'
    return {
      src: b.src, scene: gb.scene.slice(0, 300), shot, place: place.slice(0, 120), who: b.cast,
      acting: b.acting.filter((a) => b.cast.includes(a.who)).map((a) => ({ who: a.who, how: fill(a.how, b.cast).slice(0, 80) })),
      caption: gb.caption.slice(0, 120), bubbles: b.bubbles.filter((x) => b.cast.includes(x.who)).map((x) => ({ who: x.who, text: fill(x.text, b.cast).slice(0, 60) })),
      ...(loc ? { loc } : {}),
    }
  })
  return { beats, meanwhile, places: places.map((p) => p.text), rounds, violations: g.violations, sentences, tags }
}
