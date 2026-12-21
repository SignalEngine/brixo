import { mkdtempSync, writeFileSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'
import { checkDoc, docText, saveDoc, DOC_REFUSAL, DOC_MAX } from '../src/docs.js'

const fx = (n: string) => readFileSync(join(__dirname, 'fixtures', n))
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

describe('checkDoc: extension and content', () => {
  it.each([['a.pdf', fx('letter.pdf')], ['b.docx', fx('letter.docx')], ['c.txt', Buffer.from('héllo')], ['d.MD', Buffer.from('# hi')], ['e.csv', Buffer.from('a,b')], ['f.json', Buffer.from('{}')]])('%s is accepted', (n, b) => {
    expect(checkDoc(n, b)).toMatchObject({ ok: true })
  })
  it.each([
    ['letter.docx', PNG], ['x.pdf', PNG], ['x.pdf', Buffer.from('not a pdf')], ['x.txt', Buffer.from([0xff, 0xfe, 0xfd])], ['page.html', Buffer.from('<script>')], ['x.exe', Buffer.from('MZ')], ['noext', Buffer.from('hi')], ['x.png', PNG], ['empty.txt', Buffer.alloc(0)],
  ])('%s with those bytes is refused', (n, b) => {
    expect(checkDoc(n, b)).toEqual({ ok: false, error: DOC_REFUSAL })
  })
  it('over 20 MB is too big', () => {
    expect(checkDoc('big.txt', Buffer.alloc(DOC_MAX + 1, 97))).toEqual({ ok: false, tooBig: true, error: 'That file is over 20 MB' })
  })
})

describe('saveDoc', () => {
  it('names the file itself and never from the client name', () => {
    const root = mkdtempSync(join(tmpdir(), 'docs-'))
    const rel = saveDoc(root, 'app', '.pdf', fx('letter.pdf'))
    expect(rel).toMatch(/^data\/docs\/app-\d+-[0-9a-f]{8}\.pdf$/)
    expect(readdirSync(join(root, 'data/docs'))).toHaveLength(1)
  })
})

describe('docText', () => {
  it('reads a PDF, a docx and plain text', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    const w = (n: string, b: Buffer) => { const p = join(dir, n); writeFileSync(p, b); return p }
    expect(await docText(w('a.pdf', fx('letter.pdf')), '.pdf')).toContain('Council tax reminder')
    const d = await docText(w('b.docx', fx('letter.docx')), '.docx')
    expect(d).toContain('Dear customer')
    expect(d).toContain('Pay by Friday')
    expect(d).not.toContain('<')
    expect(await docText(w('c.txt', Buffer.from('plain')), '.txt')).toBe('plain')
  })
  it('clips to 40,000 characters and a scanned pdf with no text gives an empty string', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    const p = join(dir, 'long.txt'); writeFileSync(p, 'x'.repeat(50_000))
    expect((await docText(p, '.txt')).length).toBe(40_000)
    const blank = join(dir, 'blank.pdf'); writeFileSync(blank, fx('letter.pdf').toString('latin1').replace('(Council tax reminder) Tj', '() Tj'), 'latin1')
    expect((await docText(blank, '.pdf')).trim()).toBe('')
  })
  it('a broken file does not throw', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'docs-'))
    const p = join(dir, 'bad.pdf'); writeFileSync(p, '%PDF-nonsense')
    await expect(docText(p, '.pdf')).resolves.toBe('')
  })
})
