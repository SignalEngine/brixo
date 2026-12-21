import { afterEach, describe, it, expect, vi } from 'vitest'
import { api } from '../src/api'

const mockFetch = (body: unknown = {}, status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', f)
  return f
}
afterEach(() => vi.unstubAllGlobals())

describe('items client (every write sends a JSON content-type or the server answers 403)', () => {
  it('items(q) GETs /api/items?q= with the query encoded', async () => {
    const f = mockFetch([{ id: 1 }])
    expect(await api.items('gym & lifters')).toEqual([{ id: 1 }])
    expect(f).toHaveBeenCalledWith('/api/items?q=gym%20%26%20lifters', undefined)
  })

  it('removeItem DELETEs /api/items/:id with application/json', async () => {
    const f = mockFetch({ ok: true })
    await api.removeItem(7)
    expect(f).toHaveBeenCalledWith('/api/items/7', { method: 'DELETE', headers: { 'content-type': 'application/json' } })
  })

  it('editItem PATCHes the text; addItem POSTs the body', async () => {
    const f = mockFetch({ id: 3 })
    await api.editItem(3, 'new')
    expect(f).toHaveBeenLastCalledWith('/api/items/3', { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'new' }) })
    await api.addItem({ kind: 'link', side: 'life', url: 'https://a.test' })
    expect(f).toHaveBeenLastCalledWith('/api/items', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'link', side: 'life', url: 'https://a.test' }) })
  })

  it('a server error carries its message', async () => {
    mockFetch({ error: 'url must be http or https' }, 400)
    await expect(api.addItem({ kind: 'link', side: 'life', url: 'x' })).rejects.toMatchObject({ status: 400, detail: 'url must be http or https' })
  })

  it('runProposal POSTs /api/proposals/:id/run with application/json', async () => {
    const f = mockFetch({ reply: 'Task: x (life)', entryKeys: ['task_1'] })
    expect(await api.runProposal(4)).toEqual({ reply: 'Task: x (life)', entryKeys: ['task_1'] })
    expect(f).toHaveBeenCalledWith('/api/proposals/4/run', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  })
})

describe('speak client', () => {
  it('POSTs heard + reply as JSON; 200 gives the audio blob, 204 gives null, an error throws ApiError', async () => {
    const f = vi.fn(async () => new Response(new Uint8Array([1, 2]), { status: 200, headers: { 'content-type': 'audio/ogg' } }))
    vi.stubGlobal('fetch', f)
    const blob = await api.speak('hi', 'yo')
    expect(f).toHaveBeenCalledWith('/api/speak', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ heard: 'hi', reply: 'yo' }) })
    expect(blob!.size).toBe(2)
    await api.speak('catch me up', 'brief', true) // Catch me up: read word for word
    expect(f).toHaveBeenLastCalledWith('/api/speak', expect.objectContaining({ body: JSON.stringify({ heard: 'catch me up', reply: 'brief', exact: true }) }))
    vi.stubGlobal('fetch', vi.fn(async () => new Response(null, { status: 204 })))
    expect(await api.speak('', 'yo')).toBeNull()
    mockFetch({ error: 'reply required' }, 400)
    await expect(api.speak('', '')).rejects.toMatchObject({ status: 400, detail: 'reply required' })
  })
})
