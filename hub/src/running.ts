// What the running Hub started with, so `hub doctor` can say "Restart needed". Salted hashes only, never a value.
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parseEnv } from 'node:util'
import { ENV_KEYS } from './configKeys.js'

// The settings hub config set takes, and two more the Hub also reads only at start.
const KEYS = [...ENV_KEYS, 'APP_URL', 'HUB_AI_DRIVER']
const file = (dataDir: string): string => join(dataDir, 'running.json')
const hash = (salt: string, v: string): string => createHash('sha256').update(salt + v).digest('hex')
const readEnv = (envFile: string): Record<string, string | undefined> => { try { return parseEnv(readFileSync(envFile, 'utf8')) } catch { return {} } }

/** Written by the Hub at start. `outside` = keys whose value came from the service environment, not .env: they are never compared. */
export function writeRunning(dataDir: string, envFile: string, env: NodeJS.ProcessEnv = process.env, now = new Date()): void {
  const saved = readEnv(envFile)
  const salt = randomBytes(16).toString('hex')
  const outside = KEYS.filter((k) => env[k] !== undefined && env[k] !== saved[k])
  const values = Object.fromEntries(KEYS.filter((k) => env[k] && !outside.includes(k)).map((k) => [k, hash(salt, env[k]!)]))
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  writeFileSync(file(dataDir), JSON.stringify({ startedAt: now.toISOString(), salt, env: values, outside }), { mode: 0o600 })
  chmodSync(file(dataDir), 0o600)
}

/** True when .env no longer says what the Hub started with. No file, or an unreadable one, is false. */
export function settingsChanged(dataDir: string, envFile: string): boolean {
  try {
    const r = JSON.parse(readFileSync(file(dataDir), 'utf8')) as { salt: string; env: Record<string, string>; outside: string[] }
    const now = parseEnv(readFileSync(envFile, 'utf8'))
    return KEYS.some((k) => !r.outside.includes(k) && (r.env[k] ?? '') !== (now[k] ? hash(r.salt, now[k]!) : ''))
  } catch { return false }
}
