import { describe, expect, it } from 'vitest'
import { createApi } from '../src/api.js'
import { openDb } from '../src/db.js'
import { items } from '../web/src/settings/table.js'

// The app's stepper limits and the server's rules must be the same numbers.
const put = async (key: string, value: string) => (await createApi(openDb(':memory:')).request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ [key]: value }) })).status
const round = (n: number) => String(Math.round(n * 100) / 100)

describe('stepper limits agree with the server', () => {
  const numbers = items().filter((i) => i.kind === 'stepper')
  it('covers all nine number settings', () => expect(numbers).toHaveLength(9))
  it.each(numbers.map((i) => [i.id, i] as const))('%s', async (key, i) => {
    const least = i.decimal ? 0.01 : 1
    expect(await put(key, String(i.min))).toBe(200)
    expect(await put(key, String(i.max))).toBe(200)
    for (const out of [i.min! - least, i.min! - i.step!, i.max! + least, i.max! + i.step!]) expect(await put(key, round(out)), round(out)).toBe(400)
  })
})
