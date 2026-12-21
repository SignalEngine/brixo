import { describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'
import { CookPanel, moreCue, snapRows, type CookProps } from '../src/desk/CookPanel'
import { alarmJson, cookSig, cookStates, demoOp, hiddenBelow, isCook, paused, previewCook, ringing, running, toLocal, type AnyCook, type CookView } from '../src/desk/cook'

type V = VNode<any>
const L = 1_000_000
const S = cookStates(L) as Record<string, any>
// Components are plain functions here (no DOM): expand them so the walk sees the real elements.
const expand = (n: V): V => {
  if (typeof n.type !== 'function') return n
  const r = (n.type as any)({ ...n.props })
  return Array.isArray(r) ? ({ type: '#frag', props: { children: r } } as V) : r && typeof r === 'object' ? expand(r) : ({ type: '#text', props: { children: r } } as V)
}
const all = (n: unknown, ok: (x: V) => boolean, out: V[] = []): V[] => {
  if (n == null || typeof n !== 'object') return out
  if (Array.isArray(n)) { for (const c of n) all(c, ok, out); return out }
  const v = expand(n as V)
  if (ok(v)) out.push(v)
  return all(v.props?.children, ok, out)
}
const text = (v: unknown): string => v == null || typeof v === 'boolean' ? '' : Array.isArray(v) ? v.map(text).join('') : typeof v === 'object' ? text(expand(v as V).props?.children) : String(v)
const cls = (c: string) => (x: V) => typeof x.props?.class === 'string' && x.props.class.split(' ').includes(c)
const btn = (v: V, t: string) => all(v, (x) => x.type === 'button' && text(x) === t)[0]
const draw = (cook: AnyCook, o: Partial<CookProps> = {}) => {
  const onOp = vi.fn(), onNudge = vi.fn()
  return { v: CookPanel({ cook, now: L, plainLeft: 0, listening: false, busy: null, error: null, onOp, onNudge, onMenu: vi.fn(), ...o }) as V, onOp, onNudge }
}
const one = (v: V, c: string) => text(all(v, cls(c))[0])

describe('the Menu button', () => {
  const rows = (v: V) => all(v, cls('desk-cook-dotrow'))
  it.each(Object.keys(S))('%s: one Menu button, at the end of the bottom row, after the dots, outside their aria-hidden box', (name) => {
    const onMenu = vi.fn(), v = draw(S[name], { onMenu }).v
    const menus = all(v, (x) => x.type === 'button' && x.props['aria-label'] === 'Open the menu')
    expect(menus).toHaveLength(1); expect(rows(v)).toHaveLength(1)
    expect(all(rows(v)[0], (x) => x.props?.['aria-label'] === 'Open the menu')).toHaveLength(1)
    for (const hidden of all(v, (x) => x.props?.['aria-hidden'] === 'true')) expect(all(hidden, (x) => x.props?.['aria-label'] === 'Open the menu')).toHaveLength(0)
    menus[0].props.onClick({ stopPropagation: vi.fn() }); expect(onMenu).toHaveBeenCalledTimes(1)
  })
  it('the step slides keep their dots in that row; split, logged and waiting have the button alone', () => {
    expect(all(rows(draw(S.step).v)[0], cls('desk-cook-dots'))).toHaveLength(1)
    for (const n of ['split', 'logged', 'waiting']) expect(all(rows(draw(S[n]).v)[0], cls('desk-cook-dots')), n).toHaveLength(0)
  })
})

describe('no way to the menu (an app with no toMenu)', () => {
  it.each(['step', 'split', 'logged', 'waiting'])('%s: no Menu button; a step slide keeps its dots, the others have no bottom row', (name) => {
    const v = draw(S[name], { onMenu: undefined }).v
    expect(all(v, (x) => x.props?.['aria-label'] === 'Open the menu')).toHaveLength(0)
    expect(all(v, cls('desk-cook-dotrow'))).toHaveLength(name === 'step' ? 1 : 0)
  })
})

describe('Hide, in Menu\'s place when the menu cannot be opened', () => {
  it.each(['step', 'split', 'logged', 'waiting'])('%s: one Hide button in the bottom row, in the same style, and no Menu', (name) => {
    const onHide = vi.fn(), v = draw(S[name], { onMenu: undefined, onHide }).v
    const hide = all(v, (x) => x.type === 'button' && x.props['aria-label'] === 'Hide the recipe')
    expect(hide).toHaveLength(1); expect(text(hide[0])).toBe('Hide'); expect(hide[0].props.class).toBe('desk-ttt-stop')
    expect(all(all(v, cls('desk-cook-dotrow'))[0], (x) => x.props?.['aria-label'] === 'Hide the recipe')).toHaveLength(1)
    expect(all(v, (x) => x.props?.['aria-label'] === 'Open the menu')).toHaveLength(0)
    hide[0].props.onClick({ stopPropagation: vi.fn() }); expect(onHide).toHaveBeenCalledTimes(1)
  })
})

describe('the Get out hint', () => {
  it('has one short line for a wide screen beside the full one', () => {
    const v = draw(S.getout).v
    expect(text(all(v, cls('desk-cook-hint-wide'))[0])).toBe('Tick what you have, then say next.')
    expect(all(v, cls('desk-cook-hint-tall'))).toHaveLength(1)
  })
})

describe('the rail', () => {
  it('chips are soonest first and amber at 60 s or less', () => {
    const { v } = draw(S.chips3)
    const chips = all(v, cls('desk-cook-chip'))
    expect(chips.map((c) => text(c))).toEqual(['Rice0:48', 'Onion3:10', 'Curry12:05'])
    expect(chips.map((c) => c.props['data-amber'] !== undefined)).toEqual([true, false, false])
  })
  it('the phone\'s own timer is a "Timer" chip; with no chips the title shows', () => {
    expect(text(all(draw(S.step, { plainLeft: 65_000 }).v, cls('desk-cook-chip'))[0])).toBe('Timer1:05')
    expect(one(draw(S.step).v, 'desk-cook-title')).toBe('Chicken curry and rice')
    expect(all(draw(S.chips3).v, cls('desk-cook-title'))).toHaveLength(0)
  })
  it('listening, and the closed-mic hint', () => {
    expect(one(draw(S.step, { listening: true }).v, 'desk-cook-live')).toBe('Listening')
    expect(one(draw(S.step).v, 'desk-cook-live')).toBe('"Brixo, next"')
    expect(all(draw(S.usedask).v, cls('desk-cook-live'))).toHaveLength(0); expect(all(draw(S.missingask).v, cls('desk-cook-live'))).toHaveLength(0) // a question's own hint replaces it
  })
  it('with timers the rail is theirs: compact at 3+, no hint, a dot while listening', () => {
    const rail = (o: Partial<CookProps> = {}) => all(draw(S.chips3, o).v, cls('desk-cook-rail'))[0]
    expect(rail().props['data-many']).toBe('')
    expect(all(draw(S.group).v, cls('desk-cook-rail'))[0].props['data-many']).toBeUndefined()
    expect(all(draw(S.chips3).v, cls('desk-cook-live'))).toHaveLength(0)
    expect(all(draw(S.chips3).v, cls('desk-cook-dot'))).toHaveLength(0)
    expect(all(draw(S.chips3, { listening: true }).v, cls('desk-cook-dot'))).toHaveLength(1)
    expect(rail({ listening: true })).toBeTruthy()
  })
  it('an old phone app with any timer running says its timers will not beep (it is never armed: its bridge cannot cancel, review 2026-11-25)', () => {
    expect(all(draw(S.chips3, { oldApp: true }).v, cls('desk-cook-old'))).toHaveLength(1)
    expect(all(draw(S.group, { oldApp: true }).v, cls('desk-cook-old'))).toHaveLength(1)
    expect(all(draw(S.getout, { oldApp: true }).v, cls('desk-cook-old'))).toHaveLength(0)
    expect(all(draw(S.group).v, cls('desk-cook-old'))).toHaveLength(0)
  })
})

describe('slides', () => {
  it('Step n of N from slide 1; Get out has no count but the ingredient count', () => {
    expect(one(draw(S.step).v, 'desk-cook-n')).toBe('Step 1 of 11')
    expect(one(draw(S.chips3).v, 'desk-cook-n')).toBe('Step 9 of 11')
    expect(one(draw(S.getout).v, 'desk-cook-n')).toBe('Get out · 15')
  })
  it('the Updated tag; "Finding tips…" while research runs', () => {
    expect(all(draw(S.updated).v, cls('desk-cook-tag'))).toHaveLength(1); expect(all(draw(S.step).v, cls('desk-cook-tag'))).toHaveLength(0)
    expect(one(draw(S.tips).v, 'desk-cook-research')).toBe('Finding tips…')
  })
  it('text over 90 characters is drawn smaller (data-long)', () => {
    expect(all(draw(S.long).v, cls('desk-cook-text'))[0].props['data-long']).toBeDefined()
    expect(all(draw(S.step).v, cls('desk-cook-text'))[0].props['data-long']).toBeUndefined()
  })
  it('a tip shows as "Tip: …"', () => expect(one(draw(S.updated).v, 'desk-cook-tip')).toBe('Tip: Bloom the spices in the oil before any liquid goes in.'))
  it('a grouped slide: ticks send tick {i, j}; the first unticked item is the next one', () => {
    const { v, onOp } = draw(S.group)
    const items = all(v, (x) => x.type === 'button' && x.props.class === 'desk-cook-item')
    expect(items).toHaveLength(4); expect(items.map((i) => i.props['aria-pressed'])).toEqual([true, true, false, false])
    expect(items.map((i) => i.props['data-next'] !== undefined)).toEqual([false, false, true, false])
    items[3].props.onClick(); expect(onOp).toHaveBeenCalledWith('tick', { i: 3, j: 3 })
  })
  it('Get out: every ingredient with its tick, the hints, and "All out. Say next." when all are ticked', () => {
    const { v, onOp } = draw(S.getout)
    const items = all(v, cls('desk-cook-item')); expect(items).toHaveLength(15); expect(items.slice(0, 4).map((i) => i.props['aria-pressed'])).toEqual([true, true, true, false])
    items[3].props.onClick(); expect(onOp).toHaveBeenCalledWith('got', { i: 3 })
    expect(one(v, 'desk-cook-hint')).toBe("Tick what you've got. I'll ask about the rest. Say next when done."); expect(all(v, cls('desk-cook-allout'))).toHaveLength(0)
    const full = draw({ ...S.getout, got: Array.from({ length: 15 }, (_, i) => i) }).v
    expect(one(full, 'desk-cook-allout')).toBe('All out. Say next.')
  })
  it('the dots: one per slide, seen up to reached, one current', () => {
    const dots = all(draw({ ...S.step, reached: 5 }).v, (x) => x.type === 'i')
    expect(dots).toHaveLength(12); expect(dots.filter((d) => d.props['data-on'] !== undefined)).toHaveLength(1); expect(dots.filter((d) => d.props['data-seen'] !== undefined)).toHaveLength(6)
  })
})

describe('buttons', () => {
  // no Next button on a step (he swipes); Back is a button too (8 Dec). A swipe left is next, right is back
  const swipe = (v: any, dx: number) => { const b = all(v, cls('desk-cook-body'))[0]; b.props.onPointerDown({ clientX: 300, clientY: 300 }); b.props.onPointerUp({ clientX: 300 + dx, clientY: 300 }) }
  it('no Next button; swipe left sends the next step, right goes back, right on slide 0 does nothing', () => {
    expect(btn(draw(S.step).v, 'Next')).toBeUndefined()
    const { v, onOp } = draw(S.step)
    swipe(v, -200); swipe(v, 200)
    expect(onOp.mock.calls).toEqual([['step', { i: 2 }], ['step', { i: 0 }]])
    const g = draw(S.getout); swipe(g.v, 200); expect(g.onOp).not.toHaveBeenCalled()
  })
  it('the last slide has Finish, which sends finish', () => {
    const { v, onOp } = draw(S.last); expect(btn(v, 'Next')).toBeUndefined(); btn(v, 'Finish').props.onClick(); expect(onOp).toHaveBeenCalledWith('finish', undefined)
  })
  it('timer slide: Start with its length and the hint; Pause and Stop while it runs; Restart after it ended', () => {
    const st = { ...S.step, step: 2, reached: 2 }
    const { v, onOp } = draw(st)
    expect(text(all(v, cls('desk-cook-go'))[0])).toBe('Start 12:00'); expect(one(v, 'desk-cook-hint')).toBe('Say "start the timer"')
    all(v, cls('desk-cook-go'))[0].props.onClick(); expect(onOp).toHaveBeenCalledWith('timer', { i: 2 })
    const run = draw({ ...st, timers: [{ name: 'Rice', endsAt: L + 60_000, seconds: 720, slide: 2 }] }).v
    expect(btn(run, 'Pause rice')).toBeDefined(); expect(btn(run, 'Stop rice')).toBeDefined(); expect(btn(run, 'Running')).toBeUndefined(); expect(all(run, cls('desk-cook-hint'))).toHaveLength(0)
    const ended = draw({ ...st, timers: [{ name: 'Rice', endsAt: L - 1000, seconds: 720, slide: 2, stoppedAt: L - 500 }] }).v
    expect(text(all(ended, cls('desk-cook-go'))[0])).toBe('Restart 12:00')
    expect(all(draw(S.step).v, cls('desk-cook-go'))).toHaveLength(0) // no timer on slide 1
  })
  it('swiping on from a timer slide with its timer not started moves on and nudges that slide', () => {
    const { v, onOp, onNudge } = draw({ ...S.step, step: 2, reached: 2 })
    swipe(v, -200); expect(onOp).toHaveBeenCalledWith('step', { i: 3 }); expect(onNudge).toHaveBeenCalledWith(2)
    expect(all(draw({ ...S.step, step: 2, reached: 2 }, { nudge: 2 }).v, cls('desk-cook-go'))[0].props['data-nudge']).toBeDefined()
  })
  it('the old Done cooking button is only for a v1 row', () => {
    expect(btn(draw(S.v1).v, 'Done cooking')).toBeDefined(); expect(btn(draw(S.step).v, 'Done cooking')).toBeUndefined()
  })
  it('an error shows', () => expect(one(draw(S.step, { error: "Hub didn't answer" }).v, 'desk-cook-err')).toBe("Hub didn't answer"))
})

describe('a timer that ended takes the screen', () => {
  it('done1: the name, what to do next, the slide he is on, and the other running timer', () => {
    const { v } = draw(S.done1)
    expect(one(v, 'desk-cook-done-name')).toBe('RICE'); expect(one(v, 'desk-cook-done-label')).toBe('TIMER DONE')
    expect(one(v, 'desk-cook-done-after')).toBe('Take the rice off the heat')
    expect(one(v, 'desk-cook-done-step')).toBe("You're on step 4: Fry the onion in 1 tbsp oil over a medium heat until soft.")
    expect(one(v, 'desk-cook-done-others')).toBe('Onion')
  })
  it('done2: both ended, the first fills the screen and the other is named', () => {
    const { v } = draw(S.done2)
    expect(one(v, 'desk-cook-done-name')).toBe('RICE'); expect(one(v, 'desk-cook-done-also')).toBe('Also done: ONION')
  })
  it('a timer with no "after" shows only where he is; Stop sends timerStop with the name', () => {
    const c = { ...S.done1, timers: [{ name: '10 min', endsAt: L - 1000, seconds: 600, slide: null }] }
    const { v, onOp } = draw(c)
    expect(all(v, cls('desk-cook-done-after'))).toHaveLength(0); expect(one(v, 'desk-cook-done-step')).toContain("You're on step")
    btn(v, 'Stop').props.onClick(); expect(onOp).toHaveBeenCalledWith('timerStop', { name: '10 min' })
    const d = draw(S.done1); btn(d.v, 'Stop').props.onClick(); expect(d.onOp).toHaveBeenCalledWith('timerStop', { name: 'Rice' })
  })
})

describe('done cooking: split and logged', () => {
  it('split 50/50 shows 984 kcal twice and three options, 50/50 pressed', () => {
    const { v } = draw(S.split)
    expect(all(v, cls('desk-cook-big')).map(text)).toEqual(['984 kcal', '984 kcal'])
    const seg = all(v, (x) => x.type === 'button' && /^You \d+ \/ Her/.test(text(x)))
    expect(seg.map(text)).toEqual(['You 50 / Her 50', 'You 60 / Her 40', 'You 70 / Her 30']); expect(seg.map((b) => b.props['aria-pressed'])).toEqual([true, false, false])
  })
  it('split 60 shows 1181 kcal and 787 kcal', () => expect(all(draw(S.split60).v, cls('desk-cook-big')).map(text)).toEqual(['1181 kcal', '787 kcal']))
  it('the buttons send split, log and skip; busy reads Logging…', () => {
    const { v, onOp } = draw(S.split)
    btn(v, 'You 60 / Her 40').props.onClick(); btn(v, 'Log mine, send hers').props.onClick(); btn(v, "Don't log").props.onClick()
    expect(onOp.mock.calls).toEqual([['split', { v: 0.6 }], ['log'], ['skip']])
    const b = btn(draw(S.split, { busy: 'log' }).v, 'Logging…'); expect(b.props.disabled).toBe(true)
    expect(one(draw(S.split, { error: "Couldn't log. Try again." }).v, 'desk-cook-err')).toBe("Couldn't log. Try again.")
  })
  it('1 person: Log it, no her column, no options', () => {
    const one1 = { ...S.split, recipe: { ...S.split.recipe, people: 1 }, split: 1 }
    const { v } = draw(one1)
    expect(btn(v, 'Log it')).toBeDefined(); expect(all(v, cls('desk-cook-col'))).toHaveLength(1); expect(all(v, cls('desk-cook-seg'))).toHaveLength(0)
  })
  it('logged: the numbers, where hers are, and Close sends stop', () => {
    const { v, onOp } = draw(S.logged)
    expect(one(v, 'desk-cook-logged')).toBe('Logged'); expect(one(v, 'desk-cook-big')).toBe('984 kcal · 52 g protein'); expect(one(v, 'desk-cook-hint')).toBe("Hers: 984 kcal · 52 g protein. It's in the Hub app chat, with a Copy button.")
    btn(v, 'Close').props.onClick(); expect(onOp).toHaveBeenCalledWith('stop')
  })
})

describe('waiting for the recipe', () => {
  it('shows his words and "Getting your recipe…"', () => {
    const v = draw(S.waiting).v
    expect(one(v, 'desk-cook-dish')).toBe('chicken curry'); expect(one(v, 'desk-cook-hint')).toBe('Getting your recipe…')
  })
  it('people still open: "How many people?" and "Say a number"', () => {
    const v = draw(S.waitingq).v
    expect(one(v, 'desk-cook-n')).toBe('How many people?'); expect(one(v, 'desk-cook-hint')).toBe('Say a number')
  })
})

describe('isCook', () => {
  it('accepts every state in the sheet; drops anything malformed and the v1 shape', () => {
    for (const [k, c] of Object.entries(S)) if (k !== 'waiting' && k !== 'waitingq') expect(isCook(c), k).toBe(true)
    const bad: unknown[] = [null, {}, { ...S.step, step: 99 }, { ...S.step, got: ['x'] }, { ...S.step, v: 1 }, { title: 'x', recipe: { steps: [] } }, { ...S.step, timers: [{ name: 5 }] }]
    for (const b of bad) expect(isCook(b)).toBe(false)
  })
})
void ({} as CookView)

describe('cooking v3 on the face', () => {
  const withIds = (c: CookView): CookView => ({ ...c, recipe: { ...c.recipe, ingredients: c.recipe.ingredients.map((g, i) => ({ ...g, id: `i${i}` })) } })
  it('Get out shows the kcal each under the header; the clamp adds "as low as it goes"; kcal 0 hides it', () => {
    expect(one(draw(S.getout).v, 'desk-cook-kcal')).toBe('≈ 984 kcal each · serves 2')
    expect(one(draw({ ...S.getout, target: 500, clamped: true }).v, 'desk-cook-kcal')).toBe('≈ 984 kcal each · serves 2 · as low as it goes') // a v2/v3 save
    expect(one(draw({ ...S.getout, target: 500, clamped: 'low' }).v, 'desk-cook-kcal')).toBe('≈ 984 kcal each · serves 2 · as low as it goes')
    expect(one(draw({ ...S.getout, target: 500, clamped: 'high' }).v, 'desk-cook-kcal')).toBe('≈ 984 kcal each · serves 2 · as high as it goes')
    expect(all(draw({ ...S.getout, recipe: { ...S.getout.recipe, totals: { kcal: 0, proteinG: 0 } } }).v, cls('desk-cook-kcal'))).toHaveLength(0)
    expect(all(draw(S.step).v, cls('desk-cook-kcal'))).toHaveLength(0) // only on Get out
  })
  it('the calorie question waits on the face: "Calories each?" and "Say a number, or skip"', () => {
    const v = draw({ ...S.waiting, asking: 'kcal' }).v
    expect(one(v, 'desk-cook-n')).toBe('Calories each?'); expect(one(v, 'desk-cook-hint')).toBe('Say a number, or skip'); expect(one(v, 'desk-cook-dish')).toBe('chicken curry')
  })
  it('the missing question: "Checking swaps…" while empty, then the question and its hint, "Adapting…" while the model works', () => {
    expect(one(draw({ ...S.getout, missing: { ids: ['i3'], line: '', tries: 0 } }).v, 'desk-cook-hint')).toBe('Checking swaps…')
    const q = draw({ ...S.getout, missing: { ids: ['i3'], line: 'No chicken? Tofu, or leave it out? …and 2 more.', tries: 0 } }).v
    expect(one(q, 'desk-cook-ask')).toBe('No chicken? Tofu, or leave it out? …and 2 more.')
    expect(one(q, 'desk-cook-hint')).toBe('Or say "Brixo, leave it out", "I\'ve got it", or a swap'); expect(all(q, cls('desk-cook-allout'))).toHaveLength(0)
    const a = draw({ ...S.getout, missing: { ids: ['i3'], line: 'No chicken?', tries: 1 } }).v
    expect(one(a, 'desk-cook-hint')).toBe('Changing the recipe, up to 10 seconds…'); expect(all(a, cls('desk-cook-ask'))).toHaveLength(0)
  })
  it('the used-up question shows on the finish screen with the named items', () => {
    const c = withIds({ ...S.last, usedAsk: { ids: ['i0', 'i2'], line: 'Used up the chicken breast and the rice?', tries: 0 } })
    const v = draw(c).v
    expect(one(v, 'desk-cook-ask')).toBe('Used up the chicken breast and the rice?')
    expect(all(v, cls('desk-cook-item')).map((x) => text(x))).toEqual([c.recipe.ingredients[0].item, c.recipe.ingredients[2].item])
    expect(one(v, 'desk-cook-hint')).toBe('Or say "Brixo, yes", no, or "just the chicken"')
  })
  it('isCook still accepts a v3 cook and a waiting stub with asking', () => {
    expect(isCook({ ...S.getout, target: 500, missing: { ids: [], line: '', tries: 0 } })).toBe(true)
  })
})

describe('looks pass (2026-11-26)', () => {
  const rows = (v: V) => all(v, cls('desk-cook-item'))
  it('ticked rows collapse into one "✓ N got" row at the top; a tap opens the full list, a second tap closes it', () => {
    const v = draw(S.getout).v, list = all(v, cls('desk-cook-list'))[0]
    const first = all(list, (x) => x.type === 'li')[0]
    expect(text(first)).toBe('✓ 3 got')
    expect(all(list, (x) => x.type === 'li' && x.props['data-got'] !== undefined)).toHaveLength(3)
    expect(rows(v).map((x) => text(x))[3]).toContain(S.getout.recipe.ingredients[3].item) // recipe order, every row still there
    const sum = all(v, cls('desk-cook-sum'))[0]
    expect(sum.props['aria-expanded']).toBe('false')
    const attrs: Record<string, string> = {}
    const ul = { toggleAttribute: (n: string) => (n in attrs ? (delete attrs[n], false) : ((attrs[n] = ''), true)), nextElementSibling: null }
    const el = { closest: () => ul, setAttribute: (n: string, x: string) => { attrs[n] = x } }
    sum.props.onClick({ currentTarget: el }); expect(attrs).toEqual({ 'data-open': '', 'aria-expanded': 'true' })
    sum.props.onClick({ currentTarget: el }); expect(attrs).toEqual({ 'aria-expanded': 'false' })
  })
  it('nothing ticked: no summary row; all ticked: the summary row and "All out"', () => {
    expect(all(draw({ ...S.getout, got: [] }).v, cls('desk-cook-sum'))).toHaveLength(0)
    const full = draw({ ...S.getout, got: Array.from({ length: 15 }, (_, i) => i) }).v
    expect(one(full, 'desk-cook-sum')).toBe('✓ 15 got'); expect(one(full, 'desk-cook-allout')).toBe('All out. Say next.')
  })
  it('the missing question shows only its unticked rows, no summary, no kcal line; a tap keeps the recipe index', () => {
    const { v, onOp } = draw(S.missingask)
    expect(rows(v)).toHaveLength(2); expect(text(rows(v)[1])).toContain('coconut milk')
    expect(all(v, cls('desk-cook-sum'))).toHaveLength(0); expect(all(v, cls('desk-cook-kcal'))).toHaveLength(0)
    rows(v)[1].props.onClick(); expect(onOp).toHaveBeenCalledWith('got', { i: 6 })
    expect(rows(draw({ ...S.missingask, got: [...S.missingask.got, 1] }).v)).toHaveLength(1)
    expect(rows(draw(S.adapting).v)).toHaveLength(2) // while it changes the recipe the same rows stay (8 Dec)
  })
  it('used up: plain rows with no checkbox, no kcal line', () => {
    const v = draw(S.usedask).v
    expect(rows(v)).toHaveLength(2); expect(all(v, cls('desk-cook-box'))).toHaveLength(0); expect(all(v, cls('desk-cook-kcal'))).toHaveLength(0)
  })
  it('one missing item: the labels are singular', () => {
    const v = draw({ ...S.missingask, missing: { ids: ['i1'], line: "No basmati rice? Leave it out, or tick what you've got.", tries: 0 } }).v
    expect(btn(v, 'Leave it out')).toBeDefined(); expect(btn(v, "I've got it")).toBeDefined()
  })
  it('the title may wrap on Get out with no timers only', () => {
    const wrap = (c: AnyCook, o: Partial<CookProps> = {}) => all(draw(c, o).v, cls('desk-cook-title'))[0].props['data-wrap']
    expect(wrap(S.getout)).toBe(''); expect(wrap(S.step)).toBeUndefined()
  })
  it('a cook on screen at first paint is solid (no fade); otherwise the card fades', () => {
    expect(all(draw(S.getout, { solid: true }).v, cls('desk-cook'))[0].props['data-solid']).toBe('')
    expect(all(draw(S.getout).v, cls('desk-cook'))[0].props['data-solid']).toBeUndefined()
  })
  // a list with a 1 px top border and 35 px of room; like a browser, unsnapping a list scrolled to its end pulls the scroll back
  const listOf = (heights: number[], scroll = 0) => {
    const cue = { hidden: true, textContent: '' }, content = heights.reduce((a, b) => a + b, 0)
    let max = '', at = scroll
    const list = {
      style: { get maxHeight() { return max }, set maxHeight(v: string) { max = v; at = Math.min(at, content - list.clientHeight) } },
      get scrollTop() { return at }, set scrollTop(v: number) { at = Math.max(0, Math.min(v, content - list.clientHeight)) },
      scrollHeight: content, get offsetHeight() { return max ? parseFloat(max) : 36 }, get clientHeight() { return list.offsetHeight - 1 },
      nextElementSibling: cue, getBoundingClientRect: () => ({ top: 100, bottom: 100 + list.offsetHeight }),
      children: [{ getBoundingClientRect: () => ({ height: 0, bottom: 0 }) }, // a collapsed ticked row
        ...heights.map((h, i) => ({ getBoundingClientRect: () => ({ height: h, bottom: 101 + heights.slice(0, i + 1).reduce((a, b) => a + b, 0) - at }) }))],
    }
    return list
  }
  const snap = (list: ReturnType<typeof listOf>) => { snapRows(list as unknown as HTMLElement); return list.style.maxHeight }
  it('the list ends at the bottom of the last row that fits, with rows of mixed height', () => {
    expect(snap(listOf([10, 10, 10, 10, 10, 10, 10, 10]))).toBe('31px') // 3 rows + the border
    expect(snap(listOf([10, 10, 20, 10, 10]))).toBe('21px') // the two-line third row does not fit: the list ends above it
    expect(snap(listOf([20, 10, 10, 10]))).toBe('31px') // a two-line first row
    expect(snap(listOf([10, 20, 10, 10]))).toBe('31px') // a two-line row that fits exactly
    expect(snap(listOf([10, 10]))).toBe('') // no overflow: no snap
  })
  it('a redraw keeps the scroll place and snaps to the rows in view there; a scroll never re-measures', () => {
    const mid = listOf([10, 10, 20, 10, 10, 10], 10)
    expect(snap(mid)).toBe('31px'); expect(mid.scrollTop).toBe(10) // in view from 10: rows of 10 and 20
    const end = listOf([10, 10, 20, 10, 10, 10], 0); snap(end); end.scrollTop = 999
    const place = end.scrollTop; snap(end); expect(end.scrollTop).toBe(place)
    mid.style.maxHeight = 'kept'; moreCue(mid as unknown as HTMLElement); expect(mid.style.maxHeight).toBe('kept')
  })
})

describe('answer buttons', () => {
  const labels = (v: V) => all(v, (x) => x.type === 'button' && x.props.class === 'desk-cook-btn').map(text)
  const tap = (cook: AnyCook, label: string) => { const d = draw(cook); btn(d.v, label).props.onClick(); return d.onOp.mock.calls[0] }
  it('the missing question: Leave them out and I\'ve got them', () => {
    expect(labels(draw(S.missingask).v)).toEqual(['Leave them out', "I've got them"])
    expect(tap(S.missingask, 'Leave them out')).toEqual(['missingLeave']); expect(tap(S.missingask, "I've got them")).toEqual(['missingGot'])
  })
  it('cannot be left out: Carry on (step 1) and Stop cooking', () => {
    const c = { ...S.missingask, missing: { ...S.missingask.missing, line: 'It needs the rice. Tap carry on, or stop cooking.' } }
    expect(labels(draw(c).v)).toEqual(['Carry on', 'Stop cooking'])
    expect(tap(c, 'Carry on')).toEqual(['step', { i: 1 }]); expect(tap(c, 'Stop cooking')).toEqual(['stop'])
    const v = { ...S.missingask, missing: { ...S.missingask.missing, line: 'It needs the rice. Say carry on, or stop cooking.' } } // opened by voice
    expect(labels(draw(v).v)).toEqual(['Carry on', 'Stop cooking']); expect(one(draw(v).v, 'desk-cook-hint')).toBe('Or say "Brixo, carry on" or "stop cooking"')
  })
  it('while it adapts or checks swaps there is nothing to tap', () => {
    expect(labels(draw(S.adapting).v)).toEqual([]); expect(one(draw(S.adapting).v, 'desk-cook-hint')).toBe('Changing the recipe, up to 10 seconds…')
    expect(labels(draw({ ...S.missingask, missing: { ids: ['i1'], line: '', tries: 0 } }).v)).toEqual([])
  })
  it('Get out with no question: Next goes to step 1', () => {
    expect(labels(draw(S.getout).v)).toEqual(['Next']); expect(tap(S.getout, 'Next')).toEqual(['step', { i: 1 }])
  })
  it('used up: Yes, used up and No take the place of Finish', () => {
    expect(labels(draw(S.usedask).v)).toEqual(['Yes, used up', 'No'])
    expect(tap(S.usedask, 'Yes, used up')).toEqual(['usedYes']); expect(tap(S.usedask, 'No')).toEqual(['usedNo'])
  })
  it('the note shows under step 1 only', () => {
    const note = "Couldn't change the recipe. Carrying on as written."
    expect(one(draw({ ...S.step, note }).v, 'desk-cook-note')).toBe(note)
    expect(all(draw({ ...S.step, step: 2, reached: 2, note }).v, cls('desk-cook-note'))).toHaveLength(0)
    expect(all(draw(S.step).v, cls('desk-cook-note'))).toHaveLength(0)
  })
  it('the three question previews are cooks the face accepts', () => {
    for (const k of ['missingask', 'adapting', 'usedask']) expect(isCook(previewCook(k)), k).toBe(true)
    expect(previewCook('missingask')).toMatchObject({ step: 0, missing: { tries: 0 } })
    expect((previewCook('missingask') as CookView).got).toHaveLength(13)
    expect(previewCook('adapting')).toMatchObject({ missing: { tries: 1 } })
    expect(previewCook('usedask')).toMatchObject({ step: 11, usedAsk: { ids: ['i0', 'i1'] } })
  })
})

describe('what Hub sends', () => {
  it('toLocal keeps the note', () => expect(toLocal({ ...S.step, note: 'x' }, L)).toMatchObject({ note: 'x' }))
})

describe('the "+N more" cue', () => {
  // a list 3 rows tall holding 8 rows of 10 px
  const fake = (scrollTop: number, rows = 8) => {
    const cue = { hidden: false, textContent: '' }
    const list = { scrollHeight: rows * 10, clientHeight: 30, scrollTop, nextElementSibling: cue, getBoundingClientRect: () => ({ bottom: 30 }), children: Array.from({ length: rows }, (_, i) => ({ getBoundingClientRect: () => ({ bottom: (i + 1) * 10 - scrollTop }) })) }
    moreCue(list as unknown as HTMLElement)
    return cue
  }
  it('counts every row not fully in view; a row cut by the fold counts (design-gate 2026-11-26)', () => {
    expect(hiddenBelow([10, 20, 30, 35, 45], 30)).toBe(2); expect(hiddenBelow([10, 20, 31], 30)).toBe(0)
    expect(fake(0)).toEqual({ hidden: false, textContent: '+5 more ↓' }); expect(fake(25)).toEqual({ hidden: false, textContent: '+3 more ↓' })
  })
  it('hidden at the end of the list, and when it does not overflow', () => {
    expect(fake(50).hidden).toBe(true); expect(fake(0, 3).hidden).toBe(true)
  })
  it('Get out wires it to the list draw and scroll', () => {
    const v = draw(S.getout).v, list = all(v, cls('desk-cook-list'))[0]
    const cue = { hidden: true, textContent: '' }
    const el = { scrollHeight: 80, clientHeight: 30, scrollTop: 0, nextElementSibling: cue, getBoundingClientRect: () => ({ bottom: 30 }), children: [{ getBoundingClientRect: () => ({ bottom: 50 }) }] }
    ;(list as any).ref(el); expect(cue.textContent).toBe('+1 more ↓')
    cue.textContent = ''; list.props.onScroll({ currentTarget: el }); expect(cue.textContent).toBe('+1 more ↓')
    expect(all(v, cls('desk-cook-more'))).toHaveLength(1)
  })
})

describe('timer pause, resume and stop', () => {
  const rice = { name: 'Rice', endsAt: L + 252_000, seconds: 720, slide: 2 }
  const onion = { name: 'Onion', endsAt: L + 100_000, seconds: 300, slide: 4 }
  const held = { ...rice, endsAt: L - 9000, pausedLeft: 252_000 }
  const at = (timers: any[], o: object = {}) => ({ ...S.step, step: 2, reached: 4, timers, ...o }) as CookView
  const row = (v: V) => all(all(v, cls('desk-cook-timer-row'))[0], (x) => x.type === 'button').map(text)
  const chips = (v: V) => all(v, cls('desk-cook-chip'))

  it('the slide\'s running timer: Pause then Stop, by name', () => {
    const { v, onOp } = draw(at([rice]))
    expect(row(v)).toEqual(['Pause rice', 'Stop rice'])
    btn(v, 'Pause rice').props.onClick(); btn(v, 'Stop rice').props.onClick()
    expect(onOp.mock.calls).toEqual([['timerPause', { name: 'Rice' }], ['timerStop', { name: 'Rice' }]])
  })
  it('the slide\'s paused timer: Resume then Stop; it does not ring', () => {
    const { v, onOp } = draw(at([held]))
    expect(row(v)).toEqual(['Resume rice', 'Stop rice']); expect(all(v, cls('desk-cook-done'))).toHaveLength(0)
    btn(v, 'Resume rice').props.onClick(); expect(onOp).toHaveBeenCalledWith('timerResume', { name: 'Rice' })
  })
  it('a paused chip shows its frozen time and a pause mark; it comes after the running ones', () => {
    const v = draw(at([held, onion])).v
    expect(chips(v).map(text)).toEqual(['Onion1:40', '‖Rice4:12'])
    expect(chips(v)[1].props['data-paused']).toBeDefined(); expect(chips(v)[0].props['data-paused']).toBeUndefined()
  })
  it('a chip is a button: a tap picks that timer and sends nothing', () => {
    const onPick = vi.fn(), { v, onOp } = draw(at([rice, onion]), { onPick })
    const c = chips(v)[0]
    expect(c.type).toBe('button'); expect(c.props['aria-label']).toBe('Onion, 1:40 left, tap for buttons')
    c.props.onClick(); expect(onPick).toHaveBeenCalledWith('Onion'); expect(onOp).not.toHaveBeenCalled()
    expect(chips(draw(at([held]), { onPick }).v)[0].props['aria-label']).toBe('Rice paused, 4:12 left, tap for buttons')
  })
  it('the picked timer takes the foot row, on any step', () => {
    expect(row(draw(at([rice, onion]), { picked: 'Onion' }).v)).toEqual(['Pause onion', 'Stop onion'])
    expect(row(draw(at([held], { step: 1 }), { picked: 'Rice' }).v)).toEqual(['Resume rice', 'Stop rice'])
    expect(row(draw(at([rice, onion]), { picked: 'Gone' }).v)).toEqual(['Pause rice', 'Stop rice']) // a pick that no longer exists
    expect(all(draw(at([rice], { step: 1 })).v, cls('desk-cook-timer-row'))).toHaveLength(0)
  })
  it('split, logged and the used-up question have no foot timer row, so their chips are not buttons', () => {
    for (const n of ['split', 'logged', 'usedask']) {
      const v = draw({ ...S[n], timers: [rice] }, { onPick: vi.fn() }).v
      expect(chips(v).map((c) => c.type), n).toEqual(['span']); expect(all(v, cls('desk-cook-timer-row')), n).toHaveLength(0)
    }
  })
  it('the data: paused is neither running nor ringing, the phone alarm drops it, and a pause is a change', () => {
    const c = at([held, onion])
    expect(running(c, L).map((t) => t.name)).toEqual(['Onion']); expect(ringing(c, L)).toEqual([]); expect(paused(c).map((t) => t.name)).toEqual(['Rice'])
    expect(JSON.parse(alarmJson(c, L))).toEqual({ run: [{ name: 'Onion', inMs: 100_000 }], ring: 0 })
    expect(cookSig(c, L)).not.toBe(cookSig(at([rice, onion]), L))
    expect(isCook(c)).toBe(true); expect(isCook(at([{ ...held, pausedLeft: 'x' }]))).toBe(false)
    expect((toLocal(c, L - 5000) as CookView).timers[0].pausedLeft).toBe(252_000) // a length, not a clock time
  })
  it('the preview ops: pause, resume, stop a paused one, and no second Start over it', () => {
    const p = demoOp(at([rice]), 'timerPause', { name: 'Rice' }, L, false)!
    expect(p.timers[0].pausedLeft).toBe(252_000)
    const r = demoOp(p, 'timerResume', { name: 'Rice' }, L + 60_000, false)!
    expect(r.timers[0]).toEqual({ ...rice, endsAt: L + 312_000 }); expect('pausedLeft' in r.timers[0]).toBe(false)
    expect(demoOp(at([held]), 'timerStop', { name: 'Rice' }, L, false)!.timers).toEqual([])
    expect(demoOp(at([held]), 'timer', { i: 2 }, L, false)!.timers).toEqual([held])
    const rung = at([{ ...rice, endsAt: L - 1 }])
    expect(demoOp(rung, 'timerPause', { name: 'Rice' }, L, false)!.timers).toEqual(rung.timers)
  })
  it('the state sheet has paused: its own timer paused, one other running, on a step', () => {
    const c = S.paused as CookView, own = c.recipe.slides[c.step].timer!.name
    expect(c.step).toBeGreaterThan(0); expect(paused(c).map((t) => t.name)).toEqual([own]); expect(running(c, L)).toHaveLength(1); expect(ringing(c, L)).toHaveLength(0)
  })
})

describe('the Back button', () => {
  const back = (c: AnyCook) => all(all(draw(c).v, cls('desk-cook-dotrow'))[0], (x) => x.type === 'button' && text(x) === 'Back')[0]
  it('is first in the bottom row on a step, and goes where the swipe goes', () => {
    const { v, onOp } = draw(S.step)
    const first = all(all(v, cls('desk-cook-dotrow'))[0], (x) => x.type === 'button')[0]
    expect(text(first)).toBe('Back'); expect(first.props.class).toBe('desk-ttt-stop desk-cook-back')
    first.props.onClick({ stopPropagation: vi.fn() }); expect(onOp).toHaveBeenCalledWith('step', { i: 0 })
  })
  it('on slide 0 only with a place to go back to', () => {
    expect(back(S.getout)).toBeUndefined()
    const { v, onOp } = draw({ ...S.getout, from: 3 })
    btn(v, 'Back').props.onClick({ stopPropagation: vi.fn() }); expect(onOp).toHaveBeenCalledWith('step', { i: 3 })
  })
  it('not while a question is open or the recipe is changing, and not on split', () => {
    for (const n of ['missingask', 'adapting', 'usedask']) expect(back(S[n]), n).toBeUndefined()
    expect(back({ ...S.step, missing: { ids: [], line: '', tries: 0 } })).toBeUndefined()
    expect(back(S.split)).toBeUndefined()
  })
})

describe('the ingredient list while the recipe changes', () => {
  const names = (c: AnyCook) => all(draw(c).v, cls('desk-cook-item')).map(text)
  it('shows only the asked rows while checking and while adapting', () => {
    const asked = names(S.missingask)
    expect(asked.length).toBeGreaterThan(0); expect(asked.length).toBeLessThan(S.getout.recipe.ingredients.length)
    expect(names(S.adapting)).toEqual(asked)
    expect(names({ ...S.adapting, missing: { ...S.adapting.missing, line: '', tries: 0 } })).toEqual(asked)
    expect(all(draw(S.adapting).v, cls('desk-cook-btn'))).toHaveLength(0)
  })
  it('shows the full list when none of the asked rows is left', () => {
    expect(names({ ...S.adapting, missing: { ...S.adapting.missing, ids: ['gone'] } })).toHaveLength(S.getout.recipe.ingredients.length)
  })
})

describe('"+N more" is a button', () => {
  const tap = (state: string, reduced: boolean) => {
    vi.stubGlobal('matchMedia', () => ({ matches: reduced }))
    const more = all(draw(S[state]).v, cls('desk-cook-more'))[0], scrollBy = vi.fn()
    expect(more.type).toBe('button')
    more.props.onClick({ currentTarget: { previousElementSibling: { clientHeight: 405, scrollBy } } })
    vi.unstubAllGlobals()
    return scrollBy
  }
  it.each(['getout', 'usedask'])('%s: a tap scrolls the list down by what is on screen, smoothly', (state) => expect(tap(state, false)).toHaveBeenCalledWith({ top: 405, behavior: 'smooth' }))
  it('jumps when he asked for less motion', () => expect(tap('getout', true)).toHaveBeenCalledWith({ top: 405, behavior: 'auto' }))
})
