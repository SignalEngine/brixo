import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { parseEnv } from 'node:util'
import { join } from 'node:path'
import { FEATURE_NAME, featureOn, shippedFeatures, type Feature } from './features.js'
import { HUB_DIR } from './paths.js'

// Every key `hub config set` takes. The same list, in the same order, as setup/questions.yaml (a test checks it).
export const ENV_KEYS = ['HUB_FEATURES', 'ANTHROPIC_API_KEY', 'DEEPGRAM_API_KEY', 'ELEVENLABS_API_KEY', 'ELEVENLABS_VOICE_ID', 'AZURE_SPEECH_KEY', 'AZURE_SPEECH_REGION', 'GOVEE_API_KEY', 'HOOVER_PYTHON', 'HEATER_PYTHON', 'HC_MCP_URL', 'GMAIL_ADDRESS', 'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'TYPESAFE_API_KEY', 'HC_MCP_TOKEN', 'HOME_NAME', 'HOME_LAT', 'HOME_LON', 'UBER_LAT', 'UBER_LNG', 'BODY_SEX'] as const

// The extra a key belongs to (the `feature:` line in setup/questions.yaml; a test keeps them equal). A key not listed is core.
export const KEY_FEATURE: Readonly<Record<string, Feature>> = {
  AZURE_SPEECH_KEY: 'language', AZURE_SPEECH_REGION: 'language', GOVEE_API_KEY: 'lights', HOOVER_PYTHON: 'hoover', HEATER_PYTHON: 'heaters', HC_MCP_URL: 'health', HC_MCP_TOKEN: 'health', BODY_SEX: 'health',
  GMAIL_ADDRESS: 'mail', GOOGLE_CLIENT_ID: 'mail', GOOGLE_CLIENT_SECRET: 'mail', TYPESAFE_API_KEY: 'mail',
  UBER_LAT: 'takeaway', UBER_LNG: 'takeaway',
}

/** True for an .env line that sets KEY, however it is spelled: `KEY=v`, `  KEY = v`, `export KEY=v`. */
export const setsKey = (line: string, key: string): boolean => new RegExp(`^\\s*(export\\s+)?${key}\\s*=`).test(line)
export const readEnvLines = (envFile: string): string[] => (existsSync(envFile) ? readFileSync(envFile, 'utf8').split('\n').filter((l) => l.trim()) : [])
/** A key is set when node's parseEnv reads a non-empty value for it. An empty line (`KEY=`, `KEY=""`, `export KEY=`) is not set. */
export const envIsSet = (envFile: string, key: string): boolean => !!parseEnv(existsSync(envFile) ? readFileSync(envFile, 'utf8') : '')[key]
const writeLines = (envFile: string, lines: string[]): void => { writeFileSync(envFile, lines.join('\n') + '\n', { mode: 0o600 }); chmodSync(envFile, 0o600) }

export const TYPESAFE_NOTE = 'This key also sorts what you say and type in Talk, and checks pasted text and links (it opens the link first).'
export const API_KEY_NOTE = 'Brixo now uses this key for every reply. To use your Claude login instead, remove the HUB_AI_DRIVER line from .env.'

/** Write one setting into the Hub's .env. Returns an error line, or null when it is saved. The value is never printed.
 *  Anything the caller must tell the owner goes into `notes`. */
export function setConfig(envFile: string, key: string, value: string, notes: string[] = []): string | null {
  if (!(ENV_KEYS as readonly string[]).includes(key)) return `unknown setting ${key}; see setup/questions.yaml`
  let v = value.trim()
  if (!v || /[\r\n]/.test(v)) return `${key} needs a value on one line`
  if (key === 'HUB_FEATURES') { // the extras that are on: `none`, or a comma list of ids. Nothing else is saved.
    const ids = v.toLowerCase().split(',').map((x) => x.trim()).filter(Boolean)
    if (ids.length === 1 && ids[0] === 'none') v = 'none'
    else {
      const valid = shippedFeatures()
      const bad = ids.find((x) => !(valid as readonly string[]).includes(x))
      if (bad || !ids.length) return `HUB_FEATURES needs "none" or a comma list of: ${valid.join(', ')}${bad ? ` ("${bad}" is not one of them)` : ''}`
      v = [...new Set(ids)].join(',')
    }
  }
  const plain = (key === 'HUB_FEATURES' ? /^[a-z,]+$/ : /^[A-Za-z0-9._:/+=-]+$/).test(v)
  if (!plain && v.includes("'")) return `${key} can't contain a ' character`
  const old = readEnvLines(envFile)
  // The first API key on a Hub with no driver choice makes the API the driver. A Hub on a Claude login that already has a key,
  // or any Hub with a driver line, keeps its choice: changing the key must not move it to paid use.
  const first = key === 'ANTHROPIC_API_KEY' && !envIsSet(envFile, 'HUB_AI_DRIVER') && !envIsSet(envFile, key)
  if (first) notes.push(API_KEY_NOTE)
  if (key === 'TYPESAFE_API_KEY') notes.push(TYPESAFE_NOTE)
  writeLines(envFile, [...old.filter((l) => !setsKey(l, key) && !(first && setsKey(l, 'HUB_AI_DRIVER'))), `${key}=${plain ? v : `'${v}'`}`, ...(first ? ['HUB_AI_DRIVER=api_key'] : [])])
  return null
}

/** Write KEY=value, removing every line that sets KEY (the caller has checked the key is not set). */
export const setEnvLine = (envFile: string, key: string, line: string): void => writeLines(envFile, [...readEnvLines(envFile).filter((l) => !setsKey(l, key)), line])

/** Write HUB_FEATURES (a comma list, empty = everything off) the same safe way: other lines kept, mode 0600. */
export function setFeaturesLine(envFile: string, ids: string[]): void {
  writeLines(envFile, [...readEnvLines(envFile).filter((l) => !setsKey(l, 'HUB_FEATURES')), `HUB_FEATURES=${ids.join(',')}`])
}

type Service = { file: string; identity: string; restart: [string, string[]][] }
// The files the installers write (setup/install.sh, setup/install.ps1): they must keep these names and lines.
function service(platform: NodeJS.Platform, home: string, root: string): Service {
  if (platform === 'darwin') return {
    file: join(home, 'Library', 'LaunchAgents', 'app.brixo.hub.plist'),
    identity: `<key>WorkingDirectory</key><string>${root.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</string>`,
    restart: [['launchctl', ['kickstart', '-k', `gui/${process.getuid?.() ?? 0}/app.brixo.hub`]]],
  }
  if (platform === 'win32') return {
    file: join(home, 'AppData', 'Local', 'Brixo', 'brixo-service.ps1'),
    identity: `Set-Location -LiteralPath '${root.replace(/'/g, "''")}'`,
    restart: [['schtasks', ['/End', '/TN', 'Brixo']], ['schtasks', ['/Run', '/TN', 'Brixo']]],
  }
  return {
    file: join(home, '.config', 'systemd', 'user', 'brixo.service'),
    identity: `WorkingDirectory=${root}`,
    restart: [['systemctl', ['--user', 'restart', 'brixo']]],
  }
}

/** A folder as a shell word, the way bash `printf %q` writes it. */
export const shellPath = (p: string): string => p.replace(/[^\w./+-]/gu, '\\$&')
/** True when this computer has Brixo's service file, so the Hub starts at login. */
export const serviceExists = (platform = process.platform, home = homedir()): boolean => existsSync(service(platform, home, '').file)
/** The start by hand, for a computer with no user services. setup/install.sh prints the same one (a test compares them). */
export const manualStart = (root: string): string => `cd ${shellPath(root.replace(/\/$/, ''))} && PATH="$HOME/.local/bin:$PATH" HUB_SETUP=1 npm start`
/** True when the installed service runs from this same Hub folder. */
const installed = (s: Service): boolean => existsSync(s.file) && readFileSync(s.file, 'utf8').split(/\r?\n/).some((l) => l.trim() === s.identity)
/** The one command that starts (or restarts) the Hub on this computer. */
export function restartCommand(root = HUB_DIR.replace(/[\\/]$/, ''), platform = process.platform, home = homedir()): string {
  const s = service(platform, home, root)
  if (installed(s)) return s.restart.map(([bin, args]) => `${bin} ${args.join(' ')}`).join('; ')
  return platform === 'win32' ? `cd "${root}"; npm start` : manualStart(root)
}

const exec = (bin: string, args: string[]): void => void execFileSync(bin, args, { stdio: 'ignore', timeout: 20_000 })

export const RESTARTED = 'Restarted the Hub, so the new value is in use.'

/** Restart the installed service, only if it runs from this same Hub folder. Returns the line to print. */
export function restartService(root: string, platform = process.platform, home = homedir(), run = exec): string {
  const s = service(platform, home, root)
  const manual = platform === 'win32' ? 'Restart the Hub to use the new value: stop it, then start it again' : `Restart the Hub to use the new value: stop it, then run: ${manualStart(root)}`
  if (!installed(s)) return manual
  try {
    for (const [bin, args] of s.restart) {
      try { run(bin, args) } catch (e) { if (platform !== 'win32' || args[0] !== '/End') throw e } // a task that is not running makes /End fail; /Run must still start it
    }
  } catch {
    return manual
  }
  return RESTARTED
}
