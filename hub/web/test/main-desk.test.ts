import { afterEach, describe, expect, it, vi } from 'vitest'

// main.tsx runs on import: the page and the service worker are stubbed, then it is imported fresh for each address.
const render = vi.hoisted(() => vi.fn())
vi.mock('preact', async (orig) => ({ ...(await orig<typeof import('preact')>()), render }))
vi.mock('../src/App', () => ({ App: () => null }))
vi.mock('../src/desk/DeskScreen', () => ({ DeskScreen: () => null }))

import { App } from '../src/App'
import { DeskScreen } from '../src/desk/DeskScreen'

async function load(search: string) {
  const register = vi.fn(() => Promise.resolve())
  vi.resetModules()
  render.mockClear()
  vi.stubGlobal('location', { search })
  vi.stubGlobal('document', { getElementById: () => ({}), documentElement: { dataset: {}, style: {} }, querySelector: () => null })
  vi.stubGlobal('navigator', { serviceWorker: { register } })
  await import('../src/main')
  return { register, shown: render.mock.calls[0][0].type }
}
afterEach(() => vi.unstubAllGlobals())

describe('main', () => {
  it('the desk face (?desk=1) registers no service worker, so a cached page can never stand in for Hub', async () => {
    const m = await load('?desk=1')
    expect(m.shown).toBe(DeskScreen)
    expect(m.register).not.toHaveBeenCalled()
  })
  it('the normal app still registers it', async () => {
    const m = await load('')
    expect(m.shown).toBe(App)
    expect(m.register).toHaveBeenCalledWith('/sw.js')
    expect((await load('?desk=0')).register).toHaveBeenCalledTimes(1)
  })
})
