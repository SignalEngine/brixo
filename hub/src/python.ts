import { accessSync, constants, statSync } from 'node:fs'
import { delimiter, join, resolve } from 'node:path'
import { HUB_DIR, REPO_ROOT } from './paths.js'
import { shellPath } from './configKeys.js'

const win = (): boolean => process.platform === 'win32'

/** The Python the hoover and the heaters use when HOOVER_PYTHON / HEATER_PYTHON are not set: the venv in the Hub folder. */
export const venvPython = (): string => join(REPO_ROOT, win() ? '.venv-hoover/Scripts/python.exe' : '.venv-hoover/bin/python')

/** One lookup for both runners and the doctor. A set value wins; the heater falls back to HOOVER_PYTHON (the one setting it had before). */
export const hooverPython = (env: NodeJS.ProcessEnv = process.env): string => env.HOOVER_PYTHON || venvPython()
export const heaterPython = (env: NodeJS.ProcessEnv = process.env): string => env.HEATER_PYTHON || env.HOOVER_PYTHON || venvPython()

/** A file that can be run: it exists and is a file, and on POSIX has an execute bit for this user. */
export function runnable(p: string): boolean {
  try {
    if (!statSync(p).isFile()) return false
    accessSync(p, win() ? constants.F_OK : constants.X_OK)
    return true
  } catch { return false }
}

/** True when the interpreter can run: a path that is runnable, or a bare name (python3) with a runnable file in a PATH folder.
 *  A relative path or PATH folder is read from the Hub folder, where the runners start (their working folder), whatever folder the doctor was started in. */
export function pythonFound(py: string, ok: (p: string) => boolean = runnable, pathVar: string | undefined = process.env.PATH): boolean {
  if (/[\\/]/.test(py)) return ok(resolve(HUB_DIR, py))
  return (pathVar ?? '').split(delimiter).filter(Boolean).map((d) => resolve(HUB_DIR, d)).some((d) => ok(join(d, py)) || (win() && ok(join(d, py + '.exe'))))
}

/** The command that makes the venv the runners look for, for this OS. */
export const venvHint = (root = REPO_ROOT): string => win()
  ? `Run in ${REPO_ROOT}: py -m venv .venv-hoover then .venv-hoover\\Scripts\\pip install -r hoover\\requirements.txt`
  : `Run: cd ${shellPath(root)} && python3 -m venv .venv-hoover && .venv-hoover/bin/pip install -r hoover/requirements.txt`
