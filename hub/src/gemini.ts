// Gemini Flash fallback for when the Claude Max plan hits its usage limit. Claude is always tried first; only a real limit envelope switches.
// The key (GEMINI_API_KEY) is read per call and never logged.
import { fillOwner, fillOwnerJson, type RunClaude } from './ai.js'

export const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.8-flash'
const BASE = 'https://generativelanguage.googleapis.com/v1beta/models'
// The API-key errors too: while Hub bills an API key (claudeEnv), a bad or empty key must reach Gemini, not fail silently.
const LIMIT_RE = /hit your .*limit|usage limit reached|invalid api key|credit balance is too low|claude code can't use your claude subscription, usually because a payment is past due/i

type Env = { type?: string; is_error?: boolean; result?: unknown; api_error_code?: string }
export const isLimitEnvelope = (o: unknown): boolean => {
  const e = o as Env | null
  return !!e && typeof e === 'object' && e.type === 'result' && e.is_error === true && (e.api_error_code === 'oauth_not_allowed_for_organization' || (typeof e.result === 'string' && LIMIT_RE.test(e.result)))
}

// Claude's stdout is one JSON envelope or stream-json lines; the last `result` line decides.
export function isLimitOutput(out: string): boolean {
  const objs: Env[] = []
  for (const l of out.split('\n')) { try { const j = JSON.parse(l); if (j && typeof j === 'object') objs.push(j) } catch { /* not JSON */ } }
  const last = objs.findLast((o) => o.type === 'result')
  return last ? isLimitEnvelope(last) : false
}

const argOf = (args: string[], flag: string) => { const i = args.indexOf(flag); return i >= 0 ? args[i + 1] : undefined }

type Part = { text: string } | { inlineData: { mimeType: string; data: string } }
export type GeminiBody = { systemInstruction?: { parts: { text: string }[] }; contents: { role: 'user'; parts: Part[] }[]; generationConfig?: object; tools?: object[] }

function userParts(args: string[], prompt: string): Part[] {
  if (argOf(args, '--input-format') !== 'stream-json') return [{ text: prompt }]
  const parts: Part[] = []
  for (const l of prompt.split('\n')) {
    let j: { type?: string; message?: { content?: unknown } }
    try { j = JSON.parse(l) } catch { continue }
    if (j?.type !== 'user') continue
    const c = j.message?.content
    if (typeof c === 'string') parts.push({ text: c })
    else if (Array.isArray(c)) for (const b of c as { type?: string; text?: string; source?: { type?: string; media_type?: string; data?: string } }[]) {
      if (b.type === 'text' && typeof b.text === 'string') parts.push({ text: b.text })
      else if (b.type === 'image' && b.source?.type === 'base64' && b.source.media_type && b.source.data) parts.push({ inlineData: { mimeType: b.source.media_type, data: b.source.data } })
    }
  }
  return parts
}

// claude -p args + prompt -> a generateContent body. Calls needing local files never get here (needsLocalFiles).
export function geminiRequest(args: string[], prompt: string): GeminiBody {
  const system = argOf(args, '--system-prompt')
  const schema = argOf(args, '--json-schema')
  const tv = argOf(args, '--tools') ?? ''
  const tools = [...(tv.includes('WebSearch') ? [{ googleSearch: {} }] : []), ...(tv.includes('WebFetch') ? [{ urlContext: {} }] : [])]
  return {
    ...(system ? { systemInstruction: { parts: [{ text: fillOwner(system) }] } } : {}),
    contents: [{ role: 'user', parts: userParts(args, fillOwner(prompt)) }],
    ...(schema ? { generationConfig: { responseMimeType: 'application/json', responseJsonSchema: JSON.parse(fillOwnerJson(schema)) } } : {}),
    ...(tools.length ? { tools } : {}),
  }
}

type Cand = { content?: { parts?: { text?: string; thought?: boolean }[] } }
const textOf = (r: { candidates?: Cand[] }) => (r.candidates?.[0]?.content?.parts ?? []).filter((p) => !p.thought && typeof p.text === 'string').map((p) => p.text).join('')

export type GeminiDeps = { fetch?: typeof fetch; key?: () => string | undefined; log?: (m: string) => void }

async function post(f: typeof fetch, key: string, body: GeminiBody, timeoutMs: number) {
  return f(`${BASE}/${GEMINI_MODEL}:generateContent`, { method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs) })
}

export async function geminiCall(args: string[], prompt: string, timeoutMs: number, d: GeminiDeps = {}): Promise<string> {
  const f = d.fetch ?? globalThis.fetch
  const key = (d.key ?? (() => process.env.GEMINI_API_KEY))()
  if (!key) throw new Error('no GEMINI_API_KEY')
  const body = geminiRequest(args, prompt)
  const res = await post(f, key, body, timeoutMs)
  if (res.status !== 200) throw new Error(`HTTP ${res.status}`)
  const text = textOf(await res.json() as { candidates?: Cand[] })
  if (!text.trim()) throw new Error('empty reply')
  return text
}

// Gemini cannot read Robin's files: a call with --add-dir or local tools (Read, Grep, Glob...) fails as before instead of answering blind.
export const needsLocalFiles = (args: string[]) =>
  args.includes('--add-dir') || (argOf(args, '--tools') ?? '').split(',').some((t) => t.trim() && !['WebSearch', 'WebFetch'].includes(t.trim()))

// Wraps a claude runner: Claude first on every call; only a usage-limit envelope goes to Gemini. Anything else behaves as before.
export function withGeminiFallback(run: RunClaude, d: GeminiDeps = {}): RunClaude {
  const log = d.log ?? console.warn
  return async (args, prompt, timeoutMs, cwd) => {
    let out: string, original: unknown = null
    try { out = await run(args, prompt, timeoutMs, cwd) } catch (e) {
      const so = (e as { stdout?: unknown })?.stdout
      if (typeof so !== 'string' || !so) throw e
      out = so; original = e
    }
    if (!isLimitOutput(out)) { if (original) throw original; return out }
    const key = (d.key ?? (() => process.env.GEMINI_API_KEY))()
    const tag = (argOf(args, '--system-prompt') ?? '').slice(0, 40)
    if (!key) { log('[gemini-fallback] claude limit hit, no GEMINI_API_KEY'); if (original) throw original; return out }
    if (needsLocalFiles(args)) { log(`[gemini-fallback] ${tag} needs local files, not sent to Gemini`); if (original) throw original; return out }
    const t0 = Date.now()
    try {
      const text = await geminiCall(args, prompt, timeoutMs, d)
      log(`[gemini-fallback] ${tag} ok ${Date.now() - t0}ms`)
      const schema = argOf(args, '--json-schema')
      const env: Record<string, unknown> = { type: 'result', is_error: false, result: text, via: 'gemini' }
      if (schema) env.structured_output = JSON.parse(text)
      return JSON.stringify(env)
    } catch (e) {
      const m = e instanceof Error ? e.message : 'error'
      log(`[gemini-fallback] ${tag} failed: ${m}`)
      throw new Error(`gemini fallback failed: ${m}`)
    }
  }
}

// Talk: stream the reply as SSE. Returns the same shape claudeModel.start does.
export type TalkHandlers = { text(t: string): void; end(ok: boolean): void }
export function geminiTalk(system: string, d: GeminiDeps & { timeoutMs?: number } = {}) {
  return (input: string, h: TalkHandlers): { kill(): void } => {
    const f = d.fetch ?? globalThis.fetch
    const log = d.log ?? console.warn
    const key = (d.key ?? (() => process.env.GEMINI_API_KEY))()
    const ctrl = new AbortController()
    let killed = false
    const t0 = Date.now()
    const timer = setTimeout(() => ctrl.abort(), d.timeoutMs ?? 30_000)
    const done = (ok: boolean, why?: string) => {
      clearTimeout(timer)
      log(`[gemini-fallback] talk ${ok ? 'ok' : `failed: ${why ?? 'error'}`} ${Date.now() - t0}ms`)
      if (!killed) h.end(ok)
    }
    void (async () => {
      try {
        if (!key) throw new Error('no GEMINI_API_KEY')
        const res = await f(`${BASE}/${GEMINI_MODEL}:streamGenerateContent?alt=sse`, {
          method: 'POST', headers: { 'x-goog-api-key': key, 'content-type': 'application/json' }, signal: ctrl.signal,
          body: JSON.stringify({ systemInstruction: { parts: [{ text: fillOwner(system) }] }, contents: [{ role: 'user', parts: [{ text: fillOwner(input) }] }] }),
        })
        if (res.status !== 200 || !res.body) throw new Error(`HTTP ${res.status}`)
        const dec = new TextDecoder()
        let buf = '', any = false
        const line = (l: string) => {
          if (!l.startsWith('data:')) return
          try { const t = textOf(JSON.parse(l.slice(5)) as { candidates?: Cand[] }); if (t && !killed) { any = true; h.text(t) } } catch { /* partial or non-JSON */ }
        }
        for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
          buf += dec.decode(chunk, { stream: true })
          const parts = buf.split('\n'); buf = parts.pop()!; parts.forEach(line)
        }
        if (buf) line(buf)
        if (!any) throw new Error('empty reply')
        done(true)
      } catch (e) { done(false, e instanceof Error ? e.message : 'error') }
    })()
    return { kill() { killed = true; clearTimeout(timer); ctrl.abort() } }
  }
}
