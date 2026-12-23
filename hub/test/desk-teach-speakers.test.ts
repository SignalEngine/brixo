import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

// The phone sends the speaker name its Teach button shows; the Hub refuses any name it does not know.
const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8')

describe('teach speaker names', () => {
  it('the two Teach buttons send exactly the names the Hub accepts', () => {
    const phone = [...read('../../desk-app/app/src/main/java/app/hub/desk/TeachActivity.kt').matchAll(/\bstart\("([^"]+)"\)/g)].map((m) => m[1])
    const hub = [...(/const SPEAKERS = \[([^\]]*)\]/.exec(read('../src/deskWakeClips.ts'))?.[1] ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1])
    expect(phone).toHaveLength(2)
    expect(phone).toEqual(hub)
  })
})
