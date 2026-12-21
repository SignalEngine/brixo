// The Hub's own phone address. `hub serve` saves it at setup; the Hub never looks it up at start.
import { envIsSet, setEnvLine } from './configKeys.js'

export const NO_ADDRESS = 'The Hub could not find its phone address: remote access and links it sends do not work until you run: hub serve'

/** Save APP_URL (with a trailing slash) in .env. A non-empty line is never replaced; an empty one is. Returns true when it wrote one. */
export function saveAppUrl(envFile: string, url: string): boolean {
  if (envIsSet(envFile, 'APP_URL')) return false
  setEnvLine(envFile, 'APP_URL', `APP_URL=${url.replace(/\/?$/, '/')}`)
  return true
}
