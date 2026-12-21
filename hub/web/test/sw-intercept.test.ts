import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import vm from 'node:vm'
import { describe, expect, it } from 'vitest'

// sw.js is a plain script: run it in a context with a fake `self` and read its intercept().
const ctx: any = { self: { addEventListener() {} }, caches: {}, fetch() {}, location: { origin: 'https://hub' }, URL }
vm.createContext(ctx)
vm.runInContext(readFileSync(join(__dirname, '../public/sw.js'), 'utf8'), ctx)
const hit = (path: string, method = 'GET') => ctx.intercept(new URL(`https://hub${path}`), 'https://hub', method)

describe('sw.js intercept', () => {
  it('still intercepts the app shell', () => {
    expect(hit('/')).toBe(true)
    expect(hit('/?token=')).toBe(true) // an empty token is not a pairing link
  })
  it('leaves the face and pairing pages alone', () => {
    expect(hit('/?desk=1')).toBe(false)
    expect(hit('/?token=abc')).toBe(false)
    expect(hit('/?hand=1')).toBe(false)
    expect(hit('/?hand=1&token=abc')).toBe(false)
  })
  it('leaves /api, other methods and other origins alone', () => {
    expect(hit('/api/x')).toBe(false)
    expect(hit('/', 'POST')).toBe(false)
    expect(ctx.intercept(new URL('https://other/'), 'https://hub', 'GET')).toBe(false)
  })
})
