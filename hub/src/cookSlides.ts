import { TIMER_MAX_S, TIMER_MIN_S } from './deskCards.js'
import { parseQty, slideTexts } from './cookScale.js'

// Cooking mode v2 (docs/superpowers/plans/2026-11-24-cooking-v2-plan.md): the recipe is a list of slides, slide 0 is always "Get out".
// Pure: types, parsing of the model's JSON, the order check, totals, and the v1 migration. No clock, no db.

export type IngBase = { qty: string; kcal: number; proteinG: number }
/** id: the slug slides use in {id} tokens. scale: the amount follows the calorie target. base: the amount before any scaling. */
export type Ingredient = { id: string; item: string; qty: string; kcal: number; proteinG: number; scale?: true; base?: IngBase; added?: true; updated?: true }
export type SlideTimer = { name: string; seconds: number; after?: string }
export type SlideItem = { item: string; how: string }
export type Slide = { text: string; tip?: string; timer?: SlideTimer; items?: SlideItem[]; during?: string; updated?: true; getout?: true }
export type Photo = { url: string; page: string; file: string }
export type Recipe = { title: string; people: number; ingredients: Ingredient[]; slides: Slide[]; totals: { kcal: number; proteinG: number }; photo?: Photo }
export type CookTimer = { name: string; endsAt: number; seconds: number; slide: number | null; stoppedAt?: number; pausedLeft?: number }
export type Cook = {
  v: 2; id: string; recipe: Recipe
  step: number; reached: number; from?: number
  got: number[]; done: number[]; ticks: Record<string, number[]>
  timers: CookTimer[]
  stage: 'cook' | 'split' | 'logged'; split: number
  researched: 'pending' | 'done' | 'failed' | 'off'
  logged?: { at: string; logId: number; kcal: number; proteinG: number }
  at: string; started?: boolean; v1?: true
  /** v3: kcal each he asked for (absent: none), the clamp bit, the held missing-items and used-up questions. */
  target?: number; clamped?: 'low' | 'high'
  missing?: { ids: string[]; line: string; tries: number }; usedAsk?: { ids: string[]; line: string; tries: number }
  /** A one-shot line shown under step 1 (a tap whose recipe change failed); the next op clears it. */
  note?: string
}
/** Between his ask and the recipe landing: the face shows his words and "Getting your recipe…" (people null: the question is still open). */
export type WaitingCook = { v: 2; id: string; stage: 'waiting'; recipe: null; dish: string; people: number | null; at: string; asking?: 'kcal' } // asking: people is known and the calorie question is open
export type Draft = { title: string; ingredients: Ingredient[]; slides: Slide[] }
export const GETOUT: Slide = { text: 'Get out', getout: true }
export type WasSlide = Slide & { was?: number | null }

const str = (v: unknown, max: number, min = 1): string | null => {
  if (typeof v !== 'string') return null
  const s = v.trim().replace(/\s+/g, ' ')
  return s.length >= min && s.length <= max ? s : null
}
const num = (v: unknown, lo: number, hi: number): number | null => (typeof v === 'number' && Number.isFinite(v) && v >= lo && v <= hi ? v : null)
const idxs = (v: unknown, n: number): number[] => (Array.isArray(v) ? [...new Set(v.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < n))].sort((a, b) => a - b) : [])

export function parseIngredients(v: unknown, min: number, max: number): Ingredient[] | null {
  if (!Array.isArray(v) || v.length < min || v.length > max) return null
  const out: Ingredient[] = [], used = new Set<string>()
  for (const x of v) {
    const o = (x ?? {}) as Record<string, unknown>
    const item = str(o.item, 60), qty = o.qty === '' ? '' : str(o.qty, 30)
    const kcal = num(o.kcal, 0, 6000), proteinG = num(o.proteinG, 0, 600)
    if (!item || qty === null || kcal === null || !Number.isInteger(kcal) || proteinG === null) return null
    let id = typeof o.id === 'string' && /^[a-z0-9-]{1,24}$/.test(o.id) && !used.has(o.id) ? o.id : `i${out.length}`
    if (used.has(id)) id = `i${out.length}x`
    used.add(id)
    const b = (o.base ?? null) as Record<string, unknown> | null
    const base = b && typeof b.qty === 'string' && typeof b.kcal === 'number' && typeof b.proteinG === 'number' ? { qty: b.qty.slice(0, 30), kcal: b.kcal, proteinG: b.proteinG } : null
    out.push({ id, item, qty, kcal, proteinG: Math.round(proteinG), ...(o.scale === true ? { scale: true as const } : {}), ...(base ? { base } : {}), ...(o.added === true ? { added: true as const } : {}), ...(o.updated === true ? { updated: true as const } : {}) })
  }
  return out
}

/** The model's slides, checked field by field. null: any bad field (no half recipe on the screen). `keepWas`: research slides carry the number of the slide they replace. */
export function parseSlides(v: unknown, min: number, max: number, keepWas = false): WasSlide[] | null {
  if (!Array.isArray(v) || v.length < min || v.length > max) return null
  const out: WasSlide[] = []
  for (const x of v) {
    const o = (x ?? {}) as Record<string, unknown>
    const text = str(o.text, 140)
    if (!text) return null
    const s: WasSlide = { text }
    if (o.tip !== null && o.tip !== undefined) { const tip = str(o.tip, 120); if (!tip) return null; s.tip = tip }
    const name = o.timerName, mins = o.timerMinutes
    if ((name === null || name === undefined) !== (mins === null || mins === undefined)) return null
    if (name !== null && name !== undefined) {
      const n = str(name, 14), m = num(mins, 0, TIMER_MAX_S / 60)
      if (!n || m === null || m <= 0) return null
      s.timer = { name: n, seconds: Math.max(TIMER_MIN_S, Math.round(m * 60)) }
      if (typeof o.after === 'string' && o.after.trim()) s.timer.after = o.after.trim().replace(/\s+/g, ' ').slice(0, 60)
    }
    if (o.items !== null && o.items !== undefined) {
      if (!Array.isArray(o.items) || o.items.length < 2 || o.items.length > 6) return null
      const items: SlideItem[] = []
      for (const it of o.items) {
        const q = (it ?? {}) as Record<string, unknown>
        const item = str(q.item, 40), how = q.how === '' ? '' : str(q.how, 30)
        if (!item || how === null) return null
        items.push({ item, how })
      }
      s.items = items
    }
    if (o.during !== null && o.during !== undefined) { const d = str(o.during, 14); if (!d) return null; s.during = d }
    if (keepWas) s.was = Number.isInteger(o.was) ? (o.was as number) : null
    out.push(s)
  }
  return out
}

export function parseDraft(v: unknown): Draft | null {
  const o = (v ?? {}) as Record<string, unknown>
  const title = str(o.title, 60)
  const ingredients = parseIngredients(o.ingredients, 1, 25), slides = parseSlides(o.slides, 3, 20)
  return title && ingredients && slides ? { title, ingredients, slides } : null
}

/** An ingredient name as the voice matcher reads it: lower case, plurals folded. */
export const words = (s: string) => s.toLowerCase().match(/[a-z]+/g)?.map((w) => w.replace(/(?:es|s)$/, '')) ?? []
export const nameKey = (s: string): string => words(s).join(' ')
const key = (s: string) => s.toLowerCase()
const TOKEN = /\{([^{}]*)\}/g
/** v3: a slide writes an amount as {id}, never as a number; an unknown {id} is a problem. */
function amountProblems(s: Slide, i: number, ings: Ingredient[]): string[] {
  const out: string[] = [], ids = new Set(ings.map((x) => x.id))
  for (const t of slideTexts(s)) {
    for (const m of t.matchAll(TOKEN)) if (!ids.has(m[1].split(':')[0])) out.push(`slide ${i} uses unknown {${m[1]}}`)
    for (const g of ings) {
      const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const item = `(?:${(g.item.toLowerCase().match(/[a-z]{3,}/g) ?? ['x']).map((w) => esc(w.replace(/s$/, ''))).join('|')})[a-z]*`
      for (const qs of new Set([g.qty, g.base?.qty])) { // the shown amount and the base amount both count as a literal
        const q = g.scale && qs ? parseQty(qs) : null
        if (!q || !qs) continue
        const num = q.unit === 'count' ? String(q.n) : esc(qs.trim()).replace(/ /g, '\\s?')
        const lit = `(?<![\\d.½¼¾])${num}\\s+(?:of\\s+)?(?:[a-z]+\\s+){0,2}${item}|${item}[\\s,:(-]+(?:[a-z]+\\s+)?(?<![\\d.½¼¾])${num}(?![\\w])`
        if (!new RegExp(lit, 'i').test(t)) continue
        out.push(`slide ${i} writes the amount of ${g.item}; use {${g.id}}`)
      }
    }
  }
  return [...new Set(out)]
}

/** Problems with the slide order; empty when good. */
export function checkSlides(slides: Slide[], ings?: Ingredient[]): string[] {
  const out: string[] = [], started = new Set<string>(), seen = new Set<string>()
  slides.forEach((s, i) => {
    if (ings) out.push(...amountProblems(s, i, ings))
    if (s.during && !started.has(key(s.during))) out.push(`slide ${i}: during "${s.during}" is not a timer started on an earlier slide`)
    if (s.timer) {
      if (seen.has(key(s.timer.name))) out.push(`duplicate timer name: ${s.timer.name}`)
      seen.add(key(s.timer.name)); started.add(key(s.timer.name))
    }
  })
  return out
}

/** A slide that writes a literal amount for a scalable ingredient pins it: the ingredient loses `scale`, so the slide and the list always agree. The one pin step: the recipe writer and the three merges all call it. */
export function pinLiterals<I extends Ingredient>(slides: Slide[], ings: I[]): I[] {
  const pinned = new Set(checkSlides(slides, ings).map((p) => /use \{([^{}]+)\}$/.exec(p)?.[1]).filter(Boolean))
  return pinned.size ? ings.map(({ scale, ...i }) => (pinned.has(i.id) || !scale ? i : { ...i, scale }) as I) : ings
}

/** The fallback order: every `during` removed, repeated timer names numbered. Always passes checkSlides. */
export function plainOrder(slides: Slide[]): Slide[] {
  const used = new Map<string, number>()
  return slides.map((s) => {
    const { during: _d, ...rest } = s
    if (!rest.timer) return rest
    const k = key(rest.timer.name), n = (used.get(k) ?? 0) + 1
    used.set(k, n)
    if (n === 1) return rest
    const suffix = ` ${n}`
    return { ...rest, timer: { ...rest.timer, name: rest.timer.name.slice(0, 14 - suffix.length) + suffix } }
  })
}

export const totals = (ings: Ingredient[]) => ({ kcal: Math.round(ings.reduce((a, i) => a + i.kcal, 0)), proteinG: Math.round(ings.reduce((a, i) => a + i.proteinG, 0)) })
export const buildRecipe = (d: Draft, people: number): Recipe => ({ title: d.title, people, ingredients: d.ingredients, slides: [GETOUT, ...d.slides], totals: totals(d.ingredients) })
export const newCook = (r: Recipe, at: string, id: string): Cook => ({
  v: 2, id, recipe: r, step: 0, reached: 0, got: [], done: [], ticks: {}, timers: [], stage: 'cook',
  split: r.people === 1 ? 1 : r.people === 2 ? 0.5 : 1 / r.people, researched: 'pending', at,
})

function parseSavedSlide(x: unknown): Slide | null {
  const o = (x ?? {}) as Record<string, unknown>
  const text = str(o.text, 220)
  if (!text) return null
  const s: Slide = { text }
  if (typeof o.tip === 'string' && o.tip) s.tip = o.tip.slice(0, 120)
  const t = o.timer as Record<string, unknown> | undefined
  if (t) {
    const name = str(t.name, 14), seconds = num(t.seconds, TIMER_MIN_S, TIMER_MAX_S)
    if (!name || seconds === null) return null
    s.timer = { name, seconds, ...(typeof t.after === 'string' && t.after ? { after: t.after.slice(0, 60) } : {}) }
  }
  if (Array.isArray(o.items)) {
    const items = o.items.flatMap((i) => { const q = (i ?? {}) as Record<string, unknown>; const item = str(q.item, 40); return item ? [{ item, how: typeof q.how === 'string' ? q.how.slice(0, 30) : '' }] : [] })
    if (items.length) s.items = items
  }
  if (typeof o.during === 'string' && o.during) s.during = o.during.slice(0, 14)
  if (o.updated === true) s.updated = true
  if (o.getout === true) s.getout = true
  return s
}

export function parseWaiting(v: unknown): WaitingCook | null {
  const o = (v ?? {}) as Record<string, unknown>
  const dish = str(o.dish, 80), id = str(o.id, 40)
  if (o.v !== 2 || o.stage !== 'waiting' || !dish || !id || typeof o.at !== 'string') return null
  return { v: 2, id, stage: 'waiting', recipe: null, dish, people: Number.isInteger(o.people) ? (o.people as number) : null, at: o.at, ...(o.asking === 'kcal' ? { asking: 'kcal' as const } : {}) }
}

/** A saved v2 row, checked field by field. null: not a usable cook. */
export function parseCook(v: unknown): Cook | null {
  const o = (v ?? {}) as Record<string, unknown>
  if (o.v !== 2) return null
  const r = (o.recipe ?? {}) as Record<string, unknown>
  const title = str(r.title, 60), id = str(o.id, 40)
  if (!title || !id || !Array.isArray(r.slides) || !Array.isArray(r.ingredients) || !r.slides.length) return null
  const slides: Slide[] = []
  for (const s of r.slides) { const p = parseSavedSlide(s); if (!p) return null; slides.push(p) }
  const ingredients = parseIngredients(r.ingredients, 0, 40)
  if (!ingredients) return null
  const people = Number.isInteger(r.people) && (r.people as number) >= 1 && (r.people as number) <= 20 ? (r.people as number) : 2
  const rt = (r.totals ?? {}) as Record<string, unknown>
  const recipe: Recipe = { title, people, ingredients, slides, totals: { kcal: num(rt.kcal, 0, 1e6) ?? totals(ingredients).kcal, proteinG: num(rt.proteinG, 0, 1e5) ?? totals(ingredients).proteinG } }
  const ph = r.photo as Record<string, unknown> | undefined
  if (ph && typeof ph.url === 'string' && typeof ph.page === 'string' && typeof ph.file === 'string') recipe.photo = { url: ph.url, page: ph.page, file: ph.file }
  const timers: CookTimer[] = []
  for (const x of Array.isArray(o.timers) ? o.timers : []) {
    const t = (x ?? {}) as Record<string, unknown>
    const name = str(t.name, 40), endsAt = num(t.endsAt, 0, 1e15), seconds = num(t.seconds, 0, TIMER_MAX_S)
    if (!name || endsAt === null || seconds === null) continue
    const pausedLeft = num(t.pausedLeft, 0, TIMER_MAX_S * 1000)
    timers.push({ ...(pausedLeft === null ? {} : { pausedLeft }), name, endsAt, seconds, slide: Number.isInteger(t.slide) && (t.slide as number) >= 0 && (t.slide as number) < slides.length ? (t.slide as number) : null, ...(typeof t.stoppedAt === 'number' ? { stoppedAt: t.stoppedAt } : {}) })
  }
  const stage = o.stage === 'split' || o.stage === 'logged' ? o.stage : 'cook'
  const step = Number.isInteger(o.step) && (o.step as number) >= 0 && (o.step as number) < slides.length ? (o.step as number) : 0
  const reached = Math.min(slides.length - 1, Math.max(step, Number.isInteger(o.reached) && (o.reached as number) >= 0 ? (o.reached as number) : 0))
  const ticks: Record<string, number[]> = {}
  for (const [k, val] of Object.entries((o.ticks ?? {}) as Record<string, unknown>)) {
    const i = Number(k)
    if (Number.isInteger(i) && i >= 0 && i < slides.length) { const n = slides[i].items?.length ?? 0; const l = idxs(val, n); if (l.length) ticks[k] = l }
  }
  const lg = o.logged as Record<string, unknown> | undefined
  const researched = o.researched === 'done' || o.researched === 'failed' || o.researched === 'off' ? o.researched : 'pending'
  return {
    v: 2, id, recipe, step, reached, ...(Number.isInteger(o.from) && (o.from as number) >= 0 && (o.from as number) < slides.length ? { from: o.from as number } : {}),
    got: idxs(o.got, ingredients.length), done: idxs(o.done, slides.length), ticks, timers, stage,
    split: num(o.split, 0, 1) ?? 0.5, researched,
    ...(lg && typeof lg.at === 'string' && typeof lg.logId === 'number' && typeof lg.kcal === 'number' && typeof lg.proteinG === 'number' ? { logged: { at: lg.at, logId: lg.logId, kcal: lg.kcal, proteinG: lg.proteinG } } : {}),
    at: typeof o.at === 'string' ? o.at : '', ...(o.started === true ? { started: true } : {}), ...(o.v1 === true ? { v1: true as const } : {}),
    ...(num(o.target, 1, 6000) !== null ? { target: o.target as number } : {}), ...(o.clamped === 'high' ? { clamped: 'high' as const } : o.clamped === 'low' || o.clamped === true ? { clamped: 'low' as const } : {}),
    ...heldAsk(o.missing, ingredients, 'missing'), ...heldAsk(o.usedAsk, ingredients, 'usedAsk'),
    ...(str(o.note, 120) ? { note: str(o.note, 120)! } : {}),
  }
}

/** A saved held question: ids that exist, the shown line, the misses so far. */
function heldAsk(v: unknown, ings: Ingredient[], key: 'missing' | 'usedAsk'): Partial<Pick<Cook, 'missing' | 'usedAsk'>> {
  const h = (v ?? {}) as Record<string, unknown>
  if (!Array.isArray(h.ids)) return {}
  const have = new Set(ings.map((i) => i.id)), ids = h.ids.filter((x): x is string => typeof x === 'string' && have.has(x))
  if (!ids.length) return {}
  return { [key]: { ids, line: typeof h.line === 'string' ? h.line.slice(0, 200) : '', tries: Number.isInteger(h.tries) ? (h.tries as number) : 0 } }
}

/** A v1 row (recipe.steps, no `v`) as a v2 cook. */
export function migrateV1(v: unknown): Cook | null {
  const o = (v ?? {}) as Record<string, unknown>
  const r = (o.recipe ?? {}) as Record<string, unknown>
  if (o.v !== undefined || !Array.isArray(r.steps) || !Array.isArray(r.ingredients) || !r.steps.length) return null
  const title = str(r.title, 60)
  if (!title) return null
  const ingredients: Ingredient[] = []
  for (const i of r.ingredients) { const q = (i ?? {}) as Record<string, unknown>; const item = str(q.item, 60); if (!item) return null; ingredients.push({ id: `i${ingredients.length}`, item, qty: typeof q.qty === 'string' ? q.qty.slice(0, 30) : '', kcal: 0, proteinG: 0 }) }
  const slides: Slide[] = [GETOUT], steps = r.steps as unknown[]
  for (let i = 0; i < steps.length; i++) {
    const s = (steps[i] ?? {}) as Record<string, unknown>
    const text = str(s.text, 220)
    if (!text) return null
    slides.push({ text, ...(typeof s.seconds === 'number' && s.seconds >= TIMER_MIN_S && s.seconds <= TIMER_MAX_S ? { timer: { name: `Step ${i + 1}`, seconds: s.seconds } } : {}) })
  }
  const people = Number.isInteger(r.serves) && (r.serves as number) >= 1 && (r.serves as number) <= 20 ? (r.serves as number) : 2
  const step = Number.isInteger(o.step) && (o.step as number) >= 0 && (o.step as number) < steps.length ? (o.step as number) + 1 : 0
  const done = Array.isArray(o.done) ? [...new Set(o.done.filter((i): i is number => Number.isInteger(i) && i >= 0 && i < steps.length).map((i) => i + 1))].sort((a, b) => a - b) : []
  return {
    v: 2, id: 'v1', recipe: { title, people, ingredients, slides, totals: { kcal: 0, proteinG: 0 } }, step, reached: step,
    got: idxs(o.got, ingredients.length), done, ticks: {}, timers: [], stage: 'cook', split: 1, researched: 'off',
    at: typeof o.at === 'string' ? o.at : '', ...(o.started === true ? { started: true } : {}), v1: true,
  }
}
