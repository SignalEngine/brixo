// What Jarvis says in rock paper scissors. The same table as hub/src/deskGameLines.ts (a test checks they match): Hub records each line once in
// his talk voice; this page picks one, shows it as the result line and plays its clip. At most 20 characters, at most 6 words, never his name.
export type LineMoment = 'win' | 'lose' | 'draw' | 'matchwin' | 'matchlose' | 'again'
export const GAME_LINES: Record<LineMoment, readonly string[]> = {
  win: ['Oh, you got me.', 'Well played.', 'Hm. Lucky guess.', 'Fine. Your point.', 'I let you have that.'],
  lose: ['Ha! Got you.', 'Mine, I think.', 'Too easy.', 'Saw that coming.', 'Unlucky. Not really.'],
  draw: ['Great minds.', 'Snap.', 'Copycat.', 'A draw. Go again.'],
  matchwin: ['You win. Well done.', 'You win. Fair play.', "You win. I'll sulk.", 'You win. Rematch?'],
  matchlose: ['I win. Naturally.', 'I win. Do keep up.', 'I win. Rematch?', 'I win. Unlucky.'],
  again: ["Didn't catch that.", 'Missed that. Again?', 'Hm? Show me again.', 'Sorry, once more.'],
}
export type Line = { moment: LineMoment; i: number; text: string }
export const LINE_RATE = 1.15 // his talk voice is played 1.15 times faster on the phone (TalkSocket SPEECH_SPEED)
export const lineUrl = (l: { moment: LineMoment; i: number }): string => `/api/desk/game-line/${l.moment}${l.i}`

// A line for a moment, never the one said last time for that moment.
export function createLinePicker(rand: () => number = Math.random): (m: LineMoment) => Line {
  const last: Partial<Record<LineMoment, number>> = {}
  return (m) => {
    const pool = GAME_LINES[m].map((_, i) => i).filter((i) => i !== last[m])
    const i = pool[Math.min(pool.length - 1, Math.floor(rand() * pool.length))]
    last[m] = i
    return { moment: m, i, text: GAME_LINES[m][i] }
  }
}

// One sound at a time: a new line cuts the one before it. A clip that is not there (404), or a browser that will not play, is silence: the
// words are on the screen.
export function createLinePlayer(make: () => HTMLAudioElement = () => new Audio()): { play(l: Line): void; stop(): void } {
  let el: HTMLAudioElement | null = null
  return {
    play(l) {
      try {
        el ??= make()
        el.pause(); el.src = lineUrl(l); el.defaultPlaybackRate = LINE_RATE; el.playbackRate = LINE_RATE
        void Promise.resolve(el.play()).catch(() => {})
      } catch { /* no Audio here */ }
    },
    stop() { try { el?.pause() } catch { /* nothing was playing */ } },
  }
}
