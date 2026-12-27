// "Learn languages": the voice test, and the language codes that go to the speech services. All fakes.
import { afterEach, describe, expect, it } from 'vitest'
import type { DatabaseSync } from 'node:sqlite'
import { openDb } from '../src/db.js'
import { setLang } from '../src/learnLang.js'
import { createVoiceTest, type VoiceTestDeps } from '../src/learnVoice.js'
import { azureScore } from '../src/ruScore.js'
import { RU_STT_URL } from '../src/russianDrill.js'

afterEach(() => setLang('ru'))

const get = (db: DatabaseSync, key: string) => (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value
const set = (db: DatabaseSync, key: string, value: string) => db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
const SAYS = ['buenos días', 'muy bien', 'hasta luego', 'gracias']

function hub(o: Partial<VoiceTestDeps> & { code?: string } = {}) {
  const db = openDb(':memory:')
  const ins = db.prepare("INSERT INTO ru_cards (kind, key, pos, en, ru, say, source, at) VALUES ('phrase', ?, ?, 'x', ?, ?, 'ai', '2026-12-27')")
  SAYS.forEach((s, i) => ins.run(`es-ES:p:000${i + 1}`, i + 1, s, s))
  set(db, 'learn_language', o.code ?? 'es-ES'); setLang(o.code ?? 'es-ES')
  set(db, 'ru_voice_gate', 'pass')
  const made: string[] = []
  const deps: VoiceTestDeps = {
    db,
    record: async (say) => { made.push(say) },
    pcm: (say) => (made.includes(say) ? Buffer.from(say) : null),
    listen: async (wav) => wav.subarray(44).toString(),
    stream: async (pcm) => pcm.toString(),
    ...o,
  }
  return { db, made, run: createVoiceTest(deps), voice: () => JSON.parse(get(db, 'learn_voice') ?? 'null') }
}
const heard = (words: string[]) => async () => words.shift()!

describe('voice test', () => {
  it('all works: 3 clips, sound and mic on, gate passed', async () => {
    const h = hub()
    await h.run()
    expect(h.made).toEqual(SAYS.slice(0, 3))
    expect(h.voice()).toEqual({ sound: true, mic: true, note: null })
    expect([get(h.db, 'ru_voice_gate'), get(h.db, 'ru_say_form')]).toEqual(['pass', 'plain'])
  })

  it('2 of 3 is enough; 1 of 3 is text only and clears the gate', async () => {
    const two = hub({ listen: heard(['buenos días', 'muy bien', 'no sé']) })
    await two.run()
    expect(two.voice().sound).toBe(true)
    setLang('ru')
    let streamed = 0
    const one = hub({ listen: heard(['buenos días', 'no', 'no']), stream: async () => { streamed++; return '' } })
    await one.run()
    expect(one.voice()).toEqual({ sound: false, mic: false, note: "I can't say Spanish well enough yet, so these lessons are text only." })
    expect([get(one.db, 'ru_voice_gate'), get(one.db, 'ru_say_form')]).toEqual([undefined, undefined])
    expect(streamed).toBe(0) // the stream is tried only when sound is on
  })

  it('the live stream alone decides the mic', async () => {
    const h = hub({ stream: heard(['buenos días', '', '']) })
    await h.run()
    expect(h.voice()).toEqual({ sound: true, mic: false, note: null })
  })

  it('a listener that errors: sound on, mic off', async () => {
    const h = hub({ listen: async () => { throw new Error('deepgram 500') } })
    await h.run()
    expect(h.voice()).toEqual({ sound: true, mic: false, note: null })
  })

  it('no voice key, and no listening key', async () => {
    const none = hub({ record: undefined })
    await none.run()
    expect(none.voice()).toEqual({ sound: false, mic: false, note: 'Lessons have no sound yet. Add an ElevenLabs key to hear them.' })
    setLang('ru')
    const deaf = hub({ listen: undefined, stream: undefined })
    await deaf.run()
    expect(deaf.voice()).toEqual({ sound: true, mic: false, note: 'Add a Deepgram key and I can check how you say it.' })
  })

  it('clips that cannot be made fail the step', async () => {
    const h = hub({ pcm: () => null, wait: async () => {} })
    await expect(h.run()).rejects.toThrow()
    expect(h.voice()).toBeNull()
    expect(h.made).toHaveLength(4) // one clip, 4 tries
  })

  it('a busy voice service (429) is tried again, and the lessons still get sound', async () => {
    let tries = 0
    const h = hub({ wait: async () => {}, record: async (say) => { if (++tries > 2) h.made.push(say) } })
    await h.run()
    expect(tries).toBe(5)
    expect(h.voice().sound).toBe(true)
  })

  it('the existing learner is never re-tested', async () => {
    const h = hub({ code: 'ru' })
    h.db.exec("DELETE FROM settings WHERE key = 'learn_language'")
    await h.run()
    expect(h.made).toEqual([])
    expect(get(h.db, 'ru_voice_gate')).toBe('pass')
  })
})

describe('language codes passed through', () => {
  it('the live stream and Azure', async () => {
    expect(RU_STT_URL('nova-3')).toContain('language=ru&encoding=linear16&sample_rate=16000')
    expect(RU_STT_URL('nova-3', 'no', 24000)).toContain('language=no&encoding=linear16&sample_rate=24000')
    setLang('es-419')
    expect(RU_STT_URL('nova-3')).toContain('language=es-419&')
    const urls: string[] = []
    const fake = (async (u: string) => { urls.push(u); return new Response(JSON.stringify({ RecognitionStatus: 'NoMatch' })) }) as typeof fetch
    await azureScore(Buffer.alloc(1), 'x', 'k', 'uksouth', fake, async (a) => a)
    await azureScore(Buffer.alloc(1), 'x', 'k', 'uksouth', fake, async (a) => a, 'es-MX')
    expect(urls.map((u) => new URL(u).searchParams.get('language'))).toEqual(['ru-RU', 'es-MX'])
  })
})

describe('U2 the language changed while the test ran', () => {
  const rows = (db: DatabaseSync) => db.prepare("SELECT key, value FROM settings WHERE key IN ('ru_voice_gate', 'ru_say_form', 'learn_voice') ORDER BY key").all().map((r) => ({ ...r }))
  it.each(['another', 'none'])('%s language at the end: nothing is written or deleted', async (now) => {
    const h = hub({ listen: async () => {
      if (now === 'none') h.db.exec("DELETE FROM settings WHERE key = 'learn_language'")
      else set(h.db, 'learn_language', 'ru')
      set(h.db, 'ru_voice_gate', 'pass'); set(h.db, 'ru_say_form', 'stress'); set(h.db, 'learn_voice', '{"sound":true,"mic":true,"note":null}')
      return 'no' // the test ends with a fail
    } })
    await h.run()
    expect(rows(h.db)).toEqual([{ key: 'learn_voice', value: '{"sound":true,"mic":true,"note":null}' }, { key: 'ru_say_form', value: 'stress' }, { key: 'ru_voice_gate', value: 'pass' }])
  })
})
