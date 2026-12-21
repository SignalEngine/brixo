// The setup page. It shows the pairing link (which holds the token), so it has its own listener on this computer
// only: Tailscale never fronts that port, and the main port has no /setup route.
import { Hono } from 'hono'
import QRCode from 'qrcode'
import type { Row } from './doctor.js'
import { BRIXO_REPO_URL, published } from './project.js'
import { appUrlGap, type Tailscale } from './tailscaleState.js'

export const pairLink = (url: string, token: string): string => `brixo://pair?url=${encodeURIComponent(url)}&token=${token}`

export type SetupDeps = { token: string; rows: () => Promise<Row[]>; tailscale: () => Promise<Tailscale>; env: NodeJS.ProcessEnv }

const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
const MARK = { ok: 'OK', warn: 'Check', fail: 'Failed', pending: 'Pending' } as const
const qr = async (text: string, label: string): Promise<string> =>
  `<div class="qr" role="img" aria-label="${label}">${await QRCode.toString(text, { type: 'svg', width: 260 })}</div>`

async function page(t: Tailscale, token: string, rows: Row[], env: NodeJS.ProcessEnv): Promise<string> {
  const gap = appUrlGap(env, t)
  const apk = published()
    ? `${await qr(`${BRIXO_REPO_URL}/releases`, 'QR code for the app download page')}
<p>Scan this with your phone's camera, or open <a href="${BRIXO_REPO_URL}/releases">${BRIXO_REPO_URL}/releases</a></p>`
    : '<p>APK link appears after publish.</p>'
  const pair = gap ? `<p>No pairing link yet. ${esc(gap)}</p><p>Then reload this page.</p>` : t.state === 'ok'
    ? `<p>On your phone, open Brixo, press "Scan QR" and point it at this code.</p>
${await qr(pairLink(t.url, token), 'QR code to pair your phone')}
<p>No camera? Paste this link into "Or paste the brixo://pair… link".</p>
<p><code id="link">${esc(pairLink(t.url, token))}</code></p>
<p><button type="button" onclick="navigator.clipboard.writeText(document.getElementById('link').textContent).then(()=>{this.textContent='Copied'})">Copy link</button></p>
<p class="small">The code and the link are the key to your Brixo. Share them with no one else.</p>`
    : `<p>No pairing link yet. ${esc(t.problem)}</p><p><code>${esc(t.fix)}</code></p><p>Then reload this page.</p>`
  const phone = rows.find((r) => r.name === 'Phone')?.status === 'ok'
  const list = rows.map((r) => `<tr class="${r.status}"><th scope="row">${esc(r.name)}</th><td>${MARK[r.status]}</td><td>${esc(r.detail)}${r.fix && r.status !== 'ok' ? `<br><code>${esc(r.fix)}</code>` : ''}</td></tr>`).join('\n')
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Set up your Hub</title>
<style>
:root { color-scheme: light dark; }
body { font: 16px/1.5 system-ui, sans-serif; max-width: 44rem; margin: 0 auto; padding: 1.5rem; }
section { border: 1px solid color-mix(in srgb, currentColor 25%, transparent); border-radius: 8px; padding: 0 1rem; margin: 1rem 0; }
code { overflow-wrap: anywhere; }
.qr svg { display: block; max-width: 100%; height: auto; }
button { font: inherit; padding: .5rem 1rem; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: left; vertical-align: top; padding: .35rem .6rem .35rem 0; }
tr.pending { opacity: .65; }
tr.fail td { font-weight: 600; }
.small { font-size: .85rem; }
</style></head><body>
<h1>Set up your Hub</h1>
${phone ? '<p role="status"><strong>Phone connected</strong></p>' : ''}
<h2>On your phone first</h2>
<ol>
<li>Install the Brixo app (box 1).</li>
<li>Install Tailscale on the phone and sign in with the same account as this computer. Tailscale lets your phone reach your computer privately over HTTPS.</li>
<li>Then scan code 2 inside Brixo (box 2).</li>
</ol>
<section><h2>1. Get the app</h2>
${apk}
<ol><li>Download the APK on your phone.</li><li>Allow installing from that source when Android asks.</li><li>Open Brixo.</li></ol></section>
<section><h2>2. Pair (scan inside Brixo)</h2>
${pair}</section>
<h2>Checks</h2>
<table>${list}</table>
<p class="small">Reload the page to check again.</p>
<p>Brixo needs this computer awake and logged in. The service starts at login.</p>
</body></html>`
}

export function createSetupApp(d: SetupDeps) {
  const app = new Hono()
  app.use('*', async (c, next) => {
    // Only this computer's own names: a web page that points its domain at 127.0.0.1 must not read the link.
    if (!/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(c.req.header('host') ?? '')) return c.text('forbidden', 403)
    await next()
    c.header('cache-control', 'no-store')
    c.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; frame-ancestors 'none'")
    c.header('referrer-policy', 'no-referrer')
  })
  app.get('/', (c) => c.redirect('/setup'))
  app.get('/setup', async (c) => c.html(page(await d.tailscale(), d.token, await d.rows(), d.env)))
  return app
}
