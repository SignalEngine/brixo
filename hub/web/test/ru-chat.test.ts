import { describe, expect, it } from 'vitest'
import { canSkip, chatStatus, endLine, failTry, firstTurn, lineStart, nextLine, pickScript, checkTurn, skipLine, type Turn } from '../src/ruChat'
import { RUSSIAN, setPageLang } from '../src/learnView'

setPageLang(RUSSIAN) // these are the Russian learner's words

const lines = [{ who: 'you' as const }, { who: 'them' as const }, { who: 'you' as const }]
const ok = [{ text: 'дела́', state: 'ok' as const, sounds: 'delA' }]
const bad = [{ text: 'Как', state: 'ok' as const, sounds: 'kak' }, { text: 'дела́', state: 'miss' as const, sounds: 'delA' }]

describe('chat turn machine', () => {
  it('a passing check marks the line said, then moves to the next line', () => {
    const t = checkTurn(firstTurn(), ok)
    expect(t.marks[0]).toBe('said')
    expect(t.msg).toBeNull()
    expect(nextLine(t)).toMatchObject({ i: 1, tries: 0, msg: null, red: null })
  })
  it('a miss keeps the line and shows the retry with the red word', () => {
    const t = checkTurn(firstTurn(), bad)
    expect(t.i).toBe(0)
    expect(t.marks[0]).toBeUndefined()
    expect(t.msg).toBe('Not quite. Red word: дела́. Try again.')
    expect(t.red).toEqual(bad)
    expect(canSkip(t)).toBe(false)
  })
  it('no scored word is silence, never a pass', () => {
    const t = checkTurn(firstTurn(), [])
    expect(t.marks[0]).toBeUndefined()
    expect(t.msg).toBe("Didn't catch that. Tap Try again and say it.")
  })
  it('each failure has its own copy', () => {
    expect(failTry(firstTurn(), 'check').msg).toBe("Couldn't check that. Tap Try again.")
    expect(failTry(firstTurn(), 'silence').msg).toBe("Didn't catch that. Tap Try again and say it.")
    expect(failTry(firstTurn(), 'blocked').msg).toBe('The mic is blocked. Phone Settings → Apps → Brixo (or Chrome) → Permissions → Microphone → Allow. Then tap Try again.')
  })
  it('2 failed tries of any kind offer Skip, and the next line starts fresh', () => {
    const kinds = [(t: Turn) => checkTurn(t, bad), (t: Turn) => checkTurn(t, []), (t: Turn) => failTry(t, 'check'), (t: Turn) => failTry(t, 'blocked')]
    for (const a of kinds) for (const b of kinds) {
      expect(canSkip(a(firstTurn()))).toBe(false)
      const two = b(a(firstTurn()))
      expect(canSkip(two)).toBe(true)
      expect(canSkip(nextLine(two))).toBe(false)
      expect(two.misses).toBe(2)
    }
  })
  it('your line with no audio skips "Listen first", says to read it, and goes to the mic', () => {
    const quiet = { who: 'you' as const, audio: false }
    expect(lineStart(quiet)).toBe('open')
    expect(lineStart({ who: 'you', audio: true })).toBe('first')
    expect([lineStart({ who: 'them', audio: true }), lineStart({ who: 'them', audio: false })]).toEqual(['them', 'nosound'])
    for (const phase of ['opening', 'listening', 'checking'] as const) expect(chatStatus(phase, quiet, null)).toBe('No sound yet. Read the Russian and say it.')
    expect(chatStatus('retry', quiet, "Couldn't check that. Tap Try again.")).toBe("Couldn't check that. Tap Try again.")
    expect(chatStatus('passed', quiet, null)).toBeNull()
    const loud = { who: 'you' as const, audio: true }
    expect([chatStatus('first', loud, null), chatStatus('listening', loud, null), chatStatus('them', { who: 'them', audio: true }, null), chatStatus('nosound', { who: 'them', audio: false }, null)])
      .toEqual(['Your turn. Listen first.', 'Now you say it', null, 'No sound yet. It is still being made. Read the English.'])
  })
  it('end line counts skipped lines in m but not in n', () => {
    let t = nextLine(nextLine(checkTurn(firstTurn(), ok)))
    t = skipLine(failTry(failTry(t, 'silence'), 'silence'))
    expect(t).toMatchObject({ i: 3 })
    expect(endLine(t, lines)).toBe('Chat done. 1 of 2 lines said.')
    expect(endLine(skipLine(nextLine(skipLine(firstTurn()))), lines)).toBe('Chat done. Try again another time.')
  })
  it('picks the script played least recently; never played comes first, in table order', () => {
    const names = ['a', 'b', 'c']
    expect(pickScript(names, {})).toBe('a')
    expect(pickScript(names, { a: 5 })).toBe('b')
    expect(pickScript(names, { a: 5, b: 9, c: 7 })).toBe('a')
    expect(pickScript(['a'], { a: 5 })).toBe('a')
  })
})
