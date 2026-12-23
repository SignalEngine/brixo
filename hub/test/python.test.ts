// Fix round 4 C: the runners and the doctor look for Python the same way, and both settings can be set with `hub config set`.
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { setConfig } from '../src/configKeys.js'
import { envGaps } from '../src/envGaps.js'
import { HUB_DIR, REPO_ROOT } from '../src/paths.js'
import { heaterPython, hooverPython, pythonFound, venvHint, venvPython } from '../src/python.js'

afterEach(() => vi.unstubAllGlobals())
const real = process.platform
const platform = (value: NodeJS.Platform) => Object.defineProperty(process, 'platform', { value, configurable: true }) // stubbed before every assertion that depends on it
afterEach(() => platform(real))

describe('python lookup', () => {
  it('both settings are accepted by hub config set', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'py-')), '.env')
    expect(setConfig(f, 'HOOVER_PYTHON', '/opt/py/bin/python')).toBeNull()
    expect(setConfig(f, 'HEATER_PYTHON', '/opt/py/bin/python')).toBeNull()
  })
  it('unset = the venv for this OS; a set value wins; the heater falls back to HOOVER_PYTHON', () => {
    platform('linux')
    expect(venvPython()).toBe(join(REPO_ROOT, '.venv-hoover/bin/python'))
    expect(venvHint()).toContain('.venv-hoover/bin/pip')
    expect(venvHint('/a b/repo')).toContain('Run: cd /a\\ b/repo && python3')
    platform('win32')
    expect(venvPython()).toBe(join(REPO_ROOT, '.venv-hoover/Scripts/python.exe'))
    expect(venvHint()).toContain('.venv-hoover\\Scripts\\pip')
    platform(real)
    expect(hooverPython({ HOOVER_PYTHON: '/a' })).toBe('/a')
    expect(heaterPython({ HOOVER_PYTHON: '/a' })).toBe('/a')
    expect(heaterPython({ HOOVER_PYTHON: '/a', HEATER_PYTHON: '/b' })).toBe('/b')
  })
  it('POSIX: a PATH name must be found AND have an execute bit; a folder is not a Python', () => {
    platform('linux')
    const dir = mkdtempSync(join(tmpdir(), 'py-'))
    const file = join(dir, 'python3')
    writeFileSync(file, '#!/bin/sh\n'); chmodSync(file, 0o644)
    const bitHonoured = real !== 'win32' // a Windows file system has no execute bit to test
    expect(pythonFound('python3', undefined, dir)).toBe(!bitHonoured)
    expect(pythonFound(file)).toBe(!bitHonoured)
    chmodSync(file, 0o755)
    expect(pythonFound('python3', undefined, dir)).toBe(true)
    expect(pythonFound(file)).toBe(true)
    expect(pythonFound(dir)).toBe(false)
  })
  it('Windows: python.exe in a PATH folder is found, and a file is judged by existing, not by an execute bit', () => {
    platform('win32')
    const dir = mkdtempSync(join(tmpdir(), 'py-'))
    expect(pythonFound('python', undefined, dir)).toBe(false)
    const exe = join(dir, 'python.exe')
    writeFileSync(exe, ''); chmodSync(exe, 0o644) // no execute bit: Windows does not use one
    expect(pythonFound('python', undefined, dir)).toBe(true)
    expect(pythonFound(exe)).toBe(true)
    expect(pythonFound(dir)).toBe(false)
  })
  it('the doctor and the runner agree: a set HEATER_PYTHON is named for the heaters', () => {
    const rows = envGaps({ HUB_FEATURES: 'heaters', HEATER_PYTHON: '/missing/python' }, () => false)
    expect(rows).toHaveLength(1)
    expect(rows[0]!.fix).toContain('hub config set HEATER_PYTHON')
    expect(rows[0]!.detail).toContain('/missing/python')
    expect(envGaps({ HUB_FEATURES: 'hoover,heaters', HOOVER_PYTHON: '/m/p' }, () => false)).toHaveLength(1) // the same missing Python is reported once
  })
  it('fix round 5 F: a relative HOOVER_PYTHON, HEATER_PYTHON or PATH folder is read from the Hub folder, whatever folder the doctor starts in', () => {
    const name = `.py-test-${process.pid}`, dir = join(HUB_DIR, name), start = process.cwd()
    mkdirSync(join(dir, 'bin'), { recursive: true })
    const py = join(dir, 'bin', 'python'); writeFileSync(py, '#!/bin/sh\n'); chmodSync(py, 0o755)
    try {
      process.chdir(tmpdir()) // the doctor started somewhere else
      expect(envGaps({ HUB_FEATURES: 'heaters', HEATER_PYTHON: `./${name}/bin/python` })).toEqual([])
      expect(envGaps({ HUB_FEATURES: 'hoover', HOOVER_PYTHON: `./${name}/bin/python` })).toEqual([])
      expect(pythonFound('python', undefined, `${name}/bin`)).toBe(true) // a relative PATH folder
      expect(envGaps({ HUB_FEATURES: 'heaters', HEATER_PYTHON: `./${name}/missing/python` })).toHaveLength(1)
    } finally { process.chdir(start); rmSync(dir, { recursive: true, force: true }) }
  })
})
