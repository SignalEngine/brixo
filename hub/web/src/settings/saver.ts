// The save queue behind Settings: one request at a time, only keys he changed, one key each (the two work lanes go together). No Preact, no DOM.
// Imported by hub tests too: relative imports carry .js and nothing here may pull in ../api.
import type { Settings } from '../types.js'
import { items, show, type Key } from './table.js'

export type RowState = { state: 'saving'; slow: boolean } | { state: 'saved' } | { state: 'failed'; text: string; retry: boolean }
export interface SaveView { settings: Settings; rows: Partial<Record<Key, RowState>>; offline: boolean }
export interface SaverDeps {
  loaded: Settings
  put: (body: Partial<Settings>, init: RequestInit) => Promise<Settings>
  get: (init: RequestInit) => Promise<Settings>
  onView: (v: SaveView) => void
  onSaved: (s: Settings) => void
  onLateFail: (text: string) => void
}

const LIMIT_MS = 10_000
const SLOW_MS = 1000
const SAVED_MS = 2200
const NO_ANSWER = 'Your computer did not answer.'

export function createSaver(d: SaverDeps) {
  let saved = d.loaded
  let offline = false
  let closed = false
  type Body = Partial<Record<Key, string>>
  let out: { key: Key; value: string; body: Body } | null = null
  let busy = false
  const waiting = new Map<Key, { value: string; timer?: ReturnType<typeof setTimeout> }>() // not sent yet
  const queue: Key[] = [] // waiting keys whose delay is over, oldest first
  const failed = new Map<Key, { wanted: string; was: string; text: string; retry: boolean }>()
  const flash = new Map<Key, ReturnType<typeof setTimeout>>() // "Saved"
  const slow = new Map<Key, { timer: ReturnType<typeof setTimeout>; over: boolean }>()
  let idle: (() => void)[] = []
  const reads: (() => void)[] = [] // reloads asked for; they take their turn between writes, so an old answer can't undo a newer save
  const late: string[] = []
  const strays = new Set<{ body: Body; done: Promise<unknown> }>() // sent by hide() outside the queue: a newer value for a key in one waits for it, or it could land last

  const hidden = new Set<Key>() // ever sent by hide(): its answer isn't kept, so `saved` may be behind the Hub and these are always sent

  const at = (s: Settings, key: Key) => String(s[key] ?? '')
  const row = (key: Key) => items().find((i) => i.key === key)!
  // An 'open' row (his voice) stores an id, which means nothing to a reader.
  const isBack = (key: Key) => (row(key).kind === 'open' ? 'Not saved, so the old one is still in use.' : `Not saved, so it is back at ${show(row(key), at(saved, key))}.`)
  const still = (key: Key) => (row(key).kind === 'open' ? 'The old one is still in use.' : `It is still ${show(row(key), at(saved, key))}.`)

  const view = (): SaveView => {
    const settings = { ...saved } as unknown as Record<string, string>
    if (out) settings[out.key] = out.value
    for (const [k, w] of waiting) settings[k] = w.value
    const rows: Partial<Record<Key, RowState>> = {}
    for (const k of flash.keys()) rows[k] = { state: 'saved' }
    for (const [k, f] of failed) rows[k] = { state: 'failed', text: f.text, retry: f.retry }
    for (const k of [...(out ? [out.key] : []), ...waiting.keys()]) rows[k] = { state: 'saving', slow: slow.get(k)?.over ?? false }
    return { settings: settings as unknown as Settings, rows, offline }
  }
  const emit = () => { if (!closed) d.onView(view()) }

  const stopSlow = (key: Key) => { clearTimeout(slow.get(key)?.timer); slow.delete(key) }
  const clearFlash = (key: Key) => { clearTimeout(flash.get(key)); flash.delete(key) }
  const drop = (key: Key) => {
    clearTimeout(waiting.get(key)?.timer)
    waiting.delete(key)
    const i = queue.indexOf(key)
    if (i >= 0) queue.splice(i, 1)
  }

  const ready = (key: Key) => {
    const w = waiting.get(key)!
    clearTimeout(w.timer); w.timer = undefined
    if (!queue.includes(key)) queue.push(key)
    startSlow(key)
    void pump()
  }
  const startSlow = (key: Key) => {
    if (!slow.has(key)) slow.set(key, { over: false, timer: setTimeout(() => { const s = slow.get(key); if (s) { s.over = true; emit() } }, SLOW_MS) })
  }

  const ok = (key: Key) => {
    if (!waiting.has(key) && !closed) flash.set(key, setTimeout(() => { flash.delete(key); emit() }, SAVED_MS))
    d.onSaved(saved)
  }
  const fail = (key: Key, wanted: string, text: string, retry: boolean, unsure = false) => {
    if (closed) {
      late.push(unsure ? `${row(key).label} may not be saved. ${NO_ANSWER}` : `${row(key).label} was not saved. ${still(key)}`)
      d.onLateFail(late.join(' ')) // the home page has room for one message, so it always names every lost change
    } else failed.set(key, { wanted, was: at(saved, key), text, retry })
  }

  const refusal = (key: Key, detail: string | null | undefined) => {
    if ((key === 'client_min' || key === 'own_min') && detail === 'at least one lane needs minutes') return "Client work and own projects can't both be 0."
    if (key === 'assistant_name') return 'Use 1 to 12 letters, and not your own name.'
    return detail || 'Your computer refused it.'
  }

  // The Hub refuses both work lanes at 0, so a lane goes up with the other one's waiting value: 15 and 0 may become 0 and 15.
  const body = (key: Key, value: string): Body => {
    const other = key === 'client_min' ? 'own_min' : key === 'own_min' ? 'client_min' : null
    const w = other && waiting.get(other)
    return { [key]: value, ...(w ? { [other]: w.value } : {}) }
  }

  async function send({ key, value, body }: { key: Key; value: string; body: Body }) {
    try {
      const reply = await d.put(body as Partial<Settings>, { signal: AbortSignal.timeout(LIMIT_MS), keepalive: true })
      saved = { ...saved, ...reply } // the PUT reply has no features or extras: the merge keeps them
      offline = false
      out = null; stopSlow(key)
      ok(key)
      return
    } catch (e) {
      const { status, detail } = e as { status?: number; detail?: string | null }
      if (status !== undefined && status >= 400 && status < 500) {
        offline = false
        out = null; stopSlow(key)
        if (!waiting.has(key)) fail(key, value, `${isBack(key)} ${refusal(key, detail)}`, false)
        return
      }
    }
    // No answer: the write may still have landed, so ask once.
    try {
      saved = { ...saved, ...(await d.get({ signal: AbortSignal.timeout(LIMIT_MS) })) }
      offline = false
      out = null; stopSlow(key)
      if (at(saved, key) === value) ok(key)
      else if (!waiting.has(key)) fail(key, value, isBack(key), true)
    } catch {
      offline = true
      out = null; stopSlow(key)
      // Everything queued fails the same way; nothing more is sent.
      const lost = new Map<Key, string>([[key, value]])
      for (const [k, w] of waiting) lost.set(k, w.value)
      for (const [k, v] of lost) { drop(k); stopSlow(k); fail(k, v, NO_ANSWER, true, true) }
    }
  }

  async function pump() {
    if (busy) return
    busy = true
    while (reads.length || queue.length) {
      if (reads.length) {
        const asked = reads.splice(0)
        await read()
        emit()
        asked.forEach((f) => f())
        continue
      }
      const stray = [...strays].find((s) => queue[0] in s.body)
      if (stray) { await stray.done; continue } // the key stays in line, so hide() can still send it
      const key = queue.shift()!
      const value = waiting.get(key)!.value
      waiting.delete(key)
      out = { key, value, body: body(key, value) }
      startSlow(key) // a newer value that waited behind this key's last request starts its own clock
      emit()
      await send(out)
      emit()
    }
    busy = false
    if (!waiting.size) { idle.forEach((f) => f()); idle = [] }
  }

  // Read once, then re-send each lost change whose value on the Hub has not moved since.
  async function read() {
    try { saved = { ...saved, ...(await d.get({ signal: AbortSignal.timeout(LIMIT_MS) })) } } catch {
      offline = true
      if (closed) for (const [k, f] of failed) if (f.retry) fail(k, f.wanted, NO_ANSWER, true, true) // he tapped Try again, then closed: no row is left to say it
      return
    }
    offline = false
    for (const [key, f] of failed) {
      if (!f.retry) continue
      failed.delete(key)
      if (at(saved, key) === f.was) { waiting.set(key, { value: f.wanted }); ready(key) }
    }
    d.onSaved(saved)
  }

  const flush = () => { for (const [k, w] of waiting) if (w.timer !== undefined) ready(k) }

  return {
    view,
    change(key: Key, value: string, delayMs = 0) {
      const unsure = failed.get(key)?.retry // no answer last time: the Hub may hold the lost value, so even the old one must be sent
      failed.delete(key); clearFlash(key)
      // Skip only what equals the value last sent (the saved one when nothing is out), so off-then-on sends both.
      const riding = hidden.has(key) || (out !== null && out.key !== key && key in out.body) // an older value may still land, so even the saved one must be sent
      if (!unsure && !riding && value === (out?.key === key ? out.value : at(saved, key))) { drop(key); stopSlow(key); emit(); return }
      clearTimeout(waiting.get(key)?.timer)
      waiting.set(key, { value })
      if (delayMs) {
        const i = queue.indexOf(key)
        if (i >= 0) queue.splice(i, 1)
        waiting.get(key)!.timer = setTimeout(() => ready(key), delayMs)
      } else ready(key)
      emit()
    },
    retry(key: Key) {
      if (!failed.has(key)) return
      // The two work lanes go again together: one alone may be refused (see body).
      const again = [key, ...(key === 'client_min' ? ['own_min'] : key === 'own_min' ? ['client_min'] : []) as Key[]].filter((k) => k === key || failed.get(k)?.retry)
      for (const k of again) { waiting.set(k, { value: failed.get(k)!.wanted }); failed.delete(k) }
      again.forEach(ready)
      emit()
    },
    // The banner's Try again.
    reload: () => new Promise<void>((r) => { reads.push(r); void pump() }),
    flush,
    // The app is being hidden and may never run again, so the queue may not get its next turn: put every waiting change on the wire now.
    // The queue still sends them if the app lives on; the same value twice does no harm.
    hide() {
      flush()
      for (const [k, w] of waiting) {
        const b = body(k, w.value)
        const stray = { body: b, done: Promise.resolve() as Promise<unknown> }
        stray.done = d.put(b as Partial<Settings>, { signal: AbortSignal.timeout(LIMIT_MS), keepalive: true }).catch(() => { /* the queue reports it */ }).then(() => strays.delete(stray))
        strays.add(stray)
        for (const sent of Object.keys(b)) hidden.add(sent as Key)
      }
    },
    // The page is gone: send what waits, and only onSaved and onLateFail are called from now on.
    close(): Promise<void> {
      closed = true
      for (const k of [...flash.keys()]) clearFlash(k)
      for (const k of [...slow.keys()]) stopSlow(k)
      flush()
      return busy || waiting.size ? new Promise((r) => idle.push(r)) : Promise.resolve()
    },
  }
}
