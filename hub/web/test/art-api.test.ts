import { afterEach, describe, it, expect, vi } from 'vitest'
import { api } from '../src/api'

const mockFetch = (body: unknown = {}, status = 200) => {
  const f = vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))
  vi.stubGlobal('fetch', f)
  return f
}
afterEach(() => vi.unstubAllGlobals())

describe('art client', () => {
  it('bookArt GETs /api/books/:id/art', async () => {
    const f = mockFetch([{ id: 1 }])
    expect(await api.bookArt(7)).toEqual([{ id: 1 }])
    expect(f).toHaveBeenCalledWith('/api/books/7/art', undefined)
  })
  it('makeComic POSTs the chapter as JSON', async () => {
    const f = mockFetch({ reply: 'Drawing it' })
    expect(await api.makeComic(7, 3)).toEqual({ reply: 'Drawing it' })
    expect(f).toHaveBeenCalledWith('/api/books/7/comic', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ chapter: 3 }) })
  })
  it('redoPanel POSTs /api/art/:artId/panel/:n/redo', async () => {
    const f = mockFetch({ reply: 'Redrawing' })
    expect(await api.redoPanel(5, 2)).toEqual({ reply: 'Redrawing' })
    expect(f).toHaveBeenCalledWith('/api/art/5/panel/2/redo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  })
  it('a server error carries its message', async () => {
    mockFetch({ error: 'No such chapter' }, 400)
    await expect(api.makeComic(7, 99)).rejects.toMatchObject({ status: 400, detail: 'No such chapter' })
  })
})
