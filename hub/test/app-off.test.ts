import { afterEach, describe, expect, it, vi } from 'vitest'
import { appOn, APP_FEATURE, featureOn } from '../src/features.js'
import { matchCard, isWholeClean } from '../src/quickCards.js'
import { normalise } from '../src/instant.js'
import { MENU_APPS, menuAppCard } from '../src/deskCards.js'
import { kinds } from '../src/talk-jev.js'
import { createStore } from '../src/store.js'
import { openDb } from '../src/db.js'
import { readFileSync } from 'node:fs'

afterEach(() => vi.unstubAllEnvs())

describe('an off extra has no phrase, card, menu entry or Jev option', () => {
  it('hoover phrase', () => {
    expect(isWholeClean(normalise('hoover'))).toBe(true)
    vi.stubEnv('HUB_FEATURES', 'spa')
    expect(isWholeClean(normalise('hoover'))).toBe(false)
  })
  it('a menu tile for an off extra gets the not-available card and no fetch', async () => {
    vi.stubEnv('HUB_FEATURES', '')
    const store = createStore(openDb(':memory:'))
    const deps = { events: {} as never, fetch: (() => { throw new Error('fetched') }) as never, now: '2026-12-20T10:00:00Z', pictures: {} as never, cache: {} as never }
    for (const a of ['spa', 'health', 'hoover', 'heaters', 'music', 'mail', 'work', 'reading'] as const) expect((await menuAppCard(store, a, deps)).lines).toEqual(['Not available'])
  })
  it('Jev is not offered an off extra', () => {
    expect(Object.keys(kinds())).toContain('hoover_start')
    vi.stubEnv('HUB_FEATURES', 'mail')
    const k = Object.keys(kinds())
    expect(k.filter((x) => /^(lights|hoover|heater|music|laptop)_/.test(x))).toEqual([])
    expect(k).toContain('none')
    expect(featureOn('mail')).toBe(true)
  })
  it('the phone menu list: every tile that is an extra has a feature in GameMenu.kt', () => {
    const kt = readFileSync(new URL('../../desk-app/app/src/main/java/app/hub/desk/GameMenu.kt', import.meta.url), 'utf8')
    const apps = /val APPS = listOf\(([^)]*)\)/.exec(kt)![1].match(/"(\w+)"/g)!.map((x) => x.slice(1, -1))
    const mapped = /APP_FEATURE = mapOf\(([^)]*)\)/.exec(kt)![1]
    for (const a of apps) if (a in APP_FEATURE) expect(mapped).toContain(`"${a}" to`)
  })
})
