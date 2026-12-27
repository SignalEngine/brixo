// Chat practice (plan ru-chat-mode-2026-11-29): a spoken back-and-forth on cards he has met. Practice only, nothing is graded.
import { useEffect, useRef, useState } from 'preact/hooks'
import { api } from '../api'
import { listen } from '../ruMic'
import { stressParts } from '../russianView'
import { canSkip, chatStatus, checkTurn, endLine, failTry, firstTurn, lineStart, nextLine, pickScript, skipLine, type Phase, type Turn } from '../ruChat'
import type { RuChatScript } from '../types'
import { pageLang } from '../learnView'
import { MicIcon, Words } from './RussianCard'

const MIC_GAP = 900 // as DRILL_GAP_MS (src/russianDrill.ts): the speaker's tail is never heard as his answer
const PAUSE = 1000, NO_SOUND_HOLD = 3000
const PLAYED = 'ru-chat-played'
const readPlayed = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(PLAYED) ?? '{}') ?? {} } catch { return {} } }

export function RussianChat({ scripts, onBack }: { scripts: RuChatScript[]; onBack(): void }) {
  const choose = () => { const name = pickScript(scripts.map((s) => s.name), readPlayed()); return scripts.find((s) => s.name === name)! }
  const [script, setScript] = useState(choose)
  const [v, setV] = useState<{ started: boolean; phase: Phase; t: Turn }>(() => ({ started: false, phase: 'them', t: firstTurn() }))
  const vref = useRef(v)
  const put = (x: Partial<typeof v>) => { vref.current = { ...vref.current, ...x }; setV(vref.current) }
  const thread = useRef<HTMLDivElement>(null)
  // One sound channel and one pending step: the step runs when the sound has ended, so a replay only delays it.
  const audio = useRef<HTMLAudioElement | null>(null)
  const timer = useRef(0)
  const pending = useRef<(() => void) | null>(null)
  const quietAt = useRef(0)
  const mic = useRef<ReturnType<typeof listen> | null>(null)
  const run = useRef(0) // bumped when a line is left: a late check result is dropped

  const hush = () => { const a = audio.current; if (!a) return; audio.current = null; a.pause(); quietAt.current = Date.now() }
  const fire = () => { const f = pending.current; pending.current = null; f?.() }
  const later = (ms: number, f: () => void) => { clearTimeout(timer.current); pending.current = f; timer.current = window.setTimeout(fire, ms) }
  const speak = (id: number, gap: number) => {
    clearTimeout(timer.current)
    hush()
    const a = new Audio('/api/russian/audio/' + id)
    audio.current = a
    const end = () => { if (audio.current !== a) return; audio.current = null; quietAt.current = Date.now(); timer.current = window.setTimeout(fire, gap) }
    a.onended = end
    a.onerror = end
    void a.play().catch(end)
  }
  const drop = () => { run.current++; mic.current?.stop(); mic.current = null }
  const halt = () => { drop(); clearTimeout(timer.current); pending.current = null; hush() }

  const fail = (kind: 'silence' | 'check' | 'blocked') => put({ phase: 'retry', t: failTry(vref.current.t, kind) })
  const check = async (clip: Promise<{ mime: string; base64: string }>, id: number) => {
    const mine = run.current
    put({ phase: 'checking' })
    try {
      const c = await clip
      if (mine !== run.current) return
      const r = await api.russianCheck(id, c.mime, c.base64, 0)
      if (mine !== run.current) return
      const t = checkTurn(vref.current.t, r.words)
      const passed = t.marks[t.i] === 'said'
      put({ t, phase: passed ? 'passed' : 'retry' })
      if (passed) later(PAUSE, advance)
    } catch { if (mine === run.current) fail('check') }
  }
  // shortcut: listen() only (it needs AudioContext, which his phone has); add the record() fallback if another device ever needs it.
  const open = async () => {
    const line = script.lines[vref.current.t.i]
    const s = listen({
      onTry: (clip) => { if (mic.current !== s) return; mic.current = null; s.stop(); void check(clip, line.id) }, // one try per opening
      onQuiet: () => { if (mic.current !== s) return; mic.current = null; fail('silence') },
      onError: () => { if (mic.current !== s) return; mic.current = null; fail('check') },
    })
    mic.current = s
    try { await s.ready } catch { if (mic.current === s) { mic.current = null; fail('blocked') } return }
    if (mic.current === s) put({ phase: 'listening' })
  }
  // The mic never opens while the app speaks, or within MIC_GAP of it.
  const openMic = () => {
    drop()
    hush()
    put({ phase: 'opening', t: { ...vref.current.t, msg: null, red: null } }) // an old reason never comes back after this try
    const wait = quietAt.current + MIC_GAP - Date.now()
    if (wait > 0) later(wait, () => void open())
    else void open()
  }
  const enter = (t: Turn) => {
    halt()
    const line = script.lines[t.i]
    if (!line) {
      put({ t })
      void api.russianChatDone(script.name, t.marks.filter((m) => m === 'said').length, t.misses).catch(() => {}) // only a log line
      return
    }
    const how = lineStart(line)
    if (how === 'open') { put({ t }); openMic() }
    else if (how === 'first') { put({ t, phase: how }); pending.current = openMic; speak(line.id, MIC_GAP) }
    else if (how === 'them') { put({ t, phase: how }); pending.current = advance; speak(line.id, PAUSE) }
    else { put({ t, phase: how }); later(NO_SOUND_HOLD, advance) }
  }
  const advance = () => enter(nextLine(vref.current.t))
  const start = () => {
    try { localStorage.setItem(PLAYED, JSON.stringify({ ...readPlayed(), [script.name]: Date.now() })) } catch { /* private mode: no rotation */ }
    put({ started: true })
    enter(firstTurn())
  }
  const next = () => { halt(); setScript(choose()); put({ started: false, phase: 'them', t: firstTurn() }) }

  const n = script.lines.length
  const { started, phase, t } = v
  const line = started ? script.lines[t.i] : undefined
  const done = started && t.i >= n

  // Leaving releases the mic and stops the sound. A hidden app does the same; on return their line replays, and his line waits for Try again.
  const resume = useRef<(() => void) | null>(null)
  const hideRef = useRef(() => {})
  hideRef.current = () => {
    if (document.visibilityState !== 'hidden') { const f = resume.current; resume.current = null; f?.(); return }
    const x = vref.current
    if (!x.started || !script.lines[x.t.i]) return
    halt()
    if (x.phase === 'passed') resume.current = advance
    else if (script.lines[x.t.i].who === 'them') resume.current = () => enter(vref.current.t)
    else put({ phase: 'retry' })
  }
  useEffect(() => {
    const on = () => hideRef.current()
    document.addEventListener('visibilitychange', on)
    return () => { document.removeEventListener('visibilitychange', on); halt() }
  }, [])
  // Newest at the bottom.
  useEffect(() => { const el = thread.current; if (el) el.scrollTop = el.scrollHeight }, [t.i, phase, started])

  const micOpen = phase === 'opening' || phase === 'listening' || phase === 'checking' // no replay key works while it listens
  const replay = (id: number, label: string, off = false) => <button class="ru-new" type="button" disabled={off || (!done && micOpen)} onClick={() => speak(id, MIC_GAP)}>{label}</button>
  const ruText = (ru: string) => stressParts(ru).map((x, i) => (x.stress ? <span class="ru-stress" key={i}>{x.text}</span> : x.text))
  const shown = started ? script.lines.slice(0, t.i + 1) : []
  const status = line ? chatStatus(phase, line, t.msg) : null
  const micLabel = phase === 'listening' ? 'Listening…' : phase === 'checking' ? 'Checking…' : phase === 'passed' ? '✓' : phase === 'retry' ? 'Try again' : `Say it in ${pageLang().spoken}`
  const again = scripts.length > 1 ? 'Next chat' : 'Again'

  return (
    <div class="ru-chatx ru-card" role="dialog" aria-label="Chat practice">
      <div class="ru-chat-head"><button class="ru-new" type="button" onClick={() => { halt(); onBack() }}>Back to cards</button></div>
      <div class="ru-chat-thread" ref={thread}>
        {!started && <div class="ru-chat-start">
          <p class="ru-big">{script.name}</p>
          <p class="ru-en">They talk. Then you answer out loud.</p>
          <p>About 1 minute. {script.lines.filter((l) => l.who === 'you').length} lines to say.</p>
        </div>}
        {shown.map((l, i) => l.who === 'them'
          ? <div class="ru-bub ru-bub-them" key={i}>
              <p class="ru-big" lang={pageLang().code}>{ruText(l.ru)}</p>
              <p class="ru-en">{l.en}</p>
              {l.audio && replay(l.id, 'Play again')}
            </div>
          : <div class="ru-bub ru-bub-you" key={i}>
              <p class="ru-bub-say">Say: {l.en}</p>
              <p class="ru-big" lang={pageLang().code}>{ruText(l.ru)}</p>
              <p class="ru-bub-sounds">Sounds like {l.sounds}</p>
              {i === t.i && phase === 'retry' && t.red && <Words words={t.red} />}
              {t.marks[i] && <p class="ru-bub-mark">{t.marks[i] === 'said' ? '✓' : 'Skipped'}</p>}
            </div>)}
        {done && <p class="ru-big ru-chat-end" role="status">{endLine(t, script.lines)}</p>}
      </div>
      <div class="ru-chat-foot">
        {!started && <button class="key go" type="button" onClick={start}>Start</button>}
        {done && <><button class="key go" type="button" onClick={next}>{again}</button><button class="key" type="button" onClick={() => { halt(); onBack() }}>Back to cards</button></>}
        {line && <>
          {status && <p class="ru-verdict" role="status">{status}</p>}
          {line.who === 'you' && <>
            <button class="key go ru-mic" type="button" data-listen={phase === 'listening' ? '1' : undefined} disabled={phase !== 'retry'} onClick={openMic}>{phase !== 'listening' && phase !== 'passed' && <MicIcon />}{micLabel}</button>
            <div class="ru-links">
              {replay(line.id, 'Hear it', !line.audio)}
              {canSkip(t) && <button class="ru-new" type="button" onClick={() => enter(skipLine(vref.current.t))}>Skip this line</button>}
            </div>
          </>}
        </>}
      </div>
    </div>
  )
}
