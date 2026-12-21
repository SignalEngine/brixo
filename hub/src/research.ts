import { readdirSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { REPO_ROOT } from './paths.js'

// The owner's own research: the Hub vault, Larkspur Lifts research notes and Larkspur Lifts exercise data. Read-only.
export const RESEARCH_ROOTS: string[] = process.env.RESEARCH_ROOTS?.split(':').filter(Boolean)
  ?? [join(REPO_ROOT, 'vault')] // a missing folder is skipped at each scan, so one that appears later gets indexed

// Plans/ are Hub's own build briefs: they outranked real research in search.
const SKIP_DIRS = new Set(['inbox-files', 'screenshots', 'Journal', 'Plans'])
const SKIP_FILES = new Set(['Inbox.md'])
const MD_MAX = 2000
const TS_WINDOW = 1500

export type Chunk = { heading: string; text: string }

// Pack paragraphs (blank-line separated) into chunks of at most MD_MAX chars; one longer paragraph is cut at MD_MAX.
function pack(body: string): string[] {
  const out: string[] = []
  let cur = ''
  const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = '' }
  for (const para of body.split(/\n\s*\n/)) {
    for (let p = para.trim(); p; p = p.slice(MD_MAX)) {
      const piece = p.slice(0, MD_MAX)
      if (cur && cur.length + 2 + piece.length > MD_MAX) flush()
      cur += (cur ? '\n\n' : '') + piece
    }
  }
  flush()
  return out
}

export function chunkMarkdown(src: string, file: string): { title: string; chunks: Chunk[] } {
  const title = /^# (.+)$/m.exec(src)?.[1].trim() ?? file
  const chunks: Chunk[] = []
  for (const sec of src.split(/^(?=## )/m)) {
    const h = /^## (.+)$/m.exec(sec.startsWith('## ') ? sec : '')?.[1].trim() ?? ''
    const body = h ? sec.slice(sec.indexOf('\n') + 1) : sec
    for (const text of pack(body)) chunks.push({ heading: h, text })
  }
  return { title, chunks }
}

// 1500-char windows cut on line boundaries (a line longer than the window is cut at it).
export function chunkTs(src: string, file: string): { title: string; chunks: Chunk[] } {
  const chunks: Chunk[] = []
  let cur = ''
  const flush = () => { if (cur.trim()) chunks.push({ heading: file, text: cur }); cur = '' }
  for (const line of src.split('\n')) {
    for (let l = line; ; l = l.slice(TS_WINDOW)) {
      const piece = l.slice(0, TS_WINDOW)
      if (cur && cur.length + 1 + piece.length > TS_WINDOW) flush()
      cur += (cur ? '\n' : '') + piece
      if (l.length <= TS_WINDOW) break
    }
  }
  flush()
  return { title: file, chunks }
}

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, e.name)
    if (e.isDirectory()) { if (!SKIP_DIRS.has(e.name)) walk(full, out) }
    else if (e.isFile() && !SKIP_FILES.has(e.name) && (e.name.endsWith('.md') || (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts')))) out.push(full)
  }
  return out
}

export function indexResearch(db: DatabaseSync, roots: string[] = RESEARCH_ROOTS): { added: number; updated: number; removed: number } {
  const files = new Map<string, number>()
  for (const root of roots) {
    try { for (const f of walk(root)) files.set(f, Math.floor(statSync(f).mtimeMs)) } catch { /* missing root: skipped */ }
  }
  const have = new Map((db.prepare('SELECT path, MAX(mtime) AS mtime FROM research_chunks GROUP BY path').all() as { path: string; mtime: number }[]).map((r) => [r.path, r.mtime]))
  const del = db.prepare('DELETE FROM research_chunks WHERE path = ?')
  const ins = db.prepare('INSERT INTO research_chunks (path, title, heading, text, mtime) VALUES (?, ?, ?, ?, ?)')
  let added = 0, updated = 0, removed = 0
  for (const [path, mtime] of files) {
    if (have.get(path) === mtime) continue
    let src: string
    try { src = readFileSync(path, 'utf8') } catch { continue }
    const file = basename(path)
    const { title, chunks } = path.endsWith('.md') ? chunkMarkdown(src, file) : chunkTs(src, file)
    del.run(path)
    for (const c of chunks) ins.run(path, title, c.heading, c.text, mtime)
    if (have.has(path)) updated++; else added++
  }
  for (const path of have.keys()) if (!files.has(path)) { del.run(path); removed++ }
  return { added, updated, removed }
}

export type ResearchHit = { title: string; heading: string; text: string }

export function searchResearch(db: DatabaseSync, query: string, limit = 6): ResearchHit[] {
  const words = query.replace(/["*:()^-]/g, ' ').split(/\s+/).filter(Boolean)
  if (!words.length) return []
  const match = words.map((w) => `"${w}"`).join(' OR ')
  try {
    return db.prepare(
      'SELECT c.title, c.heading, c.text FROM research_fts JOIN research_chunks c ON c.id = research_fts.rowid WHERE research_fts MATCH ? ORDER BY bm25(research_fts) LIMIT ?',
    ).all(match, limit) as ResearchHit[]
  } catch {
    return []
  }
}
