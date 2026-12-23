// The speech bubble beside the face (Hub decides what to say; the page only draws it, beeps once, and posts the taps).
export type BubbleView = { id: number; kind: string; text: string; action: boolean; beep?: boolean; expiresAt?: number } // expiresAt: ms; the desk hides it then, poll or not
export const BUBBLE_HINT = 'or say: Brixo, yeah'
export const BUBBLE_YES = 'Yes'
export const BUBBLE_NO_LABEL = 'Not now'
export const BUBBLE_RESULT_MS = 8000 // the answer's line stays this long
export const MEMORY_BADGE = 'Memory updated'
export const MEMORY_BADGE_MS = 8000
export const BUBBLE_FADE_MS = 300
const KEY = 'desk_bubble_beeped'

// The exact init of the "drawn" post (exported so the test sends what the page sends).
export const shownPost: RequestInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }
export const SHOWN_RETRY_MS = 5000

// Tells Hub the bubble is drawn: a refusal is logged and tried once more, if it is still the drawn one.
export function postShown(id: number, stillDrawn: () => boolean, send: typeof fetch = fetch, again = true): Promise<void> {
  const refused = (status: unknown) => {
    console.error('bubble shown refused', status)
    if (again) setTimeout(() => { if (stillDrawn()) void postShown(id, stillDrawn, send, false) }, SHOWN_RETRY_MS)
  }
  return send(`/api/desk/bubble/${id}/shown`, shownPost).then((r) => { if (!r.ok) refused(r.status) }, refused)
}

// True once per new memory id; the last id is kept in storage, so a reload or a later poll does not flash it again.
export function memoryNew(id: number, store: Pick<Storage, 'getItem' | 'setItem'>): boolean {
  try {
    if (store.getItem('desk-memory-id') === String(id)) return false
    store.setItem('desk-memory-id', String(id))
  } catch { /* no storage: it shows once per poll that carries it (90 s window) */ }
  return true
}

// True once per new bubble id. The last id is kept in storage, so a reload does not beep again. beep=false: remembered, not played.
export function beepDue(id: number, store: Pick<Storage, 'getItem' | 'setItem'>, beep: boolean): boolean {
  try {
    if (store.getItem(KEY) === String(id)) return false
    store.setItem(KEY, String(id))
  } catch { /* no storage: the bubble beeps at most once per draw of this id */ }
  return beep
}

type Ctx = new () => { currentTime: number; destination: unknown; state?: string; resume?(): unknown; createOscillator(): { type: string; frequency: { setValueAtTime(v: number, t: number): void }; connect(n: unknown): void; start(t: number): void; stop(t: number): void }; createGain(): { gain: { setValueAtTime(v: number, t: number): void; linearRampToValueAtTime(v: number, t: number): void }; connect(n: unknown): void } }

// Two short notes, 880 then 1320 Hz, 120 ms each, peak 0.25; a 10 ms ramp at each end so it does not click.
export function playBeep(AC: Ctx | undefined): void {
  if (!AC) return
  try {
    const c = new AC()
    if (c.state === 'suspended') void c.resume?.()
    ;[880, 1320].forEach((hz, i) => {
      const t = c.currentTime + i * 0.12, o = c.createOscillator(), g = c.createGain()
      o.type = 'sine'; o.frequency.setValueAtTime(hz, t)
      g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.25, t + 0.01); g.gain.linearRampToValueAtTime(0.25, t + 0.11); g.gain.linearRampToValueAtTime(0, t + 0.12)
      o.connect(g); g.connect(c.destination); o.start(t); o.stop(t + 0.12)
    })
  } catch { /* no audio: the bubble still shows */ }
}

// The status poll's bubble, checked: anything else is no bubble.
export function asBubble(x: unknown): BubbleView | null {
  const b = x as Partial<BubbleView> | null
  if (!b || typeof b.id !== 'number' || typeof b.kind !== 'string' || typeof b.text !== 'string') return null
  const exp = Date.parse(String((b as { expiresAt?: unknown }).expiresAt))
  return { id: b.id, kind: b.kind, text: b.text, action: b.action === true, ...(b.beep === false ? { beep: false } : {}), ...(Number.isFinite(exp) ? { expiresAt: exp } : {}) }
}

// ?bubble=water (or comment) in a plain browser: the page the design gate looks at. No post, no beep.
export function previewBubble(search: string, hasApp: boolean): BubbleView | null {
  if (hasApp) return null
  const k = new URLSearchParams(search).get('bubble')
  return k === 'comment' ? { id: -1, kind: 'comment', text: 'Quiet one today.', action: false } : k ? { id: -1, kind: 'water', text: 'Time for some water?', action: true } : null
}
