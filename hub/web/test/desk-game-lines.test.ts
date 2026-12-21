import { describe, expect, it, vi } from 'vitest'
import { GAME_LINES as SERVER } from '../../src/deskGameLines'
import { GAME_LINES, createLinePicker, createLinePlayer, lineUrl, type LineMoment } from '../src/desk/gameLines'

const fakeEl = () => ({ src: '', playbackRate: 1, defaultPlaybackRate: 1, play: vi.fn(async () => {}), pause: vi.fn() })
const asEl = (e: unknown) => e as HTMLAudioElement
const a = { moment: 'win' as const, i: 0, text: 'x' }, b = { moment: 'lose' as const, i: 1, text: 'y' }

describe('game lines on the page', () => {
  it("the page's lines are Hub's lines", () => { expect(GAME_LINES).toEqual(SERVER) })
  it("the picker never says a moment's last line again", () => {
    for (const m of Object.keys(GAME_LINES) as LineMoment[]) {
      let k = 0; const pick = createLinePicker(() => (k++ % 200) / 200)
      const picks = Array.from({ length: 200 }, () => pick(m))
      for (let i = 1; i < picks.length; i++) expect(picks[i].i).not.toBe(picks[i - 1].i)
      for (const p of picks) expect(p.text).toBe(GAME_LINES[m][p.i])
    }
  })
  it('lineUrl', () => { expect(lineUrl({ moment: 'matchwin', i: 2 })).toBe('/api/desk/game-line/matchwin2') })
  it('the player plays one clip at 1.15x and a new line cuts the old one', () => {
    const el = fakeEl(), make = vi.fn(() => asEl(el)), p = createLinePlayer(make)
    p.play(a); p.play(b)
    expect(make).toHaveBeenCalledTimes(1); expect(el.src).toBe(lineUrl(b)); expect(el.playbackRate).toBe(1.15)
    expect(el.play).toHaveBeenCalledTimes(2); expect(el.pause).toHaveBeenCalledTimes(2)
    p.stop(); expect(el.pause).toHaveBeenCalledTimes(3)
  })
  it('a refused play, or no Audio, is silence', async () => {
    const el = fakeEl(); el.play = vi.fn(async () => { throw new Error('refused') })
    createLinePlayer(() => asEl(el)).play(a)
    await Promise.resolve()
    expect(() => createLinePlayer(() => { throw new Error('no audio') }).play(a)).not.toThrow()
  })
})
