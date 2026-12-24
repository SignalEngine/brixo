import { orderPlace, placeProblems } from './home.js'
import { jevKey } from './mail/index.js'
import { featureOn } from './features.js'
import { haveCommand } from './partRunner.js'
import { heaterPython, hooverPython, pythonFound, runnable, venvHint, venvPython } from './python.js'
import { TYPESAFE_NOTE } from './configKeys.js'

// Keys that only work as a pair. A half-set pair used to fall back to a built-in private value; now it is named.
export function envGaps(env: NodeJS.ProcessEnv, ok: (p: string) => boolean = runnable, keyFile?: string): { name: string; detail: string; fix: string }[] {
  const out: { name: string; detail: string; fix: string }[] = []
  if (env.HC_MCP_TOKEN && !env.HC_MCP_URL) out.push({ name: 'Health link address', detail: 'HC_MCP_TOKEN is set but HC_MCP_URL is not, so steps and sleep are not pulled', fix: 'Run: hub config set HC_MCP_URL <the phone health link address>' })
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && !env.GMAIL_ADDRESS) out.push({ name: 'Mail address', detail: 'Google sign-in keys are set but GMAIL_ADDRESS is not, so mail stays off', fix: 'Run: hub config set GMAIL_ADDRESS <your Gmail address>' })
  if (env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET && env.GMAIL_ADDRESS && !jevKey(env, keyFile)) out.push({ name: 'Mail sorting key', detail: 'the Google sign-in keys and GMAIL_ADDRESS are set but TYPESAFE_API_KEY is not, so mail stays off', fix: `Run: hub config set TYPESAFE_API_KEY <your TypeSafe key>. ${TYPESAFE_NOTE}` })
  if (env.HC_MCP_URL && !env.HC_MCP_TOKEN) out.push({ name: 'Health link token', detail: 'HC_MCP_URL is set but HC_MCP_TOKEN is not, so steps and sleep are not pulled', fix: 'Run: hub config set HC_MCP_TOKEN <the phone health link token>' })
  if (!env.GOOGLE_CLIENT_ID !== !env.GOOGLE_CLIENT_SECRET) {
    const missing = env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'
    out.push({ name: 'Google sign-in', detail: `${env.GOOGLE_CLIENT_ID ? 'GOOGLE_CLIENT_ID' : 'GOOGLE_CLIENT_SECRET'} is set but ${missing} is not, so mail stays off`, fix: `Run: hub config set ${missing} <the value from your Google OAuth client>` })
  }
  for (const [feature, setting, py, what] of [['hoover', 'HOOVER_PYTHON', hooverPython(env), 'the hoover'], ['heaters', 'HEATER_PYTHON', heaterPython(env), 'the heaters']] as const) {
    if (!featureOn(feature, env) || pythonFound(py, ok, env.PATH) || out.some((g) => g.detail.startsWith(py + ' is missing'))) continue
    const fix = py !== venvPython()
      ? `${setting} points at ${py}, which is missing or cannot run. Run: hub config set ${setting} <the path of a Python with the hoover requirements>, or remove that line from .env to use the folder's own venv`
      : venvHint()
    out.push({ name: 'Hoover and heater tools', detail: `${py} is missing or cannot run, so ${what} cannot run`, fix })
  }
  if (featureOn('engineer', env) && !haveCommand('print-engineer', env, ok)) out.push({ name: 'Print Engineer', detail: 'the print-engineer command is not on this computer, so designing things to print cannot run', fix: 'Run: hub install engineer' })
  const ordering = orderPlace(env) !== null
  for (const { pair, problem } of placeProblems(env)) {
    if (pair === 'HOME') out.push({ name: 'Home place', detail: `${problem}, so weather${ordering ? ' and the water heat extra have' : ', the water heat extra and ordering have'} no place`, fix: 'Run: hub config set HOME_LAT <latitude>; hub config set HOME_LON <longitude>' })
    else out.push({ name: 'Order place', detail: `${problem}. A half-set order pair overrides your home place, so ordering has no place`, fix: 'Run: hub config set UBER_LAT <latitude>; hub config set UBER_LNG <longitude>, or remove both lines from .env to order from your home place' })
  }
  return out
}
