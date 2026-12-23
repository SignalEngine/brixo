import { api } from './api'

// Brixo's printed colour. Kept on the device so the first paint (index.html boot script) already has it.
export const ACCENTS = ['teal', 'blue', 'purple', 'pink', 'lime', 'red', 'yellow', 'white'] as const
export type Accent = (typeof ACCENTS)[number]
export const ACCENT_KEY = 'hub.accent'
export const isAccent = (v: unknown): v is Accent => typeof v === 'string' && (ACCENTS as readonly string[]).includes(v)
export const isBodyName = (v: unknown): v is 'black' | 'white' => v === 'black' || v === 'white'


// One writer for the look: every local change bumps `seq`; a server read that began before a bump is stale and ignored.
let seq = 0
export const lookSeq = () => seq

export const BODY_KEY = 'hub.body'
const BODY_GROUND = { black: '#0d0f0f', white: '#e8e7e2' } as const
const BODY_SCHEME = { black: 'dark', white: 'light' } as const
export type Body = keyof typeof BODY_GROUND

export const readAccent = (): Accent => { try { const v = localStorage.getItem(ACCENT_KEY); return isAccent(v) ? v : 'teal' } catch { return 'teal' } }
export const readBody = (): Body => { try { return localStorage.getItem(BODY_KEY) === 'white' ? 'white' : 'black' } catch { return 'black' } }
// What the page shows now (storage may be blocked, so this, not the cache, is what a save sends).
export const shownAccent = (): Accent => { const v = document.documentElement.dataset.accent; return isAccent(v) ? v : readAccent() }
export const shownBody = (): Body => { const v = document.documentElement.dataset.body; return v === 'white' || v === 'black' ? v : readBody() }
export function applyAccent(a: Accent) {
  seq++
  document.documentElement.dataset.accent = a
  try { localStorage.setItem(ACCENT_KEY, a) } catch { /* private mode: the choice lasts until reload */ }
}
// The same four writes as the boot script in index.html: attribute, page colour, colour-scheme, theme-color meta.
export function applyBody(b: Body) {
  seq++
  const h = document.documentElement
  h.dataset.body = b; h.style.background = BODY_GROUND[b]; h.style.colorScheme = BODY_SCHEME[b]
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', BODY_GROUND[b])
  try { localStorage.setItem(BODY_KEY, b) } catch { /* private mode: the choice lasts until reload */ }
}

// The desk is always the robot's black screen. No wrapper holds every desk panel, so the root takes the black body while it shows; nothing is saved.
export function lockDeskBody() {
  const h = document.documentElement
  const dark: Body = 'black'
  h.dataset.body = dark; h.style.background = ''; h.style.colorScheme = BODY_SCHEME[dark] // '' lets the html.desk-boot rule paint the ground
  return () => { const b = readBody(); h.dataset.body = b; h.style.background = BODY_GROUND[b]; h.style.colorScheme = BODY_SCHEME[b] }
}

// Look writes go through one queue: while a PUT is out, later changes wait and only the latest pair is sent. Each send carries both fields.
let drain: Promise<void> | null = null
let again = false
export function putLook(): Promise<void> {
  again = true
  drain ??= (async () => {
    let err: unknown
    try { while (again) { again = false; try { await api.saveSettings({ accent: shownAccent(), body: shownBody() }, { signal: AbortSignal.timeout(10_000) }); err = undefined } catch (x) { err = x } } } finally { drain = null }
    if (err) throw err
  })()
  return drain
}

// Read the server's look and apply it. A valid server value wins and is cached; none stored yet: the local pair goes up once; an unknown value is ignored.
// A change made on this device while the read was out wins: the late reply is dropped. A failed read keeps the local look, silently.
export async function syncLook(
  get: () => Promise<{ accent?: unknown; body?: unknown }>,
  o: { applyBody?: (b: Body) => void; seed?: boolean } = {},
) {
  const start = seq
  let st: { accent?: unknown; body?: unknown }
  try { st = await get() } catch { return }
  if (seq !== start) return
  let seedNeeded = false
  if (isAccent(st.accent)) applyAccent(st.accent); else if (st.accent === undefined) seedNeeded = true
  if (isBodyName(st.body)) (o.applyBody ?? applyBody)(st.body); else if (st.body === undefined) seedNeeded = true
  if (seedNeeded && o.seed !== false) putLook().catch(() => { /* the next load tries again */ })
}

// The dock: the saved accent only. Its body is always black and it never writes the look back.
export const syncDeskLook = () => syncLook(api.settings, { applyBody: () => {}, seed: false })
