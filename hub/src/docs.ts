import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

export const DOC_MAX = 20 * 1024 * 1024
export const DOC_REFUSAL = 'Only PDF, Word and text files can be read'
export const DOC_TEXT_MAX = 40_000
const TEXT_EXT = new Set(['.txt', '.md', '.csv', '.json'])
export const DOC_EXT = ['.pdf', '.docx', ...TEXT_EXT]

export type DocCheck = { ok: true; ext: string } | { ok: false; error: string; tooBig?: true }

// Extension decides the kind, then the bytes must really be that kind: a .docx name over PNG bytes is refused.
export function checkDoc(name: string, bytes: Buffer): DocCheck {
  const ext = extname(name).toLowerCase()
  if (!DOC_EXT.includes(ext)) return { ok: false, error: DOC_REFUSAL }
  if (bytes.length > DOC_MAX) return { ok: false, tooBig: true, error: 'That file is over 20 MB' }
  if (!bytes.length) return { ok: false, error: DOC_REFUSAL }
  const good = ext === '.pdf' ? bytes.subarray(0, 4).toString('latin1') === '%PDF'
    : ext === '.docx' ? bytes[0] === 0x50 && bytes[1] === 0x4b
    : (() => { try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true } catch { return false } })()
  return good ? { ok: true, ext } : { ok: false, error: DOC_REFUSAL }
}

// Writes under <root>/data/docs with a name made here, never the client's. Returns the path relative to root.
export function saveDoc(root: string, prefix: string, ext: string, bytes: Buffer): string {
  const rel = `data/docs/${prefix}-${Date.now()}-${randomUUID().slice(0, 8)}${ext}`
  mkdirSync(join(root, 'data/docs'), { recursive: true })
  writeFileSync(join(root, rel), bytes)
  return rel
}

const decode = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&')

// The document's text, first 40,000 characters. Empty when there is none or the tool fails (a scan, a broken file).
export async function docText(path: string, ext: string): Promise<string> {
  try {
    let text: string
    if (ext === '.pdf') text = (await run('pdftotext', ['-layout', path, '-'], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 })).stdout
    else if (ext === '.docx') {
      const xml = (await run('unzip', ['-p', path, 'word/document.xml'], { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 })).stdout
      text = decode(xml.replace(/<\/w:p>/g, '\n').replace(/<[^>]*>/g, ''))
    } else text = readFileSync(path, 'utf8')
    return text.slice(0, DOC_TEXT_MAX)
  } catch (e) {
    console.error('doc text failed', e instanceof Error ? e.message.slice(0, 80) : 'error')
    return ''
  }
}
