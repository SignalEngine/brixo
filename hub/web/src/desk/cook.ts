// Cooking mode on the face (cooking v2): the cook Hub saved (hub/src/cookSlides.ts Cook), drawn by CookPanel. Hub owns it; the face only draws it and sends taps.
// Web does not import Hub source, so the types are repeated here. Every time in a CookView is in THIS phone's clock (toLocal shifts Hub's).
export type Ing = { id?: string; item: string; qty: string; kcal: number; proteinG: number; added?: true; updated?: true }
export type SlideT = { name: string; seconds: number; after?: string }
export type Slide = { text: string; tip?: string; timer?: SlideT; items?: { item: string; how: string }[]; during?: string; updated?: true; getout?: true }
export type CTimer = { name: string; endsAt: number; seconds: number; slide: number | null; stoppedAt?: number; pausedLeft?: number } // pausedLeft: ms still to run; endsAt is stale then
export type CookView = {
  v: 2; id: string; stage: 'cook' | 'split' | 'logged'
  recipe: { title: string; people: number; ingredients: Ing[]; slides: Slide[]; totals: { kcal: number; proteinG: number }; photo?: { url: string; page: string; file?: string } }
  step: number; reached: number; from?: number
  got: number[]; done: number[]; ticks: Record<string, number[]>
  timers: CTimer[]; split: number
  researched: 'pending' | 'done' | 'failed' | 'off'
  logged?: { kcal: number; proteinG: number }
  at: string; started?: boolean; v1?: true; now: number
  target?: number; clamped?: true | 'low' | 'high' // v3: kcal each he asked for; the clamp bit
  missing?: { ids: string[]; line: string; tries: number } // the missing-items question: line '' = checking swaps, tries > 0 = adapting
  usedAsk?: { ids: string[]; line: string; tries: number } // the used-up question at the end
  note?: string // one-shot line under step 1: a tap whose recipe change failed
}
/** Between his ask and the recipe landing. people null: "How many people?" is still open. */
export type WaitingView = { v: 2; id: string; stage: 'waiting'; recipe: null; dish: string; people: number | null; at: string; now: number; asking?: 'kcal' } // asking: people is known and "Calories each?" is open
export type AnyCook = CookView | WaitingView
export type Op = 'got' | 'tick' | 'done' | 'step' | 'timer' | 'timerStop' | 'timerPause' | 'timerResume' | 'finish' | 'split' | 'log' | 'skip' | 'stop' | 'missingGot' | 'missingLeave' | 'usedYes' | 'usedNo'
export type OpArg = { i?: number; j?: number; name?: string; v?: number }

const isList = (v: unknown, ok: (x: any) => boolean) => Array.isArray(v) && v.every(ok)
const isInt = (n: unknown): n is number => Number.isInteger(n)
/** What Hub sent, checked: anything malformed is no cook (the face falls back to the plain face). */
export function isCook(v: unknown): v is CookView {
  const c = v as CookView
  if (!c || typeof c !== 'object' || c.v !== 2 || !c.recipe || typeof c.recipe.title !== 'string') return false
  const r = c.recipe
  return (c.stage === 'cook' || c.stage === 'split' || c.stage === 'logged') && typeof c.id === 'string'
    && isList(r.ingredients, (i) => typeof i?.item === 'string' && typeof i?.qty === 'string' && typeof i?.kcal === 'number' && typeof i?.proteinG === 'number')
    && isList(r.slides, (s) => typeof s?.text === 'string') && r.slides.length > 0 && isInt(r.people) && !!r.totals && typeof r.totals.kcal === 'number' && typeof r.totals.proteinG === 'number'
    && isInt(c.step) && c.step >= 0 && c.step < r.slides.length && isInt(c.reached) && c.reached >= 0 && c.reached < r.slides.length
    && isList(c.got, isInt) && isList(c.done, isInt) && !!c.ticks && typeof c.ticks === 'object' && Object.values(c.ticks).every((l) => isList(l, isInt))
    && isList(c.timers, (t) => typeof t?.name === 'string' && typeof t?.endsAt === 'number' && typeof t?.seconds === 'number' && (t.stoppedAt === undefined || typeof t.stoppedAt === 'number') && (t.pausedLeft === undefined || typeof t.pausedLeft === 'number'))
    && typeof c.split === 'number' && typeof c.now === 'number'
}
export const isWaiting = (v: unknown): v is WaitingView => { const w = v as WaitingView; return !!w && typeof w === 'object' && w.v === 2 && w.stage === 'waiting' && typeof w.dish === 'string' && (w.people === null || isInt(w.people)) && typeof w.now === 'number' }

/** Hub's cook with every end time moved into this phone's clock (the phone's clock may differ from Hub's). Null when malformed. */
export function toLocal(v: unknown, clock = Date.now()): AnyCook | null {
  if (isWaiting(v)) return { ...v, now: clock }
  if (!isCook(v)) return null
  const d = v.now - clock
  return { ...v, now: clock, timers: v.timers.map((t) => ({ ...t, endsAt: t.endsAt - d, ...(t.stoppedAt !== undefined ? { stoppedAt: t.stoppedAt - d } : {}) })) }
}

const ticking = (c: CookView): CTimer[] => c.timers.filter((t) => !t.stoppedAt && t.pausedLeft === undefined).sort((a, b) => a.endsAt - b.endsAt)
export const running = (c: CookView, now: number): CTimer[] => ticking(c).filter((t) => t.endsAt > now)
export const ringing = (c: CookView, now: number): CTimer[] => ticking(c).filter((t) => t.endsAt <= now)
export const paused = (c: CookView): CTimer[] => c.timers.filter((t) => !t.stoppedAt && t.pausedLeft !== undefined).sort((a, b) => a.pausedLeft! - b.pausedLeft!)
/** The first slide after the one that started this timer, skipping the slides done while it runs. */
/** What counts as the same recipe on screen: everything but the clock (`now`, and end times that move a few ms with each read), plus which timers
 *  are ringing. A change is a cook event: it brings a hidden recipe back. */
export const cookSig = (c: AnyCook, now: number): string =>
  JSON.stringify(c, (k, v) => (k === 'now' || k === 'endsAt' ? undefined : k === 'stoppedAt' ? true
    : v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v)) + // keys sorted: Hub builds the same cook in different key orders
    (c.stage === 'waiting' ? '' : ringing(c, now).map((t) => t.name).join())
export const timerNext = (c: CookView, t: CTimer): string | null => (t.slide === null ? null : c.recipe.slides.slice(t.slide + 1).find((s) => s.during?.toLowerCase() !== t.name.toLowerCase())?.text ?? null)
/** Rows that start at or below the list's bottom edge: the ones he cannot see at all. */
/** Rows not fully in view: a row cut by the fold counts as hidden (design-gate 2026-11-26). */
export const hiddenBelow = (rowBottoms: number[], fold: number): number => rowBottoms.filter((bottom) => bottom > fold + 1).length

export const textSize = (text: string): 'big' | 'long' => (text.length > 90 ? 'long' : 'big')

type Nums = { kcal: number; proteinG: number }
/** His share and hers from the totals and the split. Two people: 50/50, 60/40, 70/30. Three or more: Equal or "I had more" (1.5 shares). */
export function shares(c: CookView): { you: Nums; her: Nums | null; options: { v: number; label: string }[] } {
  const t = c.recipe.totals, p = c.recipe.people, round = (x: number) => Math.round(x)
  const you = { kcal: round(t.kcal * c.split), proteinG: round(t.proteinG * c.split) }
  if (p === 1) return { you, her: null, options: [] }
  if (p === 2) return { you, her: { kcal: round(t.kcal * (1 - c.split)), proteinG: round(t.proteinG * (1 - c.split)) }, options: [0.5, 0.6, 0.7].map((v) => ({ v, label: 'You ' + round(v * 100) + ' / Her ' + round((1 - v) * 100) })) }
  const f = (1 - c.split) / (p - 1)
  return { you, her: { kcal: round(t.kcal * f), proteinG: round(t.proteinG * f) }, options: [1 / p, 1.5 / p].map((v) => ({ v, label: 'You ' + round(v * 100) + '%' })) }
}

/** What the phone app is told: the running timers as ms from now, and how many ring. The signature changes only when that does. */
export const alarmJson = (c: CookView | null, now: number): string => JSON.stringify({ run: c ? running(c, now).map((t) => ({ name: t.name, inMs: t.endsAt - now })) : [], ring: c ? ringing(c, now).length : 0 })
export const alarmSig = (c: CookView | null, now: number): string => (c ? running(c, now).map((t) => t.name + ':' + t.endsAt).join() + '|' + ringing(c, now).length : '|0')

// ---- fixtures: real content (15 ingredients, 11 slides), for the state sheet (?desk=1&cook=<key>) and the tests ----
const ING: Ing[] = ([
  ['chicken thighs', '400 g', 720, 76], ['basmati rice', '150 g', 530, 13], ['onion', '1 large', 60, 2], ['garlic', '3 cloves', 12, 1], ['ginger', '20 g', 16, 0], ['chopped tomatoes', '400 g', 90, 5], ['coconut milk', '200 ml', 340, 3],
  ['curry powder', '2 tbsp', 40, 2], ['olive oil', '1 tbsp', 120, 0], ['salt', 'to taste', 0, 0], ['fresh coriander', '15 g', 4, 0], ['lime', '1', 10, 0], ['natural yoghurt', '2 tbsp', 20, 2], ['chilli flakes', '1 tsp', 6, 0], ['black pepper', 'to taste', 0, 0],
] as const).map(([item, qty, kcal, proteinG]) => ({ item, qty, kcal, proteinG }))
const SLIDES: Slide[] = [
  { text: 'Get out', getout: true },
  { text: 'Rinse 150 g rice until the water runs clear.' },
  { text: 'Put the rice on with 300 ml water, lid on, lowest heat.', timer: { name: 'Rice', seconds: 720, after: 'Take the rice off the heat' } },
  { text: 'While the rice cooks, prep:', items: [{ item: 'onion', how: 'finely diced' }, { item: 'garlic', how: 'crushed' }, { item: 'ginger', how: 'grated' }, { item: 'chicken thighs', how: 'bite-size pieces' }], during: 'Rice' },
  { text: 'Fry the onion in 1 tbsp oil over a medium heat until soft.', tip: 'A pinch of salt now stops the onion catching.', timer: { name: 'Onion', seconds: 300, after: 'Add the garlic and ginger' }, during: 'Rice' },
  { text: 'Add the garlic, ginger and 2 tbsp curry powder. Stir for one minute.', during: 'Rice' },
  { text: 'Add the chicken and brown it on all sides.' },
  { text: 'Pour in 400 g tomatoes and 200 ml coconut milk. Simmer, lid off.', timer: { name: 'Curry', seconds: 900, after: 'Stir in the yoghurt' } },
  { text: 'Take the rice off the heat and leave the lid on.', during: 'Curry' },
  { text: 'Chop the coriander and cut the lime into wedges.', during: 'Curry' },
  { text: 'Stir in 2 tbsp yoghurt, then season with salt and pepper.' },
  { text: 'Serve the curry over the rice with coriander and lime.' },
]
const LONG = 'Stir the onion, garlic and ginger into the hot oil, then add the curry powder and keep it moving for a full minute so nothing sticks.' // 138 chars
export function cookStates(L: number): Record<string, AnyCook> {
  const base: CookView = { v: 2, id: 'demo', stage: 'cook', recipe: { title: 'Chicken curry and rice', people: 2, ingredients: ING, slides: SLIDES, totals: { kcal: 1968, proteinG: 104 } }, step: 0, reached: 0, got: [], done: [], ticks: {}, timers: [], split: 0.5, researched: 'done', at: '', now: L }
  const at = (step: number, o: Partial<CookView> = {}): CookView => ({ ...base, step, reached: Math.max(step, o.reached ?? 0), ...o })
  const t = (name: string, ms: number, slide: number, seconds: number): CTimer => ({ name, endsAt: L + ms, seconds, slide })
  const split = at(11, { stage: 'split' })
  const v1: CookView = { v: 2, id: 'v1', stage: 'cook', v1: true, researched: 'off', split: 1, step: 2, reached: 2, got: [0], done: [1], ticks: {}, timers: [], at: '', now: L, recipe: { title: 'Pesto pasta', people: 2, totals: { kcal: 0, proteinG: 0 },
    ingredients: [{ item: 'basil leaves', qty: '50 g', kcal: 0, proteinG: 0 }, { item: 'pine nuts', qty: '30 g', kcal: 0, proteinG: 0 }, { item: 'spaghetti', qty: '200 g', kcal: 0, proteinG: 0 }],
    slides: [{ text: 'Get out', getout: true }, { text: 'Toast the pine nuts in a dry pan until golden.', timer: { name: 'Step 1', seconds: 180 } }, { text: 'Blend basil, nuts, garlic and parmesan, then stream in the oil.' }, { text: 'Boil the spaghetti in well-salted water.', timer: { name: 'Step 3', seconds: 600 } }] } }
  // the question states: ids on the ingredients, as Hub sends them
  const ided = { ...base.recipe, ingredients: ING.map((g, i) => ({ ...g, id: `i${i}` })) }
  const allBut = (off: number[]) => ING.flatMap((_, i) => (off.includes(i) ? [] : [i]))
  const noRice = { ids: ['i1', 'i6'], line: "No basmati rice and coconut milk? Leave them out, or tick what you've got.", tries: 0 }
  return {
    getout: at(0, { got: [0, 1, 2] }),
    tips: at(0, { got: [0, 1, 2], researched: 'pending' }),
    missingask: at(0, { recipe: ided, got: allBut([1, 6]), missing: noRice }),
    adapting: at(0, { recipe: ided, got: allBut([1, 6]), missing: { ...noRice, tries: 1 } }),
    usedask: at(11, { recipe: ided, got: allBut([]), usedAsk: { ids: ['i0', 'i1'], line: 'Used up the chicken thighs and the basmati rice?', tries: 0 } }),
    paused: at(4, { timers: [{ ...t('Onion', 0, 4, 300), pausedLeft: 252_000 }, t('Rice', 400_000, 2, 720)] }),
    step: at(1),
    long: at(1, { recipe: { ...base.recipe, slides: SLIDES.map((s, i) => (i === 1 ? { ...s, text: LONG } : s)) } }),
    group: at(3, { ticks: { '3': [0, 1] }, timers: [t('Rice', 560_000, 2, 720)] }),
    chips3: at(9, { timers: [t('Rice', 48_000, 2, 720), t('Onion', 190_000, 4, 300), t('Curry', 725_000, 7, 900)] }),
    updated: at(5, { recipe: { ...base.recipe, slides: SLIDES.map((s, i) => (i === 5 ? { ...s, updated: true, tip: 'Bloom the spices in the oil before any liquid goes in.' } : s)) } }),
    done1: at(4, { timers: [t('Rice', -2000, 2, 720), t('Onion', 130_000, 4, 300)] }),
    done2: at(5, { timers: [t('Rice', -5000, 2, 720), t('Onion', -2000, 4, 300)] }),
    last: at(11),
    split, split60: { ...split, split: 0.6 }, logged: { ...split, stage: 'logged', logged: { kcal: 984, proteinG: 52 } },
    v1,
    demo: at(0),
    waiting: { v: 2, id: 'waiting', stage: 'waiting', recipe: null, dish: 'chicken curry', people: 2, at: '', now: L },
    waitingq: { v: 2, id: 'waiting', stage: 'waiting', recipe: null, dish: 'chicken curry', people: null, at: '', now: L },
  }
}
export const COOK_STATES = cookStates(Date.now())
export const COOK_DEMO = COOK_STATES.step as CookView
/** ?cook=<key> in a plain browser: a known key, else the step state ("1" and anything unknown). */
export const previewCook = (key: string | null): AnyCook | null => (key ? ((COOK_STATES as Record<string, AnyCook | undefined>)[key] ?? COOK_DEMO) : null)

/** The plain-browser preview only: a local copy of Hub's op table (hub/src/deskApi.ts). With fast, a started timer lasts ceil(seconds / 60) seconds. */
export function demoOp(c: CookView, op: Op, arg: OpArg, now: number, fast: boolean): CookView | null {
  const i = arg.i ?? -1, slide = c.recipe.slides[c.step], p = c.recipe.people
  const flip = (l: number[], n: number) => (i < 0 || i >= n ? l : l.includes(i) ? l.filter((x) => x !== i) : [...l, i].sort((a, b) => a - b))
  const out = (o: Partial<CookView>): CookView => ({ ...c, ...o, now })
  switch (op) {
    case 'got': return out({ got: flip(c.got, c.recipe.ingredients.length) })
    case 'tick': {
      const j = arg.j ?? -1
      if (i !== c.step || !slide?.items || j < 0 || j >= slide.items.length) return out({})
      const cur = c.ticks[String(i)] ?? []
      return out({ ticks: { ...c.ticks, [String(i)]: cur.includes(j) ? cur.filter((x) => x !== j) : [...cur, j].sort((a, b) => a - b) } })
    }
    case 'done': return out({ done: flip(c.done, c.recipe.slides.length) })
    case 'step': { if (i < 0 || i >= c.recipe.slides.length) return out({}); const n = out({ step: i, reached: Math.max(c.reached, i), started: true }); delete n.from; return n }
    case 'timer': {
      if (i !== c.step || !slide?.timer) return out({})
      if ([...running(c, now), ...paused(c)].some((x) => x.name.toLowerCase() === slide.timer!.name.toLowerCase())) return out({})
      const secs = fast ? Math.ceil(slide.timer.seconds / 60) : slide.timer.seconds
      return out({ timers: [...c.timers.filter((x) => x.name.toLowerCase() !== slide.timer!.name.toLowerCase()), { name: slide.timer.name, endsAt: now + secs * 1000, seconds: secs, slide: i }] })
    }
    case 'timerStop': return out({ timers: c.timers.flatMap((x) => (x.name !== arg.name || x.stoppedAt ? [x] : x.pausedLeft === undefined && x.endsAt <= now ? [{ ...x, stoppedAt: now }] : [])) })
    case 'timerPause': return out({ timers: c.timers.map((x) => (x.name === arg.name && !x.stoppedAt && x.pausedLeft === undefined && x.endsAt > now ? { ...x, pausedLeft: x.endsAt - now } : x)) })
    case 'timerResume': return out({ timers: c.timers.map((x) => { if (x.name !== arg.name || x.pausedLeft === undefined) return x; const { pausedLeft, ...rest } = x; return { ...rest, endsAt: now + pausedLeft } }) })
    // the preview has no model and no kitchen list: Hub's answers when those are not wired
    case 'missingGot': { if (!c.missing) return out({}); const n = out({ got: c.recipe.ingredients.map((_, k) => k), step: 1, reached: Math.max(c.reached, 1), started: true }); delete n.missing; return n }
    case 'missingLeave': { if (!c.missing) return out({}); const n = out({ step: 1, reached: Math.max(c.reached, 1), started: true }); delete n.missing; return n }
    case 'usedYes': case 'usedNo': { if (!c.usedAsk) return out({}); const n = out({ stage: 'split' }); delete n.usedAsk; return n }
    case 'finish': return c.stage !== 'cook' ? out({}) : c.v1 || c.recipe.totals.kcal === 0 ? null : out({ stage: 'split' })
    case 'split': {
      const v = arg.v ?? NaN, near = (a: number, b: number) => Math.abs(a - b) < 1e-6
      const ok = p === 2 ? [0.5, 0.6, 0.7].some((x) => near(v, x)) : p >= 3 ? near(v, 1 / p) || near(v, 1.5 / p) : false
      return out(c.stage === 'split' && ok ? { split: v } : {})
    }
    case 'log': return c.stage === 'split' ? out({ stage: 'logged', logged: shares(c).you }) : out({})
    case 'skip': return c.stage === 'split' ? null : out({})
    case 'stop': return null
  }
}
