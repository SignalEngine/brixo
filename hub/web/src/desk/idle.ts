import type { Mood } from './faceState'

// The face's moves, and the ONE small clock: the next tick comes at least 3 s after a move ends.
export type IdleMove = 'blink' | 'blink2' | 'look' | 'centre' | 'perk' | 'yawn' | 'wink' | 'hum' | 'daydream' | 'sigh' | 'doze' | 'sip' | 'excited' | 'wave' | 'salute'
  | 'giggle' | 'wonder' | 'gasp' | 'ponder' | 'proud'
  | 'wakeup' // the wake-up story: not in the random pool
export const MOVE_MS: Record<IdleMove, number> = { blink: 220, blink2: 400, look: 240, centre: 240, perk: 900, yawn: 1500, wink: 500, hum: 2400, daydream: 2600, sigh: 1400, doze: 2800, sip: 2200, excited: 1600, wave: 1800, salute: 1600,
  giggle: 3000, wonder: 3000, gasp: 3000, ponder: 3000, proud: 3000,
  wakeup: 4500 }
// Mood moves (?move= only now): the idle face shows a mood with its particles for 3 s (REACTION_MS)
export const MOOD_MOVES: Partial<Record<IdleMove, Mood>> = { giggle: 'happy', wonder: 'curious', gasp: 'surprised', ponder: 'thinking', proud: 'proud' }
export const YAWN_FROM = 20 * 60, YAWN_TO = 22 * 60 + 30 // London minutes: yawns only in the evening
export const SIP_GAP_MS = 20 * 60_000
// The clock's own moves are small: the director (emotion.ts) has the idle face's life. The clock still blinks the talking face and a game.
// The water reminder is Hub's speech bubble now (bubbles.ts), not a random tick. sip, excited, wave and salute come from the water bubble, a water log, a timer's end, a wake or the camera.
export function nextIdle(rand: () => number): { move: 'blink' | 'blink2'; inMs: number } {
  const r = rand(), inMs = 3000 + r * 3000
  return { move: r >= 0.32 && r < 0.38 ? 'blink2' : 'blink', inMs }
}

// Behind the day's even pace: by 22:00 the whole goal, nothing before 08:00 (London minutes).
const DRINK_FROM = 8 * 60, DRINK_TO = 22 * 60
export function isThirsty(ml: number, goal: number, londonMin: number): boolean {
  const share = Math.min(1, Math.max(0, (londonMin - DRINK_FROM) / (DRINK_TO - DRINK_FROM)))
  return ml < goal * share
}
