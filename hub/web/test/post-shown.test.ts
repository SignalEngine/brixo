import { afterEach, describe, expect, it, vi } from 'vitest'
import { SHOWN_RETRY_MS, postShown, shownPost } from '../src/desk/bubble'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('postShown', () => {
  const run = async (answers: (() => Promise<Response>)[], stillDrawn = true) => {
    vi.useFakeTimers()
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const send = vi.fn(async () => answers.shift()!())
    await postShown(7, () => stillDrawn, send as unknown as typeof fetch)
    await vi.advanceTimersByTimeAsync(SHOWN_RETRY_MS * 3)
    return { send, log }
  }
  const ok = async () => ({ ok: true, status: 204 }) as Response
  const no = async () => ({ ok: false, status: 403 }) as Response
  const down = async (): Promise<Response> => { throw new Error('offline') }

  it('posts once when taken', async () => {
    const r = await run([ok])
    expect(r.send).toHaveBeenCalledTimes(1)
    expect(r.send).toHaveBeenCalledWith('/api/desk/bubble/7/shown', shownPost)
    expect(r.log).not.toHaveBeenCalled()
  })
  it('a refusal is logged and tried once more, no further', async () => {
    const r = await run([no, no, ok])
    expect(r.send).toHaveBeenCalledTimes(2)
    expect(r.log).toHaveBeenCalledWith('bubble shown refused', 403)
  })
  it('a throw is retried too', async () => expect((await run([down, ok])).send).toHaveBeenCalledTimes(2))
  it('no retry once another bubble, or none, is drawn', async () => expect((await run([no], false)).send).toHaveBeenCalledTimes(1))
})
