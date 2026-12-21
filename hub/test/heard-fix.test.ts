import { describe, expect, it } from 'vitest'
import { fixHeard } from '../src/heardFix.js'
import { gameAsk } from '../src/deskGames.js'

describe('fixHeard: whole-line mishearings of his commands', () => {
  it.each([
    ['Like that.', 'lights out'], ['Over the kitchen.', 'hoover the kitchen'], ['Down stretching.', 'done stretching'],
    ['Quiet load.', 'quiet mode'], ['Go ahead, mode.', 'talk mode'], ['Nick cancel that.', 'no cancel that'], ['How did I treat?', 'how did i sleep'],
    ['Lucknow.', 'lights out'], ['Lighter.', 'lights out'], ['Khanna sat for two minutes.', 'set a timer for two minutes'], ['Set time up for two minutes.', 'set a timer for two minutes'], ['Captain Oppenheimer.', 'set a timer'], ['Mild.', 'quiet mode'], ['Book mode.', 'quiet mode'],
  ])('%s -> %s', (heard, meant) => expect(fixHeard(heard)).toBe(meant))
  it.each(['I like that.', 'Like that one better', 'Over the weekend.', 'quiet', 'What is the weather like?', 'Lighter fluid', 'Mild cheddar please'])('leaves %s alone', (s) => expect(fixHeard(s)).toBe(s))
})
describe('gameAsk fillers', () => {
  it('Playing rock, paper, scissors.', () => expect(gameAsk('Playing rock, paper, scissors.')).toBe('rps'))
  it('Just connect four.', () => expect(gameAsk('Just connect four.')).toBe('focus'))
})
