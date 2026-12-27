// "Learn languages": can the Hub voice say this language, and can it be heard? Takes the place of the Russian hand gate.
import type { DatabaseSync } from 'node:sqlite'
import { currentLang, lang } from './learnLang.js'
import { ruMatches } from './russian.js'
import { cardWav } from './russianClips.js'
import { ruEar, RU_STT_URL } from './russianDrill.js'

export type LearnVoice = { sound: boolean; mic: boolean; note: string | null }
export type VoiceTestDeps = {
  db: DatabaseSync
  record?: (say: string) => Promise<void> // make one clip with the Hub voice; absent = no voice key
  pcm: (say: string) => Buffer | null // the saved clip, 24 kHz
  listen?: (wav: Buffer) => Promise<string> // speech to text of a whole clip; absent = no listening key
  stream?: (pcm: Buffer) => Promise<string> // the same clip through the live stream
  wait?: () => Promise<void> // between tries of a clip
}

/** One clip through the live stream, with silence after it so the service sees the end. '' = heard nothing. */
export function streamHear(key: string, pcm: Buffer): Promise<string> {
  const ear = ruEar(key, { url: RU_STT_URL(process.env.RUSSIAN_STT_MODEL ?? 'nova-3', lang().stt, 24000) })
  return new Promise((done) => {
    const finish = (t: string) => { clearTimeout(timer); ear.close(); done(t) }
    const timer = setTimeout(() => finish(''), 15_000)
    ear.onFinal(finish)
    ear.send(pcm)
    ear.send(Buffer.alloc(24000 * 2 * 2)) // 2 s, 16-bit mono
  })
}

export function createVoiceTest(o: VoiceTestDeps): () => Promise<void> {
  const put = (key: string, value: string) => o.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value)
  const wait = o.wait ?? (() => new Promise<void>((r) => setTimeout(r, 2000)))
  const finish = (v: LearnVoice, code: string | undefined) => {
    if (currentLang(o.db)?.code !== code) return // the language changed while the test ran: these results are not its own
    if (v.sound) { put('ru_voice_gate', 'pass'); put('ru_say_form', 'plain') }
    else o.db.prepare("DELETE FROM settings WHERE key IN ('ru_voice_gate', 'ru_say_form')").run()
    put('learn_voice', JSON.stringify(v))
  }
  /** At least 2 of 3 clips come back as the card's words. Null = the service failed: nothing could listen. */
  const hears = async (cards: { ru: string; clip: Buffer }[], hear: (clip: Buffer) => Promise<string>): Promise<boolean | null> => {
    let ok = 0
    try { for (const c of cards) if (ruMatches(c.ru, await hear(c.clip))) ok++ } catch { return null }
    return ok >= 2
  }
  return async () => {
    const code = currentLang(o.db)?.code
    // An existing learner has no learn_language setting: their voice was checked by hand and is never re-tested or changed.
    if (!o.db.prepare("SELECT 1 FROM settings WHERE key = 'learn_language'").get()) return
    if (!o.record) return finish({ sound: false, mic: false, note: 'Lessons have no sound yet. Add an ElevenLabs key to hear them.' }, code)
    const cards = o.db.prepare("SELECT ru, say FROM ru_cards WHERE kind = 'phrase' AND suspended = 0 ORDER BY pos LIMIT 3").all() as { ru: string; say: string }[]
    const clips: { ru: string; clip: Buffer }[] = []
    for (const c of cards) {
      // The voice service refuses a few requests at once (429) and shares that limit with everything Brixo says.
      let clip: Buffer | null = null
      for (let i = 0; !clip && i < 4; i++) { if (i) await wait(); await o.record(c.say); clip = o.pcm(c.say) }
      if (!clip) throw new Error('the voice clip was not made') // a service failure, not a bad voice: the step is tried again
      clips.push({ ru: c.ru, clip })
    }
    if (!o.listen) return finish({ sound: true, mic: false, note: 'Add a Deepgram key and I can check how you say it.' }, code)
    const heard = await hears(clips, (pcm) => o.listen!(cardWav(pcm)))
    if (heard === false) return finish({ sound: false, mic: false, note: `I can't say ${lang().spoken} well enough yet, so these lessons are text only.` }, code)
    const mic = heard === true && !!o.stream && (await hears(clips, o.stream)) === true
    finish({ sound: true, mic, note: null }, code)
  }
}
