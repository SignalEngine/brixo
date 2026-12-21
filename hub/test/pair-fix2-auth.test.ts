import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'

// G3: lstat says the file is ours; the opened descriptor says another user owns it (the file was swapped between the two).
vi.mock('node:fs', async () => {
  const real = await vi.importActual<typeof import('node:fs')>('node:fs')
  return { ...real, fstatSync: (fd: number) => { const st = real.fstatSync(fd); return Object.assign(Object.create(Object.getPrototypeOf(st)), st, { uid: st.uid + 1 }) } }
})
const { loadToken, readToken } = await import('../src/auth.js')

describe('G3: the opened file is the one checked', () => {
  it('refuses when the descriptor is owned by another user, with the one message', () => {
    const d = mkdtempSync(join(tmpdir(), 'hub-g3-'))
    writeFileSync(join(d, 'token'), 'a'.repeat(64))
    const msg = /pairing token file .*token is not safe \(symlink, not a regular file, or not owned by this user\): remove it and restart the Hub/
    expect(() => loadToken(d)).toThrow(msg)
    expect(() => readToken(d)).toThrow(msg)
  })
})
