// The `hub` command talks to the Hub over a unix socket in a private folder; the owner code never crosses loopback.
// Whoever can open <data>/cli/hub.sock is this computer's own user (folder mode 700), so the Hub treats that request as the owner's.
import { chmodSync, lstatSync, mkdirSync, unlinkSync } from 'node:fs'
import { request as httpRequest, type Server } from 'node:http'
import { connect } from 'node:net'
import { join } from 'node:path'
import { createAdaptorServer } from '@hono/node-server'

const MAX_PATH = 103 // sun_path is 108 bytes on Linux (104 on macOS), minus the end byte and a margin
export const ownerSocketDir = (dataDir: string): string => join(dataDir, 'cli')
export const ownerSocketPath = (dataDir: string): string => join(ownerSocketDir(dataDir), 'hub.sock')

export type DirCheck = { ok: true } | { ok: false; kind: 'missing' | 'unsafe' | 'long'; reason: string }
export const UNSAFE = (dir: string): string => `The folder ${dir} must be a real folder that belongs to you, with mode 700. Fix: chmod 700 ${dir}`
export const TOO_LONG = (p: string): string => `The Hub's socket path is too long (${Buffer.byteLength(p)} bytes, the limit is ${MAX_PATH}): ${p}`

/** The Hub makes the folder 0700 and corrects a wider mode; the CLI (`fix` false) only refuses one. Never follows a link. */
export function checkOwnerDir(dataDir: string, fix: boolean): DirCheck {
  const dir = ownerSocketDir(dataDir), path = ownerSocketPath(dataDir)
  if (Buffer.byteLength(path) > MAX_PATH) return { ok: false, kind: 'long', reason: TOO_LONG(path) }
  if (fix) try { mkdirSync(dir, { recursive: true, mode: 0o700 }) } catch { /* lstat below says what is there */ }
  let st
  try { st = lstatSync(dir) } catch (e) {
    return { ok: false, kind: (e as NodeJS.ErrnoException).code === 'ENOENT' ? 'missing' : 'unsafe', reason: UNSAFE(dir) }
  }
  if (!st.isDirectory() || st.uid !== process.getuid?.()) return { ok: false, kind: 'unsafe', reason: UNSAFE(dir) }
  if (st.mode & 0o077) {
    if (!fix) return { ok: false, kind: 'unsafe', reason: UNSAFE(dir) }
    try { chmodSync(dir, 0o700) } catch { return { ok: false, kind: 'unsafe', reason: UNSAFE(dir) } }
  }
  return { ok: true }
}

/** What is at the path: a Hub that answers, nothing, or an error code. */
const probe = (path: string): Promise<'live' | string> => new Promise((done) => {
  const s = connect(path)
  s.once('connect', () => { s.destroy(); done('live') })
  s.once('error', (e: NodeJS.ErrnoException) => done(e.code ?? 'ERR'))
})

/** Start the Hub's side. Any failure is one log line and the Hub carries on without the socket. */
export async function startOwnerSocket(o: { dataDir: string; fetch: (req: Request, env: Record<string, unknown>) => Response | Promise<Response>; log?: (line: string) => void; platform?: NodeJS.Platform }): Promise<Server | null> {
  const log = o.log ?? console.log
  if ((o.platform ?? process.platform) === 'win32') return null
  const dir = checkOwnerDir(o.dataDir, true)
  if (!dir.ok) { log(`hub command socket off: ${dir.reason}`); return null }
  const path = ownerSocketPath(o.dataDir)
  const seen = await probe(path)
  if (seen === 'live') { log('hub command socket off: another Hub already uses this data folder; its socket is left alone'); return null }
  if (seen === 'ECONNREFUSED') {
    try {
      if (!lstatSync(path).isSocket()) throw new Error('not a socket')
      unlinkSync(path) // a socket nobody listens on: the last Hub died
    } catch { log(`hub command socket off: the old file ${path} is not a dead socket, so it is left alone`); return null }
  } else if (seen !== 'ENOENT') { log(`hub command socket off: ${seen}`); return null }
  // No `websocket` option: this server has no upgrade handler. Only a request that came in here is the owner's.
  const server = createAdaptorServer({ fetch: (req: Request, env: object) => o.fetch(req, { ...env, ownerSocket: true }) }) as Server
  return new Promise((done) => {
    server.once('error', (e: NodeJS.ErrnoException) => { log(`hub command socket off: ${e.code ?? 'error'}`); done(null) })
    server.listen(path, () => { server.on('error', (e: NodeJS.ErrnoException) => log(`hub command socket error: ${e.code ?? 'error'}`)); done(server) })
  })
}

/** The CLI's request over the socket. Rejects with the plain-English reason. */
export function socketCall(dataDir: string, method: string, urlPath: string, body?: string): Promise<{ status: number; text: string }> {
  if (process.platform === 'win32') return Promise.reject(new Error('This command needs Linux or macOS for now.'))
  const dir = checkOwnerDir(dataDir, false)
  if (!dir.ok) return Promise.reject(new Error(dir.kind === 'missing' ? 'The Hub is not running.' : dir.reason))
  return new Promise((done, fail) => {
    const req = httpRequest({ socketPath: ownerSocketPath(dataDir), method, path: urlPath, headers: { host: 'localhost', 'content-type': 'application/json', ...(body === undefined ? {} : { 'content-length': String(Buffer.byteLength(body)) }) } }, (res) => {
      const chunks: Buffer[] = []
      res.on('data', (c: Buffer) => chunks.push(c)); res.on('end', () => done({ status: res.statusCode ?? 0, text: Buffer.concat(chunks).toString('utf8') })); res.on('error', fail)
    })
    req.on('error', (e: NodeJS.ErrnoException) => {
      const c = e.code
      fail(new Error(c === 'ENOENT' || c === 'ECONNREFUSED' ? 'The Hub is not running.' : c === 'EACCES' || c === 'EPERM' ? UNSAFE(ownerSocketDir(dataDir)) : `The Hub did not answer (${c ?? 'error'}).`))
    })
    req.end(body)
  })
}
