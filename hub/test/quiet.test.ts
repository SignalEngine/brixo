import { describe, expect, it } from 'vitest'
import { quietAsk } from '../src/quiet.js'

describe('quietAsk: "quiet mode" / "talk mode" as the whole utterance', () => {
  it.each(['Quiet mode.', 'quiet mode please', 'Go into quiet mode', 'Jarvis, quiet mode', 'Hey Jarvis, quiet mode.', 'Quite mode', 'silent mode on', 'switch to quiet mode', 'turn on quiet mode'])('"%s" turns it on', (w) => { expect(quietAsk(w)).toBe('on') })
  it.each(['Talk mode.', 'talk mode please', 'Speak.', 'speak again', 'you can talk again', 'quiet mode off', 'turn off quiet mode', 'go back to talk mode', 'voice mode', 'Jarvis, talk mode'])('"%s" turns it off', (w) => { expect(quietAsk(w)).toBe('off') })
  it.each(['what is quiet mode', 'quiet', 'be quiet', 'talk', 'speak to Ana about the mode', 'set a quiet mode timer for ten minutes', 'is talk mode on', ''])('"%s" is not a mode ask', (w) => { expect(quietAsk(w)).toBeNull() })
})
