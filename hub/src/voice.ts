import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const WHISPER_BIN = process.env.WHISPER_BIN ?? join(homedir(), 'whisper.cpp/build/bin/whisper-cli')
export const WHISPER_MODEL = process.env.WHISPER_MODEL ?? join(homedir(), 'whisper.cpp/models/ggml-base.en.bin')

const MIME: Record<string, string> = { ogg: 'audio/ogg', oga: 'audio/ogg', webm: 'audio/webm', m4a: 'audio/mp4', mp4: 'audio/mp4' }

// Deepgram prerecorded, nova-3 en-GB. Throws on any failure so the caller can fall back to whisper.
export async function deepgramTranscribe(path: string, key: string, doFetch: typeof fetch): Promise<string> {
  const contentType = MIME[path.split('.').pop()?.toLowerCase() ?? ''] ?? 'application/octet-stream'
  const res = await doFetch('https://api.deepgram.com/v1/listen?model=nova-3&language=en-GB&smart_format=true', {
    method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': contentType }, body: await readFile(path),
  })
  if (!res.ok) throw new Error(`deepgram ${res.status}`)
  const j = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string }[] }[] } }
  const t = j.results?.channels?.[0]?.alternatives?.[0]?.transcript
  if (typeof t !== 'string') throw new Error('deepgram: no transcript')
  return t.trim()
}

// Deepgram nova-3 (Russian unless told), raw word list with per-word confidence (no smart_format). Throws on any failure.
// keyterms = the words he is aiming for: Deepgram leans toward them, so an accented right answer is heard right (accent test 2026-11-26: right verdicts 24/30 -> 28/30, wrong answers still fail 12/12).
export async function deepgramWords(audio: Buffer, contentType: string, key: string, doFetch: typeof fetch, keyterms: string[] = [], lang = 'ru'): Promise<{ transcript: string; words: { word: string; confidence: number }[] }> {
  const kt = keyterms.map((w) => '&keyterm=' + encodeURIComponent(w)).join('')
  const res = await doFetch('https://api.deepgram.com/v1/listen?model=nova-3&language=' + lang + kt, {
    method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': contentType }, body: new Uint8Array(audio),
  })
  if (!res.ok) throw new Error(`deepgram ${res.status}`)
  const j = (await res.json()) as { results?: { channels?: { alternatives?: { transcript?: string; words?: { word?: string; confidence?: number }[] }[] }[] } }
  const alt = j.results?.channels?.[0]?.alternatives?.[0]
  const words = (alt?.words ?? []).filter((w) => typeof w.word === 'string' && w.word).map((w) => ({ word: w.word!, confidence: typeof w.confidence === 'number' ? w.confidence : 0 }))
  return { transcript: (alt?.transcript ?? '').trim(), words }
}

export async function whisperTranscribe(oggPath: string): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'hub-voice-'))
  try {
    const wav = join(dir, 'out.wav')
    await run('ffmpeg', ['-y', '-i', oggPath, '-ar', '16000', '-ac', '1', wav])
    await run(WHISPER_BIN, ['-m', WHISPER_MODEL, '-f', wav, '-nt', '-otxt'])
    return (await readFile(`${wav}.txt`, 'utf8')).trim()
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// Deepgram when DEEPGRAM_API_KEY is set; whisper.cpp when it is not or Deepgram fails.
export function createTranscribe(o: { key?: string; fetch?: typeof fetch; whisper?: (p: string) => Promise<string> } = {}) {
  return async (path: string): Promise<string> => {
    const key = o.key ?? process.env.DEEPGRAM_API_KEY
    if (key) {
      try { return await deepgramTranscribe(path, key, o.fetch ?? fetch) } catch { /* fall back to whisper */ }
    }
    return (o.whisper ?? whisperTranscribe)(path)
  }
}

export const transcribe = createTranscribe()
