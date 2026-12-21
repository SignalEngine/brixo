// What Jarvis says in rock paper scissors: a fixed set of lines for each moment, dry and short. The same table is in hub/web/src/desk/gameLines.ts
// (a test checks they match): the face page picks a line, shows it as the result line and plays its clip from here.
// Every line: at most 20 characters (the panel's line rule), at most 6 words, and never his own name (the wake-word mic hears the speaker).
export const GAME_LINES: Record<string, readonly string[]> = {
  win: ['Oh, you got me.', 'Well played.', 'Hm. Lucky guess.', 'Fine. Your point.', 'I let you have that.'], // he wins a round
  lose: ['Ha! Got you.', 'Mine, I think.', 'Too easy.', 'Saw that coming.', 'Unlucky. Not really.'],      // Jarvis wins a round
  draw: ['Great minds.', 'Snap.', 'Copycat.', 'A draw. Go again.'],
  matchwin: ['You win. Well done.', 'You win. Fair play.', "You win. I'll sulk.", 'You win. Rematch?'],   // he wins the match
  matchlose: ['I win. Naturally.', 'I win. Do keep up.', 'I win. Rematch?', 'I win. Unlucky.'],           // Jarvis wins the match
  again: ["Didn't catch that.", 'Missed that. Again?', 'Hm? Show me again.', 'Sorry, once more.'],        // his throw was not read
}
export const GAME_LINE_TEXTS: string[] = Object.values(GAME_LINES).flat()

// 'win0', 'matchlose3': the moment and the line's place in its list. null: no such line.
export function gameLineText(id: string): string | null {
  const m = /^([a-z]+)(\d)$/.exec(id)
  return m && Object.hasOwn(GAME_LINES, m[1]) ? GAME_LINES[m[1]][Number(m[2])] ?? null : null
}

const GAIN = 2.5, KNEE = 0.5, RATIO = 12 // the phone's boost for his talk voice (desk-app Pcm.kt boost): a line is as loud as his talk
// A saved clip (24 kHz 16-bit mono PCM) as a WAV file the face page can play.
export function voiceWav(pcm: Buffer): Buffer {
  const n = pcm.length - (pcm.length % 2)
  const out = Buffer.alloc(44 + n)
  out.write('RIFF', 0, 'ascii'); out.writeUInt32LE(36 + n, 4); out.write('WAVE', 8, 'ascii'); out.write('fmt ', 12, 'ascii')
  out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(1, 22); out.writeUInt32LE(24000, 24); out.writeUInt32LE(48000, 28); out.writeUInt16LE(2, 32); out.writeUInt16LE(16, 34)
  out.write('data', 36, 'ascii'); out.writeUInt32LE(n, 40)
  for (let i = 0; i < n; i += 2) {
    const x = (pcm.readInt16LE(i) * GAIN) / 32768
    const y = Math.abs(x) > KNEE ? Math.sign(x) * (KNEE + (Math.abs(x) - KNEE) / RATIO) : x
    out.writeInt16LE(Math.max(-32768, Math.min(32767, Math.trunc(y * 32768))), 44 + i)
  }
  return out
}
