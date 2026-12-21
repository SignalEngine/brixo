import { chmodSync, chownSync, mkdirSync, mkdtempSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { authed, bearerOnly, loadToken, readToken } from '../src/auth.js'

const dir = () => mkdtempSync(join(tmpdir(), 'hub-auth-'))
const token = 'a'.repeat(64)
describe('token file', () => {
  it('is made once, 64 hex characters, mode 600', () => {
    const d = join(dir(), 'new')
    const t = loadToken(d)
    expect(t).toMatch(/^[0-9a-f]{64}$/)
    expect(statSync(join(d, 'token')).mode & 0o777).toBe(0o600)
    expect(loadToken(d)).toBe(t)
  })
  it('tightens a loose mode and refuses an empty or damaged file', () => {
    const d = dir()
    writeFileSync(join(d, 'token'), token)
    chmodSync(join(d, 'token'), 0o644)
    expect(loadToken(d)).toBe(token)
    expect(statSync(join(d, 'token')).mode & 0o777).toBe(0o600)
    writeFileSync(join(d, 'token'), '')
    expect(() => loadToken(d)).toThrow()
  })
})

describe('F4: the token file is trusted only when it is ours', () => {
  const unsafe = /pairing token file .*token is not safe \(symlink, not a regular file, or not owned by this user\): remove it and restart the Hub/
  it('refuses a symlink and a directory; loadToken and readToken agree', () => {
    const link = dir(); writeFileSync(join(link, 'real'), token); symlinkSync(join(link, 'real'), join(link, 'token'))
    const folder = dir(); mkdirSync(join(folder, 'token'))
    for (const d of [link, folder]) {
      expect(() => loadToken(d)).toThrow(unsafe)
      expect(() => readToken(d)).toThrow(unsafe)
    }
  })
  // chown needs root: the case runs only where it can be set up.
  it.skipIf(process.getuid?.() !== 0)('refuses a file of another owner', () => {
    const other = dir(); writeFileSync(join(other, 'token'), token); chownSync(join(other, 'token'), process.getuid!() + 1, process.getgid!())
    expect(() => loadToken(other)).toThrow(unsafe)
    expect(() => readToken(other)).toThrow(unsafe)
  })
  it('readToken: null when there is no file; the token and a tightened mode when there is', () => {
    const d = dir()
    expect(readToken(d)).toBeNull()
    writeFileSync(join(d, 'token'), token); chmodSync(join(d, 'token'), 0o666)
    expect(readToken(d)).toBe(token)
    expect(statSync(join(d, 'token')).mode & 0o777).toBe(0o600)
  })
})

describe('bearerOnly', () => {
  it('the header counts; nothing else does', () => {
    expect(bearerOnly(`Bearer ${token}`, token)).toBe(true)
    expect(bearerOnly(undefined, token)).toBe(false)
    expect(bearerOnly('Bearer nope', token)).toBe(false)
  })
})

describe('authed', () => {
  it('works on raw headers, for WebSocket upgrades', () => {
    expect(authed(undefined, undefined, token)).toBe(false)
    expect(authed(`Bearer ${token}`, undefined, token)).toBe(true)
    expect(authed(undefined, `hub_token=${token}`, token)).toBe(true)
    expect(authed('Bearer ', undefined, token)).toBe(false)
    expect(authed(`Bearer ${'b'.repeat(64)}`, 'hub_token=nope', token)).toBe(false)
    expect(authed(undefined, `x=1; hub_token=${token}`, token)).toBe(true)
  })
})
