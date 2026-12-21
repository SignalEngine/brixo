import { describe, expect, it } from 'vitest'
import { gameAsk, retiredAsk } from '../src/deskGames.js'

describe('gameAsk: "rock paper scissors" as the whole utterance', () => {
  it.each(['Rock paper scissors.', 'Rock, paper, scissors!', 'Jarvis, rock paper scissors', 'Hey Jarvis, rock paper scissors.', "Let's play rock paper scissors", 'play rock paper scissors with me', 'Can we play a game of rock paper scissors?', 'rock paper scissor', 'another round of rock paper scissors please', 'Do you want to play rock paper scissors'])('"%s" starts the game', (w) => { expect(gameAsk(w)).toBe('rps') })
  it.each(['who invented rock paper scissors', 'what is rock paper scissors', 'rock', 'paper scissors', 'set a timer for rock paper scissors', 'rock paper scissors is a silly game', ''])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
})

describe('gameAsk: noughts and crosses and Copy Me are no longer games (2026-11-24)', () => {
  it.each(["Noughts and crosses.", "Jarvis, noughts and crosses", "Hey Jarvis, tic tac toe.", "Let's play noughts and crosses", "Tic-tac-toe!", "play tick tack toe with me", "Can we play a game of noughts and crosses?", "naughts and crosses", "knots and crosses", "Noughts & crosses", "another game of tic tac toe please", "Copy me.", "Jarvis, copy me", "Hey Jarvis, copy me", "copy game", "Memory game", "Let's play copy me", "play the memory game", "copy me please", "Um, memory game", 'Northern courses.', 'OK, noughts and crosses'])('"%s" starts nothing', (w) => { expect(gameAsk(w)).toBeNull() })
  it('rock paper scissors is still rock paper scissors', () => { expect(gameAsk('rock paper scissors')).toBe('rps') })
})

describe('retiredAsk: the old starts of the two removed games', () => {
  it.each(["Noughts and crosses.", "Jarvis, noughts and crosses", "Hey Jarvis, tic tac toe.", "Let's play noughts and crosses", "Tic-tac-toe!", "play tick tack toe with me", "Can we play a game of noughts and crosses?", "naughts and crosses", "knots and crosses", "Noughts & crosses", "another game of tic tac toe please", "Copy me.", "Jarvis, copy me", "Hey Jarvis, copy me", "copy game", "Memory game", "Let's play copy me", "play the memory game", "copy me please", "Um, memory game", 'Northern courses.', 'OK, noughts and crosses'])('"%s" gets the fixed reply', (w) => { expect(retiredAsk(w)).toBe(true) })
  it.each(['rock paper scissors', 'edge spot', 'what is the weather', 'who invented noughts and crosses', 'please copy me in', 'games'])('"%s" does not', (w) => { expect(retiredAsk(w)).toBe(false) })
})

describe('gameAsk: "focus game" / "connect four" as the whole utterance', () => {
  it.each(['Focus game.', 'Jarvis, focus game', 'Hey Jarvis, connect four.', "Let's play connect four", 'Connect 4!', 'play connect 4 with me', 'Can we play a game of connect four?', 'start a focus game', 'focus break', 'connect for', 'another game of connect four please'])('"%s" starts the game', (w) => { expect(gameAsk(w)).toBe('focus') })
  it.each(['who invented connect four', 'what is a focus game', 'focus', 'connect', 'I need to focus', 'connect four is easy', 'four'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
  it('the other games are still themselves', () => { expect(gameAsk('rock paper scissors')).toBe('rps') })
})

describe('gameAsk: what speech-to-text really heard on 2026-11-17', () => {
  it.each([['No. Rock, paper, scissors.', 'rps'], ['Laid rock, paper scissors.', 'rps'], ['Um, focus game', 'focus'], ['No, no. Rock paper scissors', 'rps']])('"%s" starts %s', (w, g) => { expect(gameAsk(w)).toBe(g) })
  it.each(['No', 'OK', 'no rock', 'northern lights', 'no I said rock paper scissors is boring'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
})

describe('gameAsk: "games" opens the menu', () => {
  it.each(['Games.', 'Jarvis, games', 'Hey Jarvis, games.', 'game menu', 'The games', 'Show me the games', "Let's play a game", 'play a game', 'Open the game menu', 'games please', 'Um, games', 'Menu.', 'Jarvis, menu', 'Hey Jarvis, menu', 'Open the menu', 'show me the menu'])('"%s" opens the menu', (w) => { expect(gameAsk(w)).toBe('menu') })
  it.each(['what games do you have', 'video games are fun', 'who won the game', 'the hunger games', 'play a game of northwind', 'games console'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
  it('a named game is still that game', () => { expect(gameAsk('play a game of rock paper scissors')).toBe('rps'); expect(gameAsk('focus game')).toBe('focus') })
})

describe('gameAsk: "join the dots" starts the pen trail game', () => {
  it.each(['Join the dots.', 'Jarvis, join the dots', 'Hey Jarvis, join the dots', 'Dots.', 'dot game', 'dots game', "Let's play join the dots", 'play a game of join the dots', 'join the dots please', 'Um, join the dots', 'joined the dots', 'join the dot', 'connect the dots', 'dot to dot'])('"%s" starts it', (w) => { expect(gameAsk(w)).toBe('dots') })
  it.each(['dot', 'join', 'join the meeting', 'what is join the dots', 'polka dots', 'dots and dashes', 'connect the dots for me'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
  it('the others are still themselves', () => { expect(gameAsk('connect four')).toBe('focus'); expect(gameAsk('edge spot')).toBe('edge'); expect(gameAsk('games')).toBe('menu') })
})

describe('gameAsk: "countdown" starts the numbers game (2026-11-24)', () => {
  it.each(['Countdown.', 'Jarvis, countdown', 'Hey Jarvis, countdown', 'count down', 'play countdown', "Let's play countdown", 'a game of countdown', 'countdown please', 'Um, countdown', 'countdown numbers', 'the countdown numbers game', 'start the countdown game', 'numbers game', 'number game', 'play the numbers game', 'the numbers round'])('"%s" starts it', (w) => { expect(gameAsk(w)).toBe('countdown') })
  it.each(['start a countdown', 'start the countdown', 'start countdown', 'the countdown', 'countdown timer', 'count down from ten', 'ten second countdown', 'what is countdown', 'countdown to christmas', 'numbers'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
  it('the others are still themselves', () => { expect(gameAsk('connect four')).toBe('focus'); expect(gameAsk('join the dots')).toBe('dots'); expect(gameAsk('games')).toBe('menu') })
})

describe('gameAsk: "edge spot" starts the fast-look touch game', () => {
  it.each(['Edge spot.', 'Jarvis, edge spot', 'Hey Jarvis, edge spot', 'spot game', 'Edge game', "Let's play edge spot", 'play the spot game', 'edge spot please', 'Um, edge spot', 'edge spots'])('"%s" starts it', (w) => { expect(gameAsk(w)).toBe('edge') })
  it.each(['spot', 'edge', 'what is edge spot', 'spot the difference', 'the edge of the spot', 'a spot of lunch'])('"%s" is not a game ask', (w) => { expect(gameAsk(w)).toBeNull() })
  it('the others are still themselves', () => { expect(gameAsk('join the dots')).toBe('dots'); expect(gameAsk('games')).toBe('menu') })
})

describe('gameAsk: Russian is not a game', () => {
  it('"Russian" and "what\'s this in Russian" are not game asks', () => { expect(gameAsk('Russian')).toBeNull(); expect(gameAsk("what's this in Russian")).toBeNull() })
})
