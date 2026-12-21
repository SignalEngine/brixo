import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { ruImport } from '../src/russian.js'
import { deepgramWords } from '../src/voice.js'
import { azureScore, scoreState } from '../src/ruScore.js'

const rows = [{ key: 'k0', kind: 'phrase', pos: 1, en: 'How are you?', ru: 'Как дела́?', note: null, source: 't' }]
type Listen = NonNullable<NonNullable<Parameters<typeof createApi>[1]>['russian']>['listen']
type Score = NonNullable<NonNullable<Parameters<typeof createApi>[1]>['russian']>['score']
function rig(listen?: Listen, score?: Score) {
  const db = openDb(':memory:')
  ruImport(db, rows, 'plain', new Date().toISOString())
  const app = createApi(db, { russian: { has: () => false, wav: () => null, topUp: () => {}, listen, score } })
  const post = (p: string, b: unknown) => app.request(p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })
  const md5 = () => ['ru_cards', 'ru_reviews'].map((t) => createHash('md5').update(JSON.stringify(db.prepare(`SELECT * FROM ${t}`).all())).digest('hex')).join()
  const id = (db.prepare('SELECT id FROM ru_cards').get() as { id: number }).id
  return { db, post, md5, id }
}
const ok = { mime: 'audio/webm;codecs=opus', audioBase64: 'AAAA' }

describe('POST /api/russian/check', () => {
  it('503 without listen, 400 bad mime or audio, 404 bad card, 502 on throw', async () => {
    expect((await rig().post('/api/russian/check', { cardId: 1, ...ok })).status).toBe(503)
    const r = rig(async () => ({ transcript: '', words: [] }))
    expect((await r.post('/api/russian/check', { cardId: r.id, mime: 'audio/wav', audioBase64: 'AAAA' })).status).toBe(400)
    expect((await r.post('/api/russian/check', { cardId: r.id, mime: 'audio/webm' })).status).toBe(400)
    expect((await r.post('/api/russian/check', { cardId: 999, ...ok })).status).toBe(404)
    const t = rig(async () => { throw new Error('deepgram 500') })
    const res = await t.post('/api/russian/check', { cardId: t.id, ...ok })
    expect(res.status).toBe(502); expect(await res.json()).toEqual({ error: "Couldn't check that. Try again." })
  })
  it('empty words -> heard empty; words -> coloured with sounds; from slices; writes nothing', async () => {
    let words: { word: string; confidence: number }[] = []
    const r = rig(async () => ({ transcript: words.map((w) => w.word).join(' '), words }))
    const before = r.md5()
    expect(await (await r.post('/api/russian/check', { cardId: r.id, ...ok })).json()).toEqual({ heard: '', words: [] })
    words = [{ word: 'как', confidence: 0.91 }, { word: 'дом', confidence: 0.84 }]
    expect(await (await r.post('/api/russian/check', { cardId: r.id, ...ok })).json()).toEqual({ heard: 'как дом', words: [{ text: 'Как', state: 'ok', sounds: 'kak' }, { text: 'дела́', state: 'miss', sounds: 'delA' }] })
    expect(((await (await r.post('/api/russian/check', { cardId: r.id, ...ok, from: 1 })).json()) as { words: unknown[] }).words).toHaveLength(1)
    expect(r.md5()).toBe(before)
  })
  it('sends the card words, stress marks and punctuation stripped, as the listen hint', async () => {
    let hint: string[] = []
    const r = rig(async (_a, _m, h) => { hint = h; return { transcript: '', words: [] } })
    await r.post('/api/russian/check', { cardId: r.id, ...ok })
    expect(hint).toEqual(['как', 'дела'])
  })
  it('/review stores heard', async () => {
    const r = rig()
    for (let i = 0; i < 3; i++) await r.post('/api/russian/intro', { cardId: r.id })
    expect((await r.post('/api/russian/review', { cardId: r.id, grade: 'again', heard: 'как тело' })).status).toBe(200)
    expect(r.db.prepare('SELECT heard FROM ru_reviews').all()).toEqual([{ heard: 'как тело' }])
  })
})

describe('deepgramWords', () => {
  const reply = (j: unknown, status = 200) => (async () => new Response(JSON.stringify(j), { status })) as unknown as typeof fetch
  it('reads the raw word list, no smart_format; throws on non-OK; empty when no results', async () => {
    let url = ''
    const f = (async (u: string) => { url = u; return new Response(JSON.stringify({ results: { channels: [{ alternatives: [{ transcript: ' как дела ', words: [{ word: 'как', confidence: 0.9 }] }] }] } })) }) as unknown as typeof fetch
    expect(await deepgramWords(Buffer.from('x'), 'audio/webm', 'k', f)).toEqual({ transcript: 'как дела', words: [{ word: 'как', confidence: 0.9 }] })
    expect(url).toBe('https://api.deepgram.com/v1/listen?model=nova-3&language=ru')
    await deepgramWords(Buffer.from('x'), 'audio/webm', 'k', f, ['как', 'дела'])
    expect(url).toBe('https://api.deepgram.com/v1/listen?model=nova-3&language=ru&keyterm=%D0%BA%D0%B0%D0%BA&keyterm=%D0%B4%D0%B5%D0%BB%D0%B0')
    await expect(deepgramWords(Buffer.from('x'), 'audio/webm', 'k', reply({}, 401))).rejects.toThrow('deepgram 401')
    expect(await deepgramWords(Buffer.from('x'), 'audio/webm', 'k', reply({}))).toEqual({ transcript: '', words: [] })
  })
})

describe('check with the Azure sound scorer', () => {
  const w = (word: string, acc: number, err = 'None') => ({ word, acc, err })
  it('scores the card words by accuracy, sends the stress-free phrase, writes nothing', async () => {
    let ref = ''
    const r = rig(undefined, async (_a, t) => { ref = t; return [w('Как', 95), w('дела', 30)] })
    const before = r.md5()
    expect(await (await r.post('/api/russian/check', { cardId: r.id, ...ok })).json()).toEqual({ heard: 'Как дела', words: [{ text: 'Как', state: 'ok', sounds: 'kak' }, { text: 'дела́', state: 'close', sounds: 'delA' }] })
    expect(ref).toBe('Как дела')
    expect(r.md5()).toBe(before)
  })
  it('silence -> heard empty; Omission or <40 -> miss', async () => {
    let out = [] as ReturnType<typeof w>[]
    const r = rig(undefined, async () => out)
    expect(await (await r.post('/api/russian/check', { cardId: r.id, ...ok })).json()).toEqual({ heard: '', words: [] })
    out = [w('Как', 0, 'Omission'), w('дела', 12, 'Mispronunciation')]
    expect(((await (await r.post('/api/russian/check', { cardId: r.id, ...ok })).json()) as { words: { state: string }[] }).words.map((x) => x.state)).toEqual(['miss', 'miss'])
  })
  it('Azure throws or returns a different word count -> the Deepgram word check; no listen -> 502', async () => {
    const listen: Listen = async () => ({ transcript: 'как дела', words: [{ word: 'как', confidence: 0.9 }, { word: 'дела', confidence: 0.9 }] })
    const a = rig(listen, async () => { throw new Error('azure 500') })
    expect(((await (await a.post('/api/russian/check', { cardId: a.id, ...ok })).json()) as { heard: string }).heard).toBe('как дела')
    const b = rig(listen, async () => [w('Как', 90)])
    expect(((await (await b.post('/api/russian/check', { cardId: b.id, ...ok })).json()) as { heard: string }).heard).toBe('как дела')
    const c = rig(undefined, async () => { throw new Error('azure 500') })
    expect((await c.post('/api/russian/check', { cardId: c.id, ...ok })).status).toBe(502)
  })
  it('azureScore reads NBest words; non-Success = []; non-OK throws; scoreState bands', async () => {
    const f = (j: unknown, status = 200) => (async () => new Response(JSON.stringify(j), { status })) as unknown as typeof fetch
    const wav = async () => Buffer.from('x')
    expect(await azureScore(Buffer.from('a'), 'Как дела', 'k', 'uksouth', f({ RecognitionStatus: 'Success', NBest: [{ Words: [{ Word: 'Как', AccuracyScore: 99, ErrorType: 'None' }] }] }), wav)).toEqual([w('Как', 99)])
    expect(await azureScore(Buffer.from('a'), 'Как', 'k', 'uksouth', f({ RecognitionStatus: 'InitialSilenceTimeout' }), wav)).toEqual([])
    await expect(azureScore(Buffer.from('a'), 'Как', 'k', 'uksouth', f({}, 401), wav)).rejects.toThrow('azure 401')
    expect([w('a', 40), w('a', 39), w('a', 25), w('a', 24), w('a', 90, 'Omission')].map(scoreState)).toEqual(['ok', 'close', 'close', 'miss', 'miss'])
  })
})
