import { spawn } from 'node:child_process'

// Azure Pronunciation Assessment (ru-RU): scores each word of the KNOWN phrase 0-100 instead of guessing words
// (Robin 11-26: Deepgram turned сколько into "скуке"). Billed as normal speech-to-text; free tier 5 h/month.
export type RuScored = { word: string; acc: number; err: string }

const toWav = (audio: Buffer): Promise<Buffer> => new Promise((ok, bad) => {
  const p = spawn('ffmpeg', ['-loglevel', 'error', '-protocol_whitelist', 'pipe', '-i', 'pipe:0', '-t', '60', '-ar', '16000', '-ac', '1', '-c:a', 'pcm_s16le', '-f', 'wav', 'pipe:1'])
  const out: Buffer[] = []
  p.stdout.on('data', (d: Buffer) => out.push(d))
  p.on('error', bad)
  p.on('close', (code) => (code === 0 ? ok(Buffer.concat(out)) : bad(new Error(`ffmpeg exit ${code}`))))
  p.stdin.on('error', () => {}) // ffmpeg may close stdin early on bad input; the exit code reports it
  p.stdin.end(audio)
})

// Words come back in reference order because miscue is off; turning on EnableMiscue would break the by-position match in russianApi.
// [] = heard nothing (silence or no speech). Throws on a service error, so the caller can fall back.
export async function azureScore(audio: Buffer, ref: string, key: string, region: string, doFetch: typeof fetch = fetch, wav = toWav, locale = 'ru-RU'): Promise<RuScored[]> {
  const pa = Buffer.from(JSON.stringify({ ReferenceText: ref, GradingSystem: 'HundredMark', Granularity: 'Word', Dimension: 'Comprehensive' })).toString('base64')
  const res = await doFetch(`https://${region}.stt.speech.microsoft.com/speech/recognition/conversation/cognitiveservices/v1?language=${locale}&format=detailed`, {
    method: 'POST',
    headers: { 'Ocp-Apim-Subscription-Key': key, 'Pronunciation-Assessment': pa, 'Content-Type': 'audio/wav; codecs=audio/pcm; samplerate=16000' },
    body: new Uint8Array(await wav(audio)),
    signal: AbortSignal.timeout(15000),
  })
  if (!res.ok) throw new Error(`azure ${res.status}`)
  const d = (await res.json()) as { RecognitionStatus?: string; NBest?: { Words?: { Word: string; AccuracyScore?: number; ErrorType?: string }[] }[] }
  if (d.RecognitionStatus !== 'Success') return []
  return (d.NBest?.[0]?.Words ?? []).map((w) => ({ word: w.Word, acc: w.AccuracyScore ?? 0, err: w.ErrorType ?? 'None' }))
}

// Robin 11-27: 60 (set on the computer voice) passed 5 of his 23 Good morning tries, 40 passes 10. Azure's own Mispronunciation flag stays below 60.
export const scoreState = (s: RuScored): 'ok' | 'close' | 'miss' => (s.err === 'Omission' || s.acc < 25 ? 'miss' : s.acc < 40 ? 'close' : 'ok')
