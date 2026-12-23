import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// Hub refuses any write to /api without a JSON content-type (the CSRF gate in src/api.ts), and a refusal can be silent.
const SRC = new URL('../src/', import.meta.url)

// The text of each fetch(...) or call(...) (api.ts's helper, which adds no header), by counting parentheses.
function fetchCalls(src: string): string[] {
  const out: string[] = []
  for (const m of src.matchAll(/\b(fetch|call)(<[^()]*?>)?\(/g)) {
    let depth = 0, i = m.index + m[0].length - 1
    for (; i < src.length; i++) { if (src[i] === '(') depth++; else if (src[i] === ')' && --depth === 0) break }
    out.push(src.slice(m.index, i + 1))
  }
  return out
}
export const unsafeWrites = (src: string): string[] => fetchCalls(src).filter((c) =>
  /method:\s*['"`](POST|PUT|DELETE|PATCH)/.test(c) && /api\/|\((url|path)\b/.test(c) && !/content-type/i.test(c) && !/body:\s*(fd|form|formData|blob|audio|file)\b|new (FormData|Blob|ArrayBuffer)/i.test(c))

describe('every write to /api names its content type', () => {
  it('the scan sees a bare POST and passes a good one', () => {
    expect(unsafeWrites("fetch(`/api/x/${a(1)}`, { method: 'POST' })")).toHaveLength(1)
    expect(unsafeWrites("fetch('/api/x', { method: 'DELETE', headers: { 'content-type': 'application/json' } })")).toHaveLength(0)
  })
  it('web/src has none', () => {
    const files = (readdirSync(SRC, { recursive: true }) as string[]).filter((f) => /\.tsx?$/.test(f))
    expect(files.length).toBeGreaterThan(20)
    expect(files.flatMap((f) => unsafeWrites(readFileSync(new URL(f, SRC), 'utf8')).map((c) => `${f}: ${c.slice(0, 100)}`))).toEqual([])
  })
})
