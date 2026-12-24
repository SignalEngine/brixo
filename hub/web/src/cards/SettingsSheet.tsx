// Settings: a first page of groups with search, one page per group, and a few pages behind rows. Changes save by themselves (settings/saver.ts).
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { botName } from '../botName'
import { applyAccent, applyBody, putLook, readAccent, readBody, shownAccent, shownBody, syncLook, type Accent, type Body } from '../look'
import { Chevron, Drafts, SettingRow } from '../settings/SettingRow'
import { MemoryPage, MoodPage, SendersPage, VoicePage, type Voices } from '../settings/pages'
import { createSaver, type RowState, type SaveView } from '../settings/saver'
import { find, groups, items, summary, visible, type Item, type View } from '../settings/table'
import type { Settings } from '../types'
import { BrixoFace } from '../ui/BrixoFace'
import { Sheet } from '../ui/Sheet'

type Look = 'accent' | 'body'
// Body and colour apply at once and keep their own writer; a failed save keeps them on this device and says so.
export const pickLook = (key: Look, v: string): Promise<void> => {
  if (key === 'accent') applyAccent(v as Accent); else applyBody(v as Body)
  return putLook()
}

// The last page's saves may still be going out; a reopened page waits for them before it reads.
let closing: Promise<void> = Promise.resolve()
// What the last page's saves could not save, said here when Settings is open again: it covers the home page's message.
let tellOpen: ((text: string) => void) | null = null

export function SettingsSheet(p: { page: string; onPage: (page: string) => void; onBack: () => void; onSaved: (s: Settings) => void; fail: (text: string) => void }) {
  const [save, setSave] = useState<SaveView | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [body, setBody] = useState<Body>(readBody)
  const [accent, setAccent] = useState<Accent>(readAccent)
  const [look, setLook] = useState<Partial<Record<Look, RowState>>>({})
  const [voices, setVoices] = useState<Voices | null>(null)
  const [voicesFailed, setVoicesFailed] = useState(false)
  const [tries, setTries] = useState(0)
  const [query, setQuery] = useState('')
  const [lost, setLost] = useState('')
  const saver = useRef<ReturnType<typeof createSaver> | null>(null)
  const calls = useRef(p)
  calls.current = p
  const gone = useRef(false)
  const drafts = useRef(new Set<() => void>())
  const col = useRef<HTMLDivElement>(null)
  const shownPage = useRef(p.page)
  const lookTimers = useRef<Partial<Record<Look, number>>>({})

  const load = async () => {
    setLoadFailed(false)
    await closing
    if (gone.current) return
    const req = api.settings({ signal: AbortSignal.timeout(10_000) })
    void syncLook(() => req).then(() => { setAccent(shownAccent()); setBody(shownBody()) }) // another device may have changed the look since this tab opened
    try {
      const loaded = await req
      if (gone.current) return
      saver.current = createSaver({
        loaded,
        put: (b, init) => api.saveSettings(b, init),
        get: (init) => api.settings(init),
        onView: setSave,
        onSaved: (s) => calls.current.onSaved(s),
        onLateFail: (t) => (tellOpen ?? calls.current.fail)(t),
      })
      setSave(saver.current.view())
    } catch { if (!gone.current) setLoadFailed(true) }
  }

  const loadVoices = () => { setVoicesFailed(false); api.voices().then(setVoices).catch(() => setVoicesFailed(true)) }
  const tryAgain = () => {
    void (saver.current ? saver.current.reload() : load())
    if (!voices) loadVoices()
    setTries((n) => n + 1)
  }

  useEffect(() => {
    tellOpen = setLost
    void load()
    loadVoices()
    const leave = () => { if (document.visibilityState === 'hidden') { drafts.current.forEach((f) => f()); saver.current?.hide() } }
    document.addEventListener('visibilitychange', leave)
    return () => {
      tellOpen = null
      gone.current = true
      drafts.current.forEach((f) => f())
      if (saver.current) closing = saver.current.close()
      void closing.then(() => document.removeEventListener('visibilitychange', leave)) // still needed while saves wait: he may close Settings and leave the app at once
    }
  }, [])

  // A new page: send what waits, start at the top, and put focus on the row he came back to, or on the title.
  useEffect(() => {
    const from = shownPage.current
    if (from === p.page) return
    shownPage.current = p.page
    saver.current?.flush()
    const el = col.current
    if (!el) return
    el.querySelector('.set-scroll')?.scrollTo?.(0, 0)
    ;(el.querySelector<HTMLElement>(`[data-open="${from}"]`) ?? el.querySelector<HTMLElement>('#sheet-title'))?.focus()
  }, [p.page])

  const saveLook = (key: Look, v: string) => {
    const mark = (s?: RowState) => setLook((l) => ({ ...l, [key]: s }))
    const later = (ms: number, s?: RowState) => { clearTimeout(lookTimers.current[key]); lookTimers.current[key] = window.setTimeout(() => mark(s), ms) }
    const sending = pickLook(key, v)
    setAccent(key === 'accent' ? (v as Accent) : shownAccent()); setBody(key === 'body' ? (v as Body) : shownBody())
    mark({ state: 'saving', slow: false }); later(1000, { state: 'saving', slow: true })
    sending.then(
      () => {
        mark({ state: 'saved' }); later(2200)
        const other: Look = key === 'accent' ? 'body' : 'accent' // both go up together, so an earlier failure of the other is saved now too
        setLook((l) => (l[other]?.state === 'failed' ? { ...l, [other]: undefined } : l))
      },
      () => { if (gone.current) (tellOpen ?? calls.current.fail)(`${key === 'accent' ? 'Colour' : 'Body'} is shown here, but was not saved to your computer.`); clearTimeout(lookTimers.current[key]); mark({ state: 'failed', text: 'Shown here, but not saved to your computer.', retry: true }) },
    )
  }

  const refused = (t: string) => {
    if (gone.current) { (tellOpen ?? calls.current.fail)(t); return }
    setLost(t)
    setTimeout(() => setLost((l) => (l === t ? '' : l)), 8000)
  }

  const settings = save?.settings ?? null
  const voiceId = settings?.voice_id || voices?.current || ''
  const view: View = { settings, accent, body, phone: typeof window !== 'undefined' && !!window.HubDesk?.openTool, alerts: typeof window !== 'undefined' && !!window.HubDesk?.hasAlerts, voiceName: voices?.voices.find((v) => v.id === voiceId)?.name }
  const offline = loadFailed || !!save?.offline
  const all = items(settings?.extras)
  const home = p.page === 'home'
  const group = groups().find((g) => g.id === p.page)
  const title = home ? 'Settings' : group?.name ?? all.find((i) => i.page === p.page)?.label ?? 'Settings'

  const row = (i: Item, path?: string) => {
    const isLook = i.key === 'accent' || i.key === 'body'
    return (
      <SettingRow key={i.id} item={i} view={view} path={path}
        state={isLook ? look[i.key as Look] : i.key ? save?.rows[i.key] : undefined}
        onChange={(v, delay) => (isLook ? saveLook(i.key as Look, v) : saver.current?.change(i.key!, v, delay))}
        onRetry={() => (isLook ? saveLook(i.key as Look, i.key === 'accent' ? shownAccent() : shownBody()) : saver.current?.retry(i.key!))}
        onOpen={p.onPage} onRefused={refused} />
    )
  }
  // A failed save is drawn on its own row; on any other page it is named here, or leaving the page would hide it.
  const elsewhere = all.filter((i) => i.key && i.group !== p.page && !(p.page === 'voicepick' && i.key === 'voice_id')).flatMap((i) => {
    const s = i.key === 'accent' || i.key === 'body' ? look[i.key] : save?.rows[i.key!]
    return s?.state === 'failed' ? [`${i.label}: ${s.text}`] : []
  })
  const groupName = (id: string) => groups().find((g) => g.id === id)!.name
  const hits = home && settings && query.trim() ? find(query, view) : null

  return (
    <Sheet title="Settings" full onClose={p.onBack}>
      <Drafts.Provider value={drafts.current}>
        <div class="set" ref={col}>
          <div class={`set-head${home ? ' home' : ''}`}>
            {!home && (
              <button class="set-back" type="button" aria-label="Back to Settings" onClick={p.onBack}>
                <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7" /></svg>
              </button>
            )}
            <h2 id="sheet-title" tabIndex={-1}>{title}</h2>
            {home && <button class="set-close" type="button" onClick={p.onBack}>Close</button>}
          </div>
          {offline && (
            <div class="set-offline" role="alert">
              <p>Can't reach your computer. You can look at your settings, but changes won't save until it is back.</p>
              <button class="set-again" type="button" onClick={tryAgain}>Try again</button>
            </div>
          )}
          {elsewhere.length > 0 && <div class="set-offline" role="alert"><p>{elsewhere.join(' ')}</p></div>}
          {lost && <div class="set-offline" role="alert"><p>{lost}</p></div>}
          <div class="set-scroll">
            {home ? (
              <>
                <div class="set-face">
                  <BrixoFace size="talk" decor />
                  <div>
                    <strong>{botName()}</strong>
                    {offline ? <span>Can't reach your computer</span> : <span>{settings ? 'Connected' : 'Connecting'} to your computer</span>}
                    <span>Changes save by themselves</span>
                  </div>
                </div>
                {!loadFailed && (
                  <>
                    <div class="set-search">
                      <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="6.5" /><path d="M16 16l5 5" /></svg>
                      <input type="text" aria-label="Find a setting" placeholder="Find a setting" value={query} onInput={(e) => setQuery(e.currentTarget.value)} />
                      {query && <button type="button" onClick={() => setQuery('')}>Clear</button>}
                    </div>
                    {hits ? (
                      <div class="set-card">
                        {hits.map((i) => row(i, groupName(i.group)))}
                        {!hits.length && <p class="set-none">No setting has that word. Try a shorter word, or clear the search to see the groups.</p>}
                      </div>
                    ) : (
                      <div class="set-card">
                        {groups().filter((g) => g.id !== 'phone' || view.phone).map((g) => (
                          <button class="set-group" key={g.id} type="button" data-open={g.id} onClick={() => p.onPage(g.id)}>
                            <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" dangerouslySetInnerHTML={{ __html: g.icon }} />
                            <span><strong>{g.name}</strong><small>{summary(g.id, view)}</small></span>
                            <Chevron />
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )}
              </>
            ) : !settings ? (
              !loadFailed && <p class="set-note">Loading…</p>
            ) : group ? (
              <div class="set-card">{all.filter((i) => i.group === group.id && visible(i, view)).map((i) => row(i))}</div>
            ) : p.page === 'voicepick' ? (
              <VoicePage data={voices} failedLoad={voicesFailed} current={voiceId} state={save!.rows.voice_id} onUse={(id) => saver.current?.change('voice_id', id)} onRetry={() => saver.current?.retry('voice_id')} onReload={loadVoices} />
            ) : p.page === 'mood' ? <MoodPage tries={tries} /> : p.page === 'memory' ? <MemoryPage tries={tries} /> : p.page === 'senders' ? <SendersPage tries={tries} /> : null}
          </div>
        </div>
      </Drafts.Provider>
    </Sheet>
  )
}
