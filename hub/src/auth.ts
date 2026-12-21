import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { join } from 'node:path'

export const COOKIE = 'hub_token'

const tokenFault = (file: string, why: string) => new Error(`${why}: remove ${file} and restart the Hub`)
const unsafe = (file: string) => new Error(`pairing token file ${file} is not safe (symlink, not a regular file, or not owned by this user): remove it and restart the Hub`)

/** Opens the token file without following a link, checks the OPENED file is a regular file of this user, fixes the mode. Returns the text. */
function readChecked(file: string): string {
  if (lstatSync(file).isSymbolicLink()) throw unsafe(file)
  let fd: number
  try { fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK) } catch { throw unsafe(file) }
  try {
    const st = fstatSync(fd) // the descriptor, not the path: a swap after the lstat cannot slip through
    if (!st.isFile() || (process.getuid && st.uid !== process.getuid())) throw unsafe(file)
    fchmodSync(fd, 0o600)
    const token = readFileSync(fd, 'utf8').trim()
    if (!/^[0-9a-f]{64}$/.test(token)) throw tokenFault(file, 'the token file is damaged')
    return token
  } finally { closeSync(fd) }
}

/** CLI and doctor read: null when there is no file yet; throws with a fix line when the file cannot be trusted. */
export function readToken(dataDir: string): string | null {
  const file = join(dataDir, 'token')
  if (!lstatSync(file, { throwIfNoEntry: false })) return null
  return readChecked(file)
}

/** Reads the pairing token, making it on first start. Refuses a link, a non-file or a file owned by someone else. */
export function loadToken(dataDir: string): string {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'token')
  if (!lstatSync(file, { throwIfNoEntry: false })) {
    try {
      const fd = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW, 0o600)
      try { writeSync(fd, randomBytes(32).toString('hex')) } finally { closeSync(fd) }
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e
    }
  }
  return readChecked(file)
}

export const digest = (s: string) => createHash('sha256').update(s).digest()
export const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b))

// Takes raw header values so WebSocket upgrades can use it too.
export function authed(authorization: string | undefined, cookie: string | undefined, token: string): boolean {
  const bearer = authorization?.match(/^Bearer (.+)$/)?.[1]
  const fromCookie = cookie?.match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]*)`))?.[1]
  return [bearer, fromCookie].some((t) => t !== undefined && same(t, token))
}

/** The Bearer header alone: no cookie. For the one route a page on another site must never reach. */
export const bearerOnly = (authorization: string | undefined, token: string): boolean => {
  const t = authorization?.match(/^Bearer (.+)$/)?.[1]
  return t !== undefined && same(t, token)
}
