import type { DatabaseSync } from 'node:sqlite'
import { spawn, execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { mkdtempSync, mkdirSync, lstatSync, readFileSync, writeFileSync, renameSync, copyFileSync, rmSync, openSync, readSync, closeSync, statSync, existsSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { localDay } from './day.js'

// The one place pictures are drawn. Codex (his ChatGPT plan) first, the OpenAI Images API second, every picture counted against the daily cap (failed attempts give the slot back).
export type Engine = (prompt: string, refs: string[], outPath: string) => Promise<'ok' | 'failed'>

const run = promisify(execFile)
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
const isPng = (path: string): boolean => {
  try {
    const st = lstatSync(path) // a link or a pipe that the drawing AI left there is not a picture
    if (!st.isFile() || st.size > 50 << 20) return false
    const fd = openSync(path, 'r'), b = Buffer.alloc(8)
    try { readSync(fd, b, 0, 8, 0) } finally { closeSync(fd) }
    return b.equals(PNG)
  } catch { return false }
}
const put = (from: string, to: string) => {
  mkdirSync(dirname(to), { recursive: true })
  try { renameSync(from, to) } catch { copyFileSync(from, to) } // rename fails across filesystems (/tmp -> data/)
}

// The Hub's own keys stay out of the drawing AI.
const CODEX_ENV = ['PATH', 'HOME', 'LANG', 'TMPDIR', 'USER', 'CODEX_HOME', 'XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS'] // the last two: a login kept in the desktop's keyring
export function codexEngine(opts: { bin?: string; timeoutMs?: number } = {}): Engine {
  const bin = opts.bin ?? 'codex', timeoutMs = opts.timeoutMs ?? 300_000
  return (prompt, refs, outPath) => new Promise((resolve) => {
    const dir = mkdtempSync(join(tmpdir(), 'codex-art-')) // Codex's own lock takes the first bwrap on PATH: on Ubuntu the copy of setup/engineer.sh is the one that may work
    const done = (r: 'ok' | 'failed') => { rmSync(dir, { recursive: true, force: true }); resolve(r) }
    const args = ['exec', '--skip-git-repo-check', '-s', 'workspace-write', '-C', dir]
    if (refs.length) args.push('-i', ...refs)
    // stdout/stderr are discarded: they can echo the prompt.
    const child = spawn(bin, args, { cwd: dir, env: { ...Object.fromEntries(CODEX_ENV.flatMap((k) => process.env[k] === undefined ? [] : [[k, process.env[k]]])), PATH: `/usr/local/lib/brixo:${process.env.PATH}` }, stdio: ['pipe', 'ignore', 'ignore'] })
    let over = false
    const timer = setTimeout(() => { over = true; child.kill('SIGKILL') }, timeoutMs)
    child.on('error', () => { clearTimeout(timer); done('failed') })
    child.on('close', (code) => {
      clearTimeout(timer)
      const out = join(dir, 'out.png')
      if (over || code !== 0 || !isPng(out)) return done('failed')
      try { put(out, outPath); done('ok') } catch { done('failed') }
    })
    child.stdin.on('error', () => {})
    child.stdin.end(`Use your image generation tool to draw the picture described below as a portrait image, 2:3 (1024x1536), then save it as out.png in the current directory. Do nothing else.\n\n${prompt}`)
  })
}

export function openaiEngine(key: string | undefined, fetchFn: typeof fetch = fetch, timeoutMs = 300_000): Engine {
  return async (prompt, refs, outPath) => {
    if (!key) return 'failed'
    let tmpDir: string | undefined
    try {
      const fields = { model: 'gpt-image-2', prompt, size: '1024x1536', quality: 'medium', moderation: 'low' }
      let res: Response
      if (refs.length) {
        const fd = new FormData()
        for (const [k, v] of Object.entries(fields)) fd.append(k, v)
        for (const r of refs) fd.append('image[]', new Blob([readFileSync(r)], { type: 'image/png' }), 'ref.png')
        res = await fetchFn('https://api.openai.com/v1/images/edits', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: fd, signal: AbortSignal.timeout(timeoutMs) })
      } else {
        res = await fetchFn('https://api.openai.com/v1/images/generations', { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify(fields), signal: AbortSignal.timeout(timeoutMs) })
      }
      if (!res.ok) return 'failed'
      const b64 = ((await res.json()) as { data?: { b64_json?: string }[] }).data?.[0]?.b64_json
      if (!b64) return 'failed'
      tmpDir = mkdtempSync(join(tmpdir(), 'api-art-'))
      const tmp = join(tmpDir, 'out.png')
      writeFileSync(tmp, Buffer.from(b64, 'base64'))
      if (!isPng(tmp)) return 'failed'
      put(tmp, outPath)
      return 'ok'
    } catch { return 'failed' } finally { if (tmpDir) rmSync(tmpDir, { recursive: true, force: true }) }
  }
}

// Content type from the bytes (a .jpg path can hold PNG data after a failed transcode); null when unknown.
export function sniffImage(path: string): 'image/png' | 'image/jpeg' | null {
  try {
    const fd = openSync(path, 'r'), b = Buffer.alloc(8)
    try { readSync(fd, b, 0, 8, 0) } finally { closeSync(fd) }
    if (b.equals(PNG)) return 'image/png'
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  } catch { /* fall through */ }
  return null
}

export function picturesLeft(db: DatabaseSync, at: string): number {
  const cap = Number((db.prepare("SELECT value FROM settings WHERE key = 'art_cap'").get() as { value: string } | undefined)?.value ?? 40)
  const day = localDay(at)
  const used = (db.prepare('SELECT at FROM art_images WHERE ok >= 0').all() as { at: string }[]).filter((r) => localDay(r.at) === day).length
  return cap - used
}

export async function draw(db: DatabaseSync, engines: { codex: Engine; api: Engine }, prompt: string, refs: string[], outPath: string, at: string): Promise<'ok' | 'failed' | 'cap'> {
  if (picturesLeft(db, at) <= 0) return 'cap'
  for (const [name, engine] of [['codex', engines.codex], ['api', engines.api]] as const) {
    if (picturesLeft(db, at) <= 0) return 'cap' // the cap can run out between the codex attempt and the fallback (another job drew meanwhile)
    // The row is written before the await, so a concurrent draw sees this attempt against the cap.
    const id = Number(db.prepare('INSERT INTO art_images (at, engine, ok) VALUES (?, ?, 0)').run(at, name).lastInsertRowid)
    let r: 'ok' | 'failed' = 'failed'
    try { r = await engine(prompt, refs, outPath) } catch { /* a throwing engine counts as failed */ }
    if (r === 'ok') { db.prepare('UPDATE art_images SET ok = 1 WHERE id = ?').run(id); if (outPath.endsWith('.jpg')) await toJpeg(outPath); return 'ok' }
    db.prepare('UPDATE art_images SET ok = -1 WHERE id = ?').run(id) // a failed attempt gives the slot back
  }
  return 'failed'
}

// Panels are shipped as ~1024px JPEG (a 3 MB PNG per panel is too heavy for the phone). A failed transcode keeps the PNG bytes.
async function toJpeg(out: string): Promise<void> {
  const tmp = `${out}.tmp.jpg`
  try {
    await run('ffmpeg', ['-y', '-i', out, '-vf', "scale='min(1024,iw)':-2", '-q:v', '3', tmp])
    renameSync(tmp, out)
  } catch { rmSync(tmp, { force: true }) }
}

// A 320px JPEG beside the picture, for lists; made for exactly one picture: it carries that picture's file time. A failed resize gives the picture itself.
export async function smallCopy(src: string): Promise<string> {
  const out = `${src}.thumb.jpg`, tmp = `${out}.${Date.now()}.tmp.jpg`
  try {
    const at = statSync(src).mtime // read first, so a picture replaced meanwhile gets a new small copy next time
    if (existsSync(out) && Math.abs(statSync(out).mtimeMs - at.getTime()) < 2) return out
    await run('ffmpeg', ['-y', '-i', src, '-vf', "scale='min(320,iw)':-2", '-q:v', '3', tmp])
    utimesSync(tmp, at, at)
    renameSync(tmp, out)
    return out
  } catch { rmSync(tmp, { force: true }); return src }
}
