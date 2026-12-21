import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { chunkMarkdown, chunkTs, indexResearch, searchResearch } from '../src/research.js'

let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'research-')) })
afterEach(() => rmSync(dir, { recursive: true, force: true }))
const w = (rel: string, body: string, mtimeSec?: number) => {
  const p = join(dir, rel)
  mkdirSync(join(p, '..'), { recursive: true })
  writeFileSync(p, body)
  if (mtimeSec) utimesSync(p, mtimeSec, mtimeSec)
  return p
}
const count = (db: ReturnType<typeof openDb>) => (db.prepare('SELECT COUNT(*) AS n FROM research_chunks').get() as { n: number }).n

describe('chunking', () => {
  it('title = first # heading, else file name; splits at ## headings', () => {
    const r = chunkMarkdown('# Sleep\nintro\n\n## Naps\nshort naps help\n\n## Caffeine\ncut it at noon', 'sleep.md')
    expect(r.title).toBe('Sleep')
    expect(r.chunks.map((c) => c.heading)).toEqual(['', 'Naps', 'Caffeine'])
    expect(r.chunks[1].text).toBe('short naps help')
    expect(chunkMarkdown('no heading here', 'plain.md').title).toBe('plain.md')
  })
  it('no markdown chunk exceeds 2000 chars, even one huge paragraph', () => {
    const para = 'word '.repeat(300).trim()
    const r = chunkMarkdown(`# T\n## A\n${[para, para, para].join('\n\n')}\n\n${'x'.repeat(5000)}`, 'a.md')
    expect(r.chunks.length).toBeGreaterThan(3)
    for (const c of r.chunks) expect(c.text.length).toBeLessThanOrEqual(2000)
    expect(r.chunks.map((c) => c.text).join('').replace(/\s/g, '').length).toBe((para.replace(/\s/g, '').length * 3) + 5000 + '#T'.length)
  })
  it('ts files: 1500-char windows on line boundaries, heading = file name', () => {
    const line = 'a'.repeat(99)
    const r = chunkTs(Array(50).fill(line).join('\n'), 'plan.ts')
    expect(r.title).toBe('plan.ts')
    expect(r.chunks.length).toBeGreaterThan(2)
    for (const c of r.chunks) { expect(c.text.length).toBeLessThanOrEqual(1500); expect(c.heading).toBe('plan.ts'); expect(c.text.split('\n').every((l) => l === line)).toBe(true) }
  })
})

describe('indexResearch', () => {
  it('indexes md and non-test ts, honours skip folders, Inbox.md and *.test.ts', () => {
    w('a.md', '# A\nalpha')
    w('Plans/b.md', '# B\nbeta')
    w('Inbox.md', 'inbox secret')
    w('inbox-files/x.md', 'skipme')
    w('screenshots/y.md', 'skipme')
    w('Journal/z.md', 'skipme')
    w('data/lib.ts', 'export const x = 1')
    w('data/lib.test.ts', 'export const t = 1')
    w('data/legacy-export.json', '{"a":1}')
    const db = openDb(':memory:')
    expect(indexResearch(db, [dir])).toEqual({ added: 2, updated: 0, removed: 0 })
    const paths = (db.prepare('SELECT DISTINCT path FROM research_chunks').all() as { path: string }[]).map((r) => r.path.slice(dir.length + 1)).sort()
    expect(paths).toEqual(['a.md', 'data/lib.ts']) // Plans/ (build briefs) skipped
  })
  it('re-index touches only changed files and removes vanished ones; FTS follows', () => {
    const a = w('a.md', '# A\nalpha', 1_000_000)
    w('b.md', '# B\nbeta', 1_000_000)
    const db = openDb(':memory:')
    indexResearch(db, [dir])
    expect(indexResearch(db, [dir])).toEqual({ added: 0, updated: 0, removed: 0 })
    writeFileSync(a, '# A\ngamma'); utimesSync(a, 2_000_000, 2_000_000)
    expect(indexResearch(db, [dir])).toEqual({ added: 0, updated: 1, removed: 0 })
    expect(searchResearch(db, 'alpha')).toEqual([])
    expect(searchResearch(db, 'gamma')).toHaveLength(1)
    rmSync(join(dir, 'b.md'))
    expect(indexResearch(db, [dir])).toEqual({ added: 0, updated: 0, removed: 1 })
    expect(searchResearch(db, 'beta')).toEqual([])
    expect(count(db)).toBe(1)
  })
  it('a missing root is skipped, not an error', () => {
    w('a.md', '# A\nalpha')
    expect(indexResearch(openDb(':memory:'), [join(dir, 'nope'), dir]).added).toBe(1)
  })
})

describe('searchResearch', () => {
  it('finds a chunk by a word in its text; operators in the query are plain words', () => {
    w('a.md', '# Sleep\n## Naps\nmagnesium before bed')
    const db = openDb(':memory:')
    indexResearch(db, [dir])
    expect(searchResearch(db, 'magnesium')).toEqual([{ title: 'Sleep', heading: 'Naps', text: 'magnesium before bed' }])
    expect(searchResearch(db, 'what about magnesium AND NOT "x"')).toHaveLength(1)
    expect(searchResearch(db, '   ')).toEqual([])
    expect(searchResearch(db, 'zzzz')).toEqual([])
  })
})
