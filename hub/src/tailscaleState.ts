// The one table of Tailscale states and their fix lines: /setup, hub pair and hub doctor all use it.
import { execFile } from 'node:child_process'

export type Run = (bin: string, args: string[]) => Promise<{ ok: boolean; missing?: boolean; stdout: string }>
export type Tailscale =
  | { state: 'ok'; url: string }
  | { state: 'missing' | 'loggedOut' | 'httpsOff' | 'serveOff' | 'error'; problem: string; fix: string; serve?: { bin: string; args: string[] } }

const MAC_APP = '/Applications/Tailscale.app/Contents/MacOS/Tailscale'
const PORTS = [443, 8443, 10000] // the HTTPS ports tailscale serve allows

export const run: Run = (bin, args) => new Promise((done) => {
  execFile(bin, args, { timeout: 15_000 }, (e, stdout) => done({ ok: !e, missing: (e as NodeJS.ErrnoException | null)?.code === 'ENOENT', stdout: String(stdout) }))
})

const parse = (s: string): any => { try { return JSON.parse(s) } catch { return null } }

export async function tailscale(port: number, exec: Run = run, platform: NodeJS.Platform = process.platform): Promise<Tailscale> {
  let bin = 'tailscale'
  let status = await exec(bin, ['status', '--json'])
  if (status.missing && platform === 'darwin') { bin = MAC_APP; status = await exec(bin, ['status', '--json']) }
  if (status.missing) return { state: 'missing', problem: 'Tailscale is not installed.', fix: 'Install it from https://tailscale.com/download and sign in.' }
  const cmd = (rest: string) => `${platform === 'linux' ? 'sudo ' : ''}${bin} ${rest}`
  const s = parse(status.stdout)
  if (s?.BackendState !== 'Running' || !s.Self?.DNSName) return { state: 'loggedOut', problem: 'Tailscale is not signed in or not running.', fix: cmd('up') }
  if (!s.CertDomains?.length) return { state: 'httpsOff', problem: 'HTTPS certificates are off for your tailnet.', fix: 'Open https://login.tailscale.com/admin/dns and choose "Enable HTTPS".' }
  const host = String(s.Self.DNSName).replace(/\.$/, '')
  const served = await exec(bin, ['serve', 'status', '--json'])
  const serve = served.ok ? parse(served.stdout) : null
  if (!serve || typeof serve !== 'object') return { state: 'error', problem: 'could not read Tailscale Serve', fix: cmd('serve status') } // never read as "nothing served"
  const configs = [serve, ...Object.values(serve.Foreground ?? {})] as any[]
  const ours = new RegExp(`^(http://)?(127\\.0\\.0\\.1|localhost):${port}/?$`)
  // Scan every listener that forwards to the Hub: any HTTPS one is enough (443 first, else the lowest port).
  const mine: { https: number; secure: boolean }[] = []
  for (const c of configs) {
    for (const [at, site] of Object.entries<any>(c.Web ?? {})) {
      if (!ours.test(site?.Handlers?.['/']?.Proxy ?? '')) continue
      const https = Number(at.split(':').pop())
      mine.push({ https, secure: c.TCP?.[https]?.HTTPS === true })
    }
  }
  const secure = mine.filter((m) => m.secure).map((m) => m.https).sort((a, b) => (a === 443 ? -1 : b === 443 ? 1 : a - b))
  if (secure.length) return { state: 'ok', url: `https://${host}${secure[0] === 443 ? '' : `:${secure[0]}`}` }
  if (mine.length) {
    // listeners with no HTTPS: the phone's https:// address would not answer
    const https = mine[0].https
    const args = ['serve', '--bg', `--https=${https}`, `http://127.0.0.1:${port}`]
    return { state: 'serveOff', problem: `Tailscale forwards port ${https} to the Hub, but not over HTTPS.`, fix: cmd(args.join(' ')), serve: { bin, args } }
  }
  const used = new Set(configs.flatMap((c) => Object.keys(c.TCP ?? {}).map(Number)))
  const free = PORTS.find((p) => !used.has(p))
  if (!free) return { state: 'serveOff', problem: `Tailscale already serves something else on ports ${PORTS.join(', ')}.`, fix: `Free one of them (${cmd('serve status')} shows what uses it), then run the installer again.` }
  const args = ['serve', '--bg', `--https=${free}`, `http://127.0.0.1:${port}`]
  return { state: 'serveOff', problem: 'Tailscale is not serving the Hub yet.', fix: cmd(args.join(' ')), serve: { bin, args } }
}

// Tailscale serves the Hub but .env has no APP_URL: links the Hub sends (reminders, mail, Spotify sign-in) would point at 127.0.0.1.
export const NO_APP_URL = 'The Hub does not know its phone address (APP_URL is not set), so links it sends point at this computer. Run: hub serve'
export const appUrlGap = (env: NodeJS.ProcessEnv, t: Tailscale): string | null => (!env.APP_URL && t.state === 'ok' ? NO_APP_URL : null)

/** The installer's step: set serve up when that is all that is missing. It never takes a port that is in use. */
export async function applyServeUrl(port: number, exec: Run = run, platform: NodeJS.Platform = process.platform): Promise<{ text: string; url?: string }> {
  let t = await tailscale(port, exec, platform)
  if (t.state === 'serveOff' && t.serve && (await exec(t.serve.bin, t.serve.args)).ok) t = await tailscale(port, exec, platform)
  if (t.state === 'ok') return { text: `Tailscale: your phone reaches the Hub at ${t.url}`, url: t.url }
  return { text: `Tailscale: ${t.problem}\nFix: ${t.fix}\nThen run: hub serve` }
}
export const applyServe = async (port: number, exec: Run = run, platform: NodeJS.Platform = process.platform): Promise<string> => (await applyServeUrl(port, exec, platform)).text
