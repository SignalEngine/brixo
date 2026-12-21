// "Brixo" is heard wherever "Jarvis" is (plan brixo-name-matchers-2026-11-30). The talk-session sites are in conversation.test.ts, beside their Jarvis cases.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { recipeAsk } from '../src/cooking.js'
import { afterWake } from '../src/conversation.js'
import { ALARM_STOP } from '../src/deskCards.js'
import { gameAsk } from '../src/deskGames.js'
import { normalise, veto } from '../src/instant.js'
import { FLUX_FILE_URL } from '../src/micFlux.js'
import { isWholeClean, matchCalendar, matchCard, matchShoppingAdd, tickTitle } from '../src/quickCards.js'
import { quietAsk } from '../src/quiet.js'
import { russianAsk } from '../src/russianDrill.js'

describe('G1: what Flux wrote for his 10 real run-on commands (Teach run 20261130-212901)', () => {
  it.each([
    ["Hey, Brixo. What's the weather like?", "what's the weather like"],
    ['Hey, Brixo. How many people in the spa?', 'how many people in the spa'],
    ['Hey, Brixo. Add milk to the list.', 'add milk to the list'],
    ['Brixo, what time is it?', 'what time is it'],
    ['Hey, Brixo. Turn the lights off.', 'turn the lights off'],
    ['Brixo, how many calories are left?', 'how many calories are left'],
    ['Hey, Brixo. Play some music.', 'play some music'],
    ["Brixo, what's on today?", "what's on today"],
    ['Hey, Brixo. Tell me a joke.', 'tell me a joke'],
    ['Brixo, is it going to rain?', 'is it going to rain'],
  ])('"%s" → "%s"', (heard, command) => { expect(normalise(heard)).toBe(command) })
})

describe('every name matcher takes Brixo', () => {
  it('quiet mode', () => { expect(quietAsk('Brixo, talk mode')).toBe('off'); expect(quietAsk('Hey Brixo quiet mode')).toBe('on') })
  it('desk games', () => { expect(gameAsk('Brixo, rock paper scissors')).toBe('rps') })
  it('Russian drill', () => { expect(russianAsk('Hey Brixo, Russian')).toBe('drill') })
  it('alarm stop', () => { expect(ALARM_STOP.test('Brixo, stop')).toBe(true); expect(ALARM_STOP.test('OK, hey Brixo, stop')).toBe(true) })
  it('cooking', () => { expect(recipeAsk('Hey Brixo, recipe for chicken curry')).toBe('chicken curry') })
  it('a polite "can you" with a question mark is still a command', () => {
    const raw = 'Brixo, could you turn the lights off?'
    expect(veto(normalise(raw), raw)).toBe(false)
  })
  it('quick cards', () => { expect(matchCard(normalise('Brixo, show me my tasks'))).toBe('tasks') })
  // "OK" first: normalise only drops a leading name, so each word list has to know it
  it('quick card word lists', () => {
    expect(matchCard(normalise('OK Brixo, show me my tasks'))).toBe('tasks')
    expect(isWholeClean(normalise('OK Brixo, hoover'))).toBe(true)
    expect(tickTitle(normalise('OK Brixo, done my stretching'))).toBe('stretching')
    expect(matchCalendar(normalise("OK Brixo, what's on today"))).toBe('today')
    expect(matchShoppingAdd('OK Brixo, add milk to the shopping list')).toEqual(['milk'])
  })
  it('wake cut: his words start after "Brixo", said once or more', () => {
    expect(afterWake("No problem, the weather is. Brixo, what's the weather")).toBe("what's the weather")
    expect(afterWake('hey Brixo Brixo what time is it')).toBe('what time is it')
  })
  it('both Flux URLs ask for the key term Brixo', () => {
    expect(FLUX_FILE_URL).toContain('&keyterm=Brixo&keyterm=Jarvis')
    expect(readFileSync('src/conversation.ts', 'utf8')).toMatch(/const FLUX_URL = '[^']*&keyterm=Brixo&keyterm=Jarvis/)
  })
})

// Flux writes "Hey, Brixo." with a comma (all 10 of his "hey" clips, 2026-11-30): every matcher takes the comma (review r2 F3)
describe('"Hey, <name>." as Flux writes it', () => {
  it.each(['Brixo', 'Jarvis'])('%s', (n) => {
    expect(recipeAsk(`Hey, ${n}. Recipe for chicken curry`)).toBe('chicken curry')
    expect(ALARM_STOP.test(`Hey, ${n}. Stop.`)).toBe(true)
    const raw = `Hey, ${n}. Could you turn the lights off?`
    expect(veto(normalise(raw), raw)).toBe(false)
    expect(quietAsk(`Hey, ${n}. Talk mode.`)).toBe('off')
    expect(gameAsk(`Hey, ${n}. Rock paper scissors.`)).toBe('rps')
  })
  // the talk-session checks are inline regexes: none may need a bare space after "hey"
  it.each(['cooking', 'conversation', 'instant', 'deskCards'])('src/%s.ts has no "hey " / "hey\\s+" before NAME', (f) => {
    expect(readFileSync(`src/${f}.ts`, 'utf8')).not.toMatch(/hey(?: |\\s\+)(?:\)\?)?\$\{NAME\}/)
  })
})
