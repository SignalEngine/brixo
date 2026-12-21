import { describe, expect, it } from 'vitest'
import { askedPeople, cookModeAsk, dishAnswer, cookCmd, cookLook, cookLookAsk, labelStep, parseLabel, LABEL_FAIL, LABEL_NO_COOK, cookPhrase, cookStep, createRecipeWriter, CHECK_RETRY, loadCook, loadCookState, peopleAnswer, readyLine, recipeAsk, saveCook, stepLine, COOK_IDLE_MS, type Cook, type Recipe } from '../src/cooking.js'
import { buildRecipe, GETOUT, newCook } from '../src/cookSlides.js'
import { openDb } from '../src/db.js'

const ing = (item: string, qty: string, kcal = 0, proteinG = 0) => ({ id: item.toLowerCase().replace(/[^a-z0-9]+/g, '-'), item, qty, kcal, proteinG })
const R: Recipe = buildRecipe({
  title: 'Pesto pasta',
  ingredients: [ing('basil leaves', '50 g', 230, 3), ing('pine nuts', '30 g', 200, 4), ing('garlic', '1 clove', 4, 0), ing('spaghetti', '200 g', 700, 24)],
  slides: [{ text: 'Toast the pine nuts', timer: { name: 'Nuts', seconds: 180 } }, { text: 'Blend the pesto' }, { text: 'Boil the spaghetti', timer: { name: 'Pasta', seconds: 600 } }],
}, 2)
const AT = '2026-11-22T18:00:00.000Z'
const NOW = Date.parse(AT)
const cook = (o: Partial<Cook> = {}): Cook => ({ ...newCook(R, AT, 'c1'), step: 1, reached: 1, started: true, ...o })

describe('recipe ask (by code)', () => {
  it.each([
    ['How do you make the perfect pesto pasta sauce?', 'the perfect pesto pasta sauce'],
    ['Jarvis, how do I make a carbonara', 'a carbonara'],
    ['Start cooking mode for carbonara with tagliatelle and a splash of cream, Italian style', 'carbonara with tagliatelle and a splash of cream, Italian style'],
    ['Recipe for banana bread please.', 'banana bread'],
    ["What's a good recipe for chicken curry?", 'chicken curry'],
    ["Let's cook spaghetti bolognese tonight", 'spaghetti bolognese'],
    ['Find me a quick omelette recipe', 'omelette'],
    ['Teach me how to make pancakes', 'pancakes'],
    ['How do I make chicken curry for two', 'chicken curry'],
    ['How do I make chicken curry for four people tonight', 'chicken curry'],
    ['how do I make lasagne just for me', 'lasagne'],
    ["I'm making carbonara.", 'carbonara'],
    ["I'm going to be cooking a chilli for two", 'a chilli'],
    ["We're having fajitas tonight", 'fajitas'],
    ['Cook mode for curry', 'curry'],
    ['Let’s cook spaghetti bolognese', 'spaghetti bolognese'],
  ])('%s -> %s', (said, dish) => expect(recipeAsk(said)).toBe(dish))

  it.each([
    "What's for dinner?", 'What should I cook tonight?', 'How do you make a note?', "Let's make a plan for tomorrow", 'How do you make it louder',
    'How much protein is in pesto?', 'I had pesto pasta for lunch', 'Add pesto to the shopping list',
    "We're having guests for dinner", "I'm making some notes", "I'm making nothing tonight",     "I'm making a mess", "I'm making sure it works", "We're having a meeting", "I'm having a shower",
    "I'm gonna be making carbonara, tagliatelle, and with a little bit of cream, but other than that, it's gonna be like the normal Italian way", // long: asked first
    // TV-style lines: talk that mentions cooking is not an ask
    "Tonight on the show we'll be finding out how chefs make the perfect roast potato every single time without fail", 'And that is how you make a proper Yorkshire pudding',
  ])('not an ask: %s', (said) => expect(recipeAsk(said)).toBeNull())
})

describe('cook mode with no dish (Robin 12-04)', () => {
  it.each(['Cooking mode.', 'Cook mode', 'Start cooking mode', "Let's cook.", 'Okay, let\'s cook', "I'm cooking", "I'm gonna cook", 'Jarvis, cooking mode'])('asks the dish: %s', (w) => expect(cookModeAsk(w)).toBe(true))
  it.each(['Let’s cook.', 'Cook mode.'])('curly apostrophe or short form: %s', (w) => expect(cookModeAsk(w)).toBe(true))
  it.each(["Let's cook carbonara", 'Cooking mode for curry', 'I like cooking', 'What are you cooking?'])('not a bare cook ask: %s', (w) => expect(cookModeAsk(w)).toBe(false))
  it.each([
    ['Carbonara.', 'Carbonara'],
    ["I'm gonna be making carbonara, tagliatelle, with cream.", 'carbonara, tagliatelle, with cream'],
    ['Um, a chicken curry for two', 'a chicken curry'], // the people tail is read by askedPeople
    ["It's spaghetti bolognese tonight", 'spaghetti bolognese'],
    ["We're having fajitas", 'fajitas'],
  ])('dish answer: %s -> %s', (w, d) => expect(dishAnswer(w)).toBe(d))
  it('a long answer reaches the writer whole: the end of it can be a must (review r1 P1)', () => {
    const said = 'Chicken satay with rice, green beans, lime juice, a mild sauce and plenty of fresh coriander, using the vegetables in the fridge and the leftover roast chicken from yesterday, but absolutely no peanuts.'
    expect(dishAnswer(said)).toMatch(/but absolutely no peanuts$/)
  })
  it.each(['Never mind', "I don't know", 'I don’t know.', 'Not sure yet', 'That', 'Set a timer for five minutes', 'Cancel', 'What time is it?', 'Some notes'])('no dish: %s', (w) => expect(dishAnswer(w)).toBeNull())
})

describe('people', () => {
  it.each([
    ['How do I make chicken curry for two', 2], ['how do I make a stew for 4', 4], ['how do I make pasta for six people', 6], ['how do I make rice for three of us', 3],
    ['how do I make soup for me and my girlfriend', 2], ['how do I make soup just for me', 1], ['how do I make chilli for two tonight', 2],
  ])('askedPeople %s -> %s', (said, n) => expect(askedPeople(said)).toBe(n))
  it.each(['how do I make chicken curry', 'how do I make pasta for dinner', 'how do I make a stew for 40'])('askedPeople none: %s', (s) => expect(askedPeople(s)).toBeNull())
  it.each([['two', 2], ['2', 2], ['Just me', 1], ['for four', 4], ['me and my girlfriend', 2], ['Okay, three', 3], ['for 6 people', 6], ['the two of us', 2], ['twelve', 12], ['Two. Two.', 2], ['two, two', 2]])('peopleAnswer %s -> %s', (s, n) => expect(peopleAnswer(s)).toBe(n))
  it.each(['what', 'next', 'two minutes', '13', 'for two hours', 'hey jarvis what time is it', 'Two. Three.'])('peopleAnswer none: %s', (s) => expect(peopleAnswer(s)).toBeNull())
})

describe('recipe JSON validation and the writer', () => {
  const sl = (text: string, o: Record<string, unknown> = {}) => ({ text, tip: null, timerName: null, timerMinutes: null, after: null, items: null, during: null, ...o })
  const good = { title: 'Pesto pasta', ingredients: [{ id: 'basil', item: 'basil', qty: '50 g', kcal: 230, proteinG: 3 }], slides: [sl('Boil the pasta', { timerName: 'Pasta', timerMinutes: 10 }), sl('Blend', { during: 'Pasta' }), sl('Toss')] }
  const ok = (o: unknown) => JSON.stringify({ type: 'result', structured_output: o })
  const ctx = { kitchen: ['basil'], kcalTarget: 2200, proteinTarget: 150 }

  it('the writer passes people to the model and puts Get out first; one call with no tools, on the writer model in force (latency cut C1: sonnet, effort low)', async () => {
    const calls: { args: string[]; prompt: string }[] = []
    const w = createRecipeWriter(async (args, prompt) => { calls.push({ args, prompt }); return ok(good) })
    const r = (await w('pesto', 4, ctx))!
    expect(r.people).toBe(4); expect(r.slides[0]).toEqual(GETOUT); expect(r.slides).toHaveLength(4); expect(r.totals).toEqual({ kcal: 230, proteinG: 3 })
    expect(JSON.parse(calls[0].prompt)).toMatchObject({ dish: 'pesto', people: 4, kitchen: ['basil'] })
    expect(calls[0].args).toEqual(expect.arrayContaining(['--tools', '', '--model', 'claude-sonnet-5-5', '--effort', 'low']))
    expect(calls).toHaveLength(1)
  })
  it('bad JSON then good JSON makes two calls; two bad is null', async () => {
    let n = 0
    const w = createRecipeWriter(async () => ok(++n === 1 ? { title: 'x' } : good))
    expect(await w('pesto', 2, ctx)).not.toBeNull(); expect(n).toBe(2)
    let m = 0
    const bad = createRecipeWriter(async () => { m++; return ok({ title: 'x' }) })
    expect(await bad('pesto', 2, ctx)).toBeNull(); expect(m).toBe(2)
    const err = createRecipeWriter(async () => JSON.stringify({ type: 'result', is_error: true }))
    expect(await err('pesto', 2, ctx)).toBeNull()
  })
  it('a failed order check makes one call and falls back to plain order (CHECK_RETRY is off)', async () => {
    expect(CHECK_RETRY).toBe(false)
    let n = 0
    const w = createRecipeWriter(async () => { n++; return ok({ ...good, slides: [sl('a', { timerName: 'Rice', timerMinutes: 5 }), sl('b', { timerName: 'Rice', timerMinutes: 5, during: 'Nope' }), sl('c')] }) })
    const r = (await w('rice', 2, ctx))!
    expect(n).toBe(1); expect(r.slides[2].timer!.name).toBe('Rice 2'); expect(r.slides.some((s) => s.during)).toBe(false)
  })
  it('a slide that writes a literal amount pins that ingredient (no scaling), the rest still scale', async () => {
    const ings = [{ id: 'basil', item: 'basil', qty: '50 g', kcal: 230, proteinG: 3, scale: true }, { id: 'pasta', item: 'pasta', qty: '200 g', kcal: 700, proteinG: 24, scale: true }]
    const w = createRecipeWriter(async () => ok({ ...good, ingredients: ings, slides: [sl('Boil {pasta}', { timerName: 'Pasta', timerMinutes: 10 }), sl('Blend 50 g basil', { during: 'Pasta' }), sl('Toss')] }))
    const r = (await w('pesto', 2, ctx))!
    expect(r.ingredients.find((i) => i.id === 'basil')!.scale).toBeUndefined()
    expect(r.ingredients.find((i) => i.id === 'pasta')!.scale).toBe(true)
  })
  it('the ready line says what is there', () => expect(readyLine(R)).toBe('Pesto pasta for 2, about 567 kcal each. 4 ingredients, 3 steps. Get everything out, then say next.'))
})

describe('cooking phrases', () => {
  it.each([
    ['Next.', { kind: 'next' }], ['Okay, next step', { kind: 'next' }], ["What's next?", { kind: 'next', ask: true }], ['Jarvis, next', { kind: 'next' }], ['Next. Next.', { kind: 'next' }], ['Back. Back.', { kind: 'back' }],
    ['Go back', { kind: 'back' }], ['previous step', { kind: 'back' }],
    ['Repeat that', { kind: 'repeat' }], ['Read the step', { kind: 'repeat' }], ['Say that again', { kind: 'repeat' }],
    ['Go to step three', { kind: 'goto', step: 3 }], ['step 2', { kind: 'goto', step: 2 }],
    ['Start the timer', { kind: 'timer' }], ['Set a ten minute timer', { kind: 'timer', seconds: 600 }],
    ['Stop the timer', { kind: 'timerStop', name: null }], ['Cancel the rice timer', { kind: 'timerStop', name: 'rice' }],
    ['Tip', { kind: 'tip' }], ['any tips', { kind: 'tip' }],
    ['I had more', { kind: 'more' }], ['equal split', { kind: 'equal' }], ['fifty fifty', { kind: 'equal' }], ['log it', { kind: 'log' }], ["don't log it", { kind: 'skip' }], ['skip', { kind: 'skip' }],
    ['got everything', { kind: 'all' }], ['Got it all', { kind: 'all' }],
    ['Done', { kind: 'tick' }], ['Tick', { kind: 'tick' }], ['Tick off the garlic', { kind: 'tick', item: 'garlic' }], ['Got the pine nuts', { kind: 'tick', item: 'pine nuts' }],
    ['How much basil?', { kind: 'amount', item: 'basil' }], ['How much spaghetti do I need?', { kind: 'amount', item: 'spaghetti' }],
    ['What are the ingredients?', { kind: 'ingredients' }],
    ['Stop cooking', { kind: 'stop' }], ["I'm done cooking", { kind: 'stop' }], ['Done cooking.', { kind: 'stop' }], ['finished cooking', { kind: 'stop' }],
  ])('%s', (said, cmd) => expect(cookPhrase(said, R)).toEqual(cmd))

  it.each([
    "What's the weather?", 'And next up on BBC One, the news', 'How much water have I tracked?', 'How many people are in the spa?', 'how much salt', // salt is not in this recipe
    'I think we should go back to the hotel next year', 'Add milk to the shopping list', 'what is the capital of France',
  ])('not a cooking phrase: %s', (said) => expect(cookPhrase(said, R)).toBeNull())

  it('cookCmd filters: split words only at the split; timerStop needs a timer; a tick needs a real item', () => {
    expect(cookCmd('log it', cook())).toBeNull()
    expect(cookCmd('I had more', cook())).toBeNull()
    expect(cookCmd('I had more', cook({ stage: 'split' }))).toEqual({ kind: 'more' })
    expect(cookCmd('stop the timer', cook())).toBeNull()
    expect(cookCmd('stop the timer', cook({ timers: [{ name: 'Nuts', endsAt: NOW + 5000, seconds: 180, slide: 1 }] }))).toEqual({ kind: 'timerStop', name: null })
    expect(cookCmd('tick off the eggs', cook())).toBeNull()
    expect(cookCmd('tick off the garlic', cook())).toEqual({ kind: 'tick', item: 'garlic' })
    expect(cookCmd('got it', cook())).toBeNull()
  })
})

describe('moving through the recipe', () => {
  it('a new cook starts on Get out: next goes to step 1 and sets reached', () => {
    const a = cookStep(cook({ step: 0, reached: 0, started: undefined, got: [0, 1, 2, 3] }), { kind: 'next' }, AT)
    expect(a.cook).toMatchObject({ step: 1, reached: 1, started: true }); expect(a.line).toBe('Step 1 of 3. Toast the pine nuts Say start the timer.')
    expect(cookStep(a.cook!, { kind: 'next' }, AT).line).toContain('Step 2 of 3. Blend the pesto')
    expect(cookStep(cook({ step: 0, reached: 0 }), { kind: 'goto', step: 3 }, AT).cook).toMatchObject({ step: 3, reached: 3 })
  })
  it('stepLine: Get out, a plain slide, a grouped slide', () => {
    expect(stepLine(cook({ step: 0 }))).toBe('Get out the ingredients. Say next when you have them.')
    expect(stepLine(cook({ step: 2 }))).toBe('Step 2 of 3. Blend the pesto')
    const g = cook({ recipe: { ...R, slides: [GETOUT, { text: 'Chop:', items: [{ item: 'onion', how: 'diced' }, { item: 'garlic', how: '' }] }] }, step: 1 })
    expect(stepLine(g)).toBe('Step 1 of 1. Chop: onion, diced; garlic.')
  })
  it('two ingredients match: an exact name wins; otherwise both amounts, and a tick asks which and ticks nothing', () => {
    const C: Recipe = { ...R, ingredients: [ing('chicken stock', '200 ml'), ing('chicken breast', '300 g'), ing('chicken', '1 whole'), ing('pine nuts', '30 g')] }
    const two: Recipe = { ...C, ingredients: C.ingredients.filter((i) => i.item !== 'chicken') }
    const k = (r: Recipe) => cook({ recipe: r })
    expect(cookStep(k(C), { kind: 'amount', item: 'chicken' }, AT).line).toBe('1 whole chicken.')
    expect(cookStep(k(two), { kind: 'amount', item: 'chicken' }, AT).line).toBe('200 ml chicken stock. 300 g chicken breast.')
    expect(cookStep(k(two), { kind: 'amount', item: 'chicken breast' }, AT).line).toBe('300 g chicken breast.')
    const t = cookStep(k(two), { kind: 'tick', item: 'chicken' }, AT)
    expect(t.cook!.got).toEqual([]); expect(t.line).toBe('Which one: chicken stock or chicken breast?')
    expect(cookStep(k(two), { kind: 'tick', item: 'chicken breast' }, AT).cook!.got).toEqual([1])
  })
  it('next, back and repeat read the step aloud with its number', () => {
    const a = cookStep(cook(), { kind: 'next' }, AT)
    expect(a.cook!.step).toBe(2); expect(a.line).toBe('Nuts timer not started. Step 2 of 3. Blend the pesto')
    expect(cookStep(a.cook!, { kind: 'back' }, AT).line).toContain('Step 1 of 3. Toast the pine nuts')
    expect(cookStep(a.cook!, { kind: 'repeat' }, AT).line).toBe('Step 2 of 3. Blend the pesto')
  })
  it('reached never goes down after Back', () => {
    const a = cookStep(cook({ step: 3, reached: 3 }), { kind: 'back' }, AT)
    expect(a.cook).toMatchObject({ step: 2, reached: 3 })
  })
  it('stops at the ends, and goto checks the range', () => {
    expect(cookStep(cook({ step: 3, reached: 3 }), { kind: 'next' }, AT)).toMatchObject({ cook: { step: 3 }, line: expect.stringMatching(/last step/) })
    expect(cookStep(cook({ step: 0 }), { kind: 'back' }, AT).line).toMatch(/^That's the start. Get out/)
    expect(cookStep(cook(), { kind: 'goto', step: 3 }, AT).cook!.step).toBe(3)
    expect(cookStep(cook(), { kind: 'goto', step: 9 }, AT).line).toBe('There are only 3 steps.')
    expect(cookStep(cook(), { kind: 'goto', step: 0 }, AT).line).toBe('There are only 3 steps.')
  })
  it('ingredients goes to Get out and back returns to the slide', () => {
    const a = cookStep(cook({ step: 2, reached: 2 }), { kind: 'ingredients' }, AT)
    expect(a.cook).toMatchObject({ step: 0, from: 2 }); expect(a.line).toBe('Ingredients are up. Say back to return.')
    expect(cookStep(a.cook!, { kind: 'back' }, AT).cook).toMatchObject({ step: 2, reached: 2 }); expect(cookStep(a.cook!, { kind: 'back' }, AT).cook!.from).toBeUndefined()
  })
  it('a timer is the slide own timer; a slide with none says so; a said length is a named chip', () => {
    const a = cookStep(cook(), { kind: 'timer' }, AT)
    expect(a.line).toBe('Nuts timer set for 3 minutes.'); expect(a.cook!.timers).toEqual([{ name: 'Nuts', endsAt: NOW + 180_000, seconds: 180, slide: 1 }])
    const none = cookStep(cook({ step: 2 }), { kind: 'timer' }, AT); expect(none.line).toMatch(/no timer/); expect(none.cook!.timers).toEqual([])
    const b = cookStep(cook({ step: 2 }), { kind: 'timer', seconds: 120 }, AT)
    expect(b.cook!.timers[0]).toMatchObject({ name: '2 min', seconds: 120, slide: null })
    expect(cookStep(b.cook!, { kind: 'timer', seconds: 120 }, AT).cook!.timers.map((t) => t.name)).toEqual(['2 min', '2 min (2)'])
  })
  it('tick: a bare tick marks the slide done and moves on; a named one ticks the ingredient', () => {
    const t = cookStep(cook(), { kind: 'tick' }, AT)
    expect(t.cook).toMatchObject({ step: 2, done: [1] }); expect(t.line).toContain('Done. ')
    expect(cookStep(cook(), { kind: 'tick', item: 'garlic' }, AT)).toMatchObject({ cook: { got: [2], step: 1 }, line: 'garlic ticked.' })
  })
  it('a grouped slide: a tick by name ticks that item, a bare tick ticks them all', () => {
    const g = cook({ recipe: { ...R, slides: [GETOUT, { text: 'Chop:', items: [{ item: 'onion', how: 'diced' }, { item: 'garlic', how: '' }] }, { text: 'Fry' }] }, step: 1 })
    const one = cookStep(g, { kind: 'tick', item: 'garlic' }, AT)
    expect(one.cook!.ticks).toEqual({ '1': [1] }); expect(one.cook!.got).toEqual([]); expect(one.line).toBe('garlic ticked.')
    const all = cookStep(g, { kind: 'tick' }, AT)
    expect(all.cook).toMatchObject({ ticks: { '1': [0, 1] }, step: 2, done: [1] })
  })
  it('got everything ticks every ingredient', () => expect(cookStep(cook(), { kind: 'all' }, AT)).toMatchObject({ cook: { got: [0, 1, 2, 3] }, line: 'All out. Say next.' }))
  it('how much reads the amount; a tip is read or none', () => {
    expect(cookStep(cook(), { kind: 'amount', item: 'basil' }, AT).line).toBe('50 g basil leaves.')
    expect(cookStep(cook(), { kind: 'tip' }, AT).line).toBe('No tip for this step.')
    const t = cook({ recipe: { ...R, slides: [GETOUT, { text: 'a', tip: 'Go slow' }] } })
    expect(cookStep(t, { kind: 'tip' }, AT).line).toBe('Go slow')
  })
  it('next with a timer slide not started says so; what-next adds the timers close to ending', () => {
    const c = cook({ timers: [{ name: 'Pasta', endsAt: NOW + 45_000, seconds: 600, slide: 3 }] })
    expect(cookStep(c, { kind: 'next', ask: true }, AT).line).toBe('Nuts timer not started. Step 2 of 3. Blend the pesto Pasta has 45 seconds left.')
    const started = cook({ timers: [{ name: 'Nuts', endsAt: NOW + 5000, seconds: 180, slide: 1 }] })
    expect(cookStep(started, { kind: 'next' }, AT).line).toBe('Step 2 of 3. Blend the pesto')
  })
})

describe('done cooking, the split', () => {
  const split = (people: number, o: Partial<Cook> = {}) => cook({ recipe: { ...R, people }, split: newCook({ ...R, people }, AT, 'x').split, ...o })
  it('stop opens the split screen with a line for 1, 2 and 4 people', () => {
    expect(cookStep(split(1), { kind: 'stop' }, AT)).toMatchObject({ cook: { stage: 'split' }, line: 'Done. Say log it to add it to your food log, or skip.' })
    expect(cookStep(split(2), { kind: 'stop' }, AT).line).toBe("Done. Equal split, or say I had more. Say log it when it's right.")
    expect(cookStep(split(4), { kind: 'stop' }, AT).cook!.stage).toBe('split')
  })
  it('a v1 row or zero totals ends as v1: no split, no log', () => {
    expect(cookStep(cook({ v1: true }), { kind: 'stop' }, AT)).toEqual({ cook: null, line: 'Cooking done. Enjoy it.' })
    expect(cookStep(cook({ recipe: { ...R, totals: { kcal: 0, proteinG: 0 } } }), { kind: 'stop' }, AT).cook).toBeNull()
  })
  it('I had more: 2 people 60/40, 70/30, then the most; 4 people 1.5/4; 1 person all his', () => {
    const a = cookStep(split(2, { stage: 'split' }), { kind: 'more' }, AT)
    expect(a.cook!.split).toBe(0.6); expect(a.line).toBe('60 40.')
    const b = cookStep(a.cook!, { kind: 'more' }, AT)
    expect(b.cook!.split).toBe(0.7); expect(b.line).toBe('70 30.')
    expect(cookStep(b.cook!, { kind: 'more' }, AT)).toMatchObject({ cook: { split: 0.7 }, line: '70 30 is the most.' })
    expect(cookStep(split(4, { stage: 'split' }), { kind: 'more' }, AT).cook!.split).toBe(0.375)
    expect(cookStep(split(1, { stage: 'split' }), { kind: 'more' }, AT).line).toBe("It's all yours.")
    expect(cookStep(a.cook!, { kind: 'equal' }, AT).cook!.split).toBe(0.5)
  })
  it('skip clears the cook; log is left to the caller', () => {
    expect(cookStep(split(2, { stage: 'split' }), { kind: 'skip' }, AT)).toEqual({ cook: null, line: 'Okay, nothing logged.' })
    expect(cookStep(split(2, { stage: 'split' }), { kind: 'log' }, AT).line).toBe('')
  })
  it('stop on the logged screen closes it', () => expect(cookStep(cook({ stage: 'logged' }), { kind: 'stop' }, AT)).toEqual({ cook: null, line: 'Closed.' }))
})

describe('saved recipe', () => {
  it('survives a reload; 3 h with no change ends it', () => {
    const db = openDb(':memory:')
    saveCook(db, cook({ step: 1, got: [0] }))
    expect(loadCook(db, AT)).toEqual(cook({ step: 1, got: [0] }))
    saveCook(db, cook({ started: undefined })); expect(loadCook(db, AT)!.started).toBeUndefined() // not started survives a reload too
    expect(loadCook(db, new Date(Date.parse(AT) + COOK_IDLE_MS + 1).toISOString())).toBeNull()
    expect(loadCook(db, AT)).toBeNull() // the stale row was removed
  })
  it('a broken saved row is no recipe', () => {
    const db = openDb(':memory:')
    db.prepare("INSERT INTO settings (key, value) VALUES ('desk_cooking', '{oops')").run()
    expect(loadCook(db, AT)).toBeNull()
  })
  it('migrates the v1 row on load and a second load reads v2', () => {
    const db = openDb(':memory:')
    const v1 = { recipe: { title: 'Pesto pasta', serves: 2, ingredients: [{ item: 'basil leaves', qty: '50 g' }], steps: [{ text: 'Toast the pine nuts', seconds: 180 }, { text: 'Blend the pesto', seconds: null }] }, step: 1, got: [0], done: [0], at: AT, started: true }
    db.prepare("INSERT INTO settings (key, value) VALUES ('desk_cooking', ?)").run(JSON.stringify(v1))
    const c = loadCook(db, AT)!
    expect(c).toMatchObject({ v: 2, v1: true, step: 2, reached: 2, done: [1], got: [0] }); expect(c.recipe.slides[1].timer).toEqual({ name: 'Step 1', seconds: 180 })
    expect((JSON.parse((db.prepare("SELECT value FROM settings WHERE key = 'desk_cooking'").get() as { value: string }).value) as { v: number }).v).toBe(2) // saved back
    expect(loadCook(db, AT)).toEqual(c)
  })
  it('a running timer holds off the 3 h idle end; the same row with the timer stopped ends', () => {
    const db = openDb(':memory:'), late = new Date(Date.parse(AT) + COOK_IDLE_MS + 1000).toISOString()
    saveCook(db, cook({ timers: [{ name: 'Pasta', endsAt: NOW + COOK_IDLE_MS + 60_000, seconds: 600, slide: 3 }] }))
    expect(loadCook(db, late)).not.toBeNull()
    saveCook(db, cook({ timers: [{ name: 'Pasta', endsAt: NOW + 1000, seconds: 600, slide: 3, stoppedAt: NOW + 2000 }] }))
    expect(loadCook(db, late)).toBeNull()
  })
  it('a waiting stub shows in loadCookState but is not a cook; a stale one is dropped', () => {
    const db = openDb(':memory:')
    const w = { v: 2 as const, id: 'waiting', stage: 'waiting' as const, recipe: null, dish: 'chicken curry', people: null, at: AT }
    saveCook(db, w)
    expect(loadCookState(db, AT)).toEqual(w); expect(loadCook(db, AT)).toBeNull()
    expect(loadCookState(db, new Date(NOW + 130_000).toISOString())).toBeNull()
  })
})

describe('label read while cooking', () => {
  it.each(["What's this?", 'what is that', "Okay, what's this one", 'Look at this.', 'Jarvis, look at that', 'What am I holding?', 'have a look at this'])('look ask: %s', (s) => expect(cookLookAsk(s)).toBe(true))
  it.each(["what's this week looking like", "What's this nonsense on the telly", 'look at this absolute state of the kitchen', "what's this in Russian", 'what was that', 'next'])('not a look ask: %s', (s) => expect(cookLookAsk(s)).toBe(false))

  it('parseLabel keeps a clean answer', () => {
    const ok = { what: '400 g chopped tomatoes', ingredient: 2, swapFor: null }
    expect(parseLabel(ok, 4)).toEqual(ok)
  })
  it.each([4, -1, 1.5, '2'])('parseLabel rejects ingredient %s', (i) => expect(parseLabel({ what: 'x', ingredient: i, swapFor: null }, 4)).toBeNull())
  it('parseLabel rejects a swapFor outside the list', () => expect(parseLabel({ what: 'x', ingredient: null, swapFor: 9 }, 4)).toBeNull())
  it('parseLabel drops swapFor when the item is in the recipe', () => expect(parseLabel({ what: 'x', ingredient: 1, swapFor: 2 }, 4)).toEqual({ what: 'x', ingredient: 1, swapFor: null }))
  it.each([null, '', 'x'.repeat(61), 5])('parseLabel rejects what %s', (w) => expect(parseLabel({ what: w, ingredient: null, swapFor: null }, 4)).toBeNull())
  it.each(['text', null, 5])('parseLabel rejects non-object %s', (v) => expect(parseLabel(v, 4)).toBeNull())
  it('parseLabel strips brackets and odd characters', () => expect(parseLabel({ what: '[laughs] Pine nuts!!', ingredient: null, swapFor: null }, 4)!.what).toBe('Pine nuts'))

  it('labelStep: in the recipe ticks and says the recipe amount', () => {
    const r = labelStep(cook(), { what: '100 g pine nuts', ingredient: 1, swapFor: null }, '2026-11-22T19:00:00.000Z')
    expect(r.line).toBe('100 g pine nuts. The recipe needs 30 g. Ticked.')
    expect(r.cook.got).toEqual([1]); expect(r.ticked).toBe(1); expect(r.cook.at).toBe('2026-11-22T19:00:00.000Z')
  })
  it('labelStep: an item used twice gives both amounts and ticks nothing', () => {
    const c = cook({ recipe: { ...R, ingredients: [ing('onion', '1'), ing('Onions', '2')] } })
    const r = labelStep(c, { what: 'a red onion', ingredient: 0, swapFor: null }, AT)
    expect(r.line).toBe('A red onion. The recipe uses it 2 times: 1 and 2.'); expect(r.ticked).toBeNull(); expect(r.cook.got).toEqual([])
  })
  it('labelStep: same size says all of it', () => expect(labelStep(cook(), { what: '200 g spaghetti', ingredient: 3, swapFor: null }, AT).line).toBe('200 g spaghetti. The recipe needs all of it. Ticked.'))
  it('labelStep: kg against g', () => {
    const c = cook({ recipe: { ...R, ingredients: [ing('potatoes', '1 kg')] } })
    expect(labelStep(c, { what: '1000 g potatoes', ingredient: 0, swapFor: null }, AT).line).toBe('1000 g potatoes. The recipe needs all of it. Ticked.')
  })
  it('labelStep: unit qty', () => expect(labelStep(cook(), { what: 'garlic', ingredient: 2, swapFor: null }, AT).line).toBe('Garlic. The recipe needs 1 clove. Ticked.'))
  it('labelStep: no amount / to taste', () => {
    const c = (qty: string) => cook({ recipe: { ...R, ingredients: [ing('salt', qty)] } })
    expect(labelStep(c(''), { what: 'salt', ingredient: 0, swapFor: null }, AT).line).toBe('Salt. The recipe gives no amount. Ticked.')
    expect(labelStep(c('to taste'), { what: 'salt', ingredient: 0, swapFor: null }, AT).line).toBe('Salt. The recipe says to taste. Ticked.')
  })
  it('labelStep: already ticked stays ticked', () => {
    const r = labelStep(cook({ got: [1] }), { what: 'pine nuts', ingredient: 1, swapFor: null }, AT)
    expect(r.cook.got).toEqual([1]); expect(r.line).toContain('Ticked.')
  })
  it('labelStep: not in the recipe', () => {
    const r = labelStep(cook(), { what: 'a black mug', ingredient: null, swapFor: null }, AT)
    expect(r.line).toBe('A black mug. Not in the recipe.'); expect(r.cook.got).toEqual([]); expect(r.ticked).toBeNull()
  })
  it('labelStep: swap', () => {
    const r = labelStep(cook(), { what: 'walnuts', ingredient: null, swapFor: 1 }, AT)
    expect(r.line).toBe('Walnuts. Not in the recipe, but it can replace the pine nuts.'); expect(r.cook.got).toEqual([])
  })
  it('labelStep: null read fails', () => {
    const r = labelStep(cook({ got: [0] }), null, AT)
    expect(r.line).toBe(LABEL_FAIL); expect(r.cook.got).toEqual([0])
  })

  const J = Buffer.from([0xff, 0xd8, 0xff, 1]), now = () => AT
  it('cookLook reads, ticks and saves; the food log gets nothing', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    let items: string[] = []
    const r = await cookLook(db, async (_j, i) => { items = i; return { what: '30 g pine nuts', ingredient: 1, swapFor: null } }, J, now)
    expect(r.line).toBe('30 g pine nuts. The recipe needs all of it. Ticked.'); expect(r.ticked).toBe(1)
    expect(loadCook(db, AT)!.got).toEqual([1]); expect(items).toEqual(['basil leaves', 'pine nuts', 'garlic', 'spaghetti'])
    expect((db.prepare('SELECT count(*) AS n FROM logs').get() as { n: number }).n).toBe(0)
  })
  it('cookLook: the reader throwing ticks nothing', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    const r = await cookLook(db, async () => { throw new Error('x') }, J, now)
    expect(r.line).toBe(LABEL_FAIL); expect(loadCook(db, AT)!.got).toEqual([])
  })
  it('cookLook: an index outside the list ticks nothing', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    const r = await cookLook(db, async () => ({ what: 'x', ingredient: 9, swapFor: null }), J, now)
    expect(r.line).toBe(LABEL_FAIL); expect(loadCook(db, AT)!.got).toEqual([])
  })
  it('cookLook: no recipe, the reader is never called', async () => {
    const db = openDb(':memory:'); let n = 0
    const r = await cookLook(db, async () => { n++; return null }, J, now)
    expect(r.line).toBe(LABEL_NO_COOK); expect(r.cook).toBeNull(); expect(n).toBe(0)
  })
  it('cookLook: a tap made while the photo is read is kept', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    await cookLook(db, async () => { saveCook(db, { ...loadCook(db, AT)!, got: [0], step: 1 }); return { what: 'pine nuts', ingredient: 1, swapFor: null } }, J, now)
    expect(loadCook(db, AT)).toMatchObject({ got: [0, 1], step: 1 })
  })
  it('cookLook: the cook was replaced while the photo was read', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    const r = await cookLook(db, async () => { saveCook(db, cook({ id: 'other' })); return { what: 'pine nuts', ingredient: 1, swapFor: null } }, J, now)
    expect(r.line).toBe(LABEL_NO_COOK); expect(loadCook(db, AT)!.got).toEqual([])
  })
})

describe('label read while research merges', () => {
  it('names changed under the photo: LABEL_FAIL and nothing ticked', async () => {
    const db = openDb(':memory:'); saveCook(db, cook())
    const r = await cookLook(db, async () => { saveCook(db, cook({ recipe: { ...R, ingredients: [ing('basil leaves', '50 g'), ing('walnuts', '30 g'), ing('garlic', '1 clove'), ing('spaghetti', '200 g')] } })); return { what: 'pine nuts', ingredient: 1, swapFor: null } }, Buffer.from([0xff, 0xd8, 0xff, 1]), () => AT)
    expect(r.line).toBe(LABEL_FAIL); expect(loadCook(db, AT)!.got).toEqual([])
  })
})

describe('Robin 12-17 cooking misses', () => {
  it('a stutter is said once', () => expect(cookModeAsk("Let's let's cook.")).toBe(true))
  it('a clipped wake word before cooking mode', () => expect(cookModeAsk('of cooking mode.')).toBe(true))
  it('a long dish after let\'s cook', () => expect(recipeAsk("Let's cook chicken and mushroom udon in a creamy miso broth")).toBe('chicken and mushroom udon in a creamy miso broth'))
  it('a long loose line is still not an ask', () => expect(recipeAsk("I'm making chicken and mushroom udon in a creamy miso broth")).toBeNull())
  it('only a lead word stutter is collapsed', () => { expect(recipeAsk('Let\'s cook mahi mahi tacos')).toBe('mahi mahi tacos'); expect(recipeAsk("I'm I'm making mahi mahi tacos")).toBe('mahi mahi tacos') })
  it.each(['Help me make the text bigger on my laptop screen without changing the resolution', "I'm gonna make a new reminder to call the electrician tomorrow morning"])('the long limit is only for let\'s cook: %s', (w) => expect(recipeAsk(w)).toBeNull())
  it.each(["Let's cook the second dish from the three you suggested a minute ago", 'show me the recipe for the dish you just suggested', 'cook mode for the one we talked about'])('a dish by reference goes to the model: %s', (w) => expect(recipeAsk(w)).toBeNull())
  it('"from earlier" is a reference; "one-pot" is a dish (review r3)', () => { expect(recipeAsk("Let's cook the satay from earlier")).toBeNull(); expect(recipeAsk("Let's cook the one-pot chicken pasta")).toBe('the one-pot chicken pasta') })
  it('a dish answer by reference goes to the model', () => expect(dishAnswer('the one you said earlier')).toBeNull())
  it.each(['Chicken satay with rice, green beans, lime juice, a mild sauce and fresh coriander, just no peanuts', 'just pasta', 'steak, and I said no mushrooms', 'carbonara, but fry the bacon before the pasta', 'spaghetti bolognese with the recipe from my mum'])('everyday words stay a dish: %s', (w) => expect(dishAnswer(w)).not.toBeNull())
  it.each(["Let's cook carbonara just for me and my girlfriend", 'cooking mode for chicken curry, just no peanuts', 'How do you make just a plain omelette'])('everyday words stay a recipe ask: %s', (w) => expect(recipeAsk(w)).not.toBeNull())
  it.each(['I want the recipe', 'show it in the cooking tile'])('a vague ask is for the model (MEANT): %s', (w) => expect(recipeAsk(w)).toBeNull())
})
