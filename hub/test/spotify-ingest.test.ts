import { describe, it, expect, vi } from 'vitest'
import type { Action } from '../src/ai.js'
import { openDb } from '../src/db.js'
import { ingestText, MUSIC_KEYS } from '../src/ingest.js'
import type { Spotify, SpotifyResult } from '../src/spotify.js'
import { createStore } from '../src/store.js'
import { fakeAi } from './fakes.js'

const fakeSpotify = (r: SpotifyResult = { ok: true, reply: 'Playing So What.' }) => ({ loginUrl: () => null, callback: async () => 'ok' as const, status: vi.fn(async () => ({ connected: false as const })), command: vi.fn(async () => r) }) satisfies Spotify
const run = (a: Action, deps: Parameters<typeof ingestText>[5]) => ingestText(createStore(openDb(':memory:')), fakeAi({ actions: [a] }), 'play some jazz', '2026-11-15T10:00:00Z', null, deps)
const jazz: Action = { type: 'music', cmd: 'play', query: 'jazz', volume: null }

describe('music ingest', () => {
  it('only on his own direct messages', async () => {
    const spotify = fakeSpotify()
    expect((await run(jazz, { spotify })).reply).toBe('I only run the music on your own direct messages.')
    expect(spotify.command).not.toHaveBeenCalled()
  })
  it('no Spotify wired: the not-connected line', async () => expect((await run(jazz, { allowStack: true })).reply).toBe("Spotify isn't connected yet — open Hub → Life → Music & lights → Connect."))
  it('runs the command, replies in one line, offers the basic buttons, asks no confirmation', async () => {
    const spotify = fakeSpotify(), confirmStack = vi.fn(async () => true)
    const r = await run(jazz, { allowStack: true, spotify, confirmStack })
    expect(r.reply).toBe('Playing So What.')
    expect(r.keys).toEqual(MUSIC_KEYS)
    expect(spotify.command).toHaveBeenCalledWith({ cmd: 'play', query: 'jazz', volume: undefined })
    expect(confirmStack).not.toHaveBeenCalled()
  })
  it('a failure is its one line, with no buttons', async () => {
    const r = await run({ type: 'music', cmd: 'pause', query: null, volume: null }, { allowStack: true, spotify: fakeSpotify({ ok: false, code: 'no_device', reply: 'Open Spotify on a device first.' }) })
    expect(r.reply).toBe('Open Spotify on a device first.')
    expect(r.keys ?? []).toEqual([])
  })
})
