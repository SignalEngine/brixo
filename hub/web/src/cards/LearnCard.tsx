// The lesson page: the wizard until there are cards, then the cards (plan brixo-learn-languages).
import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { comesUp, langOf, MAKE_MIN, nameOf, setPageLang } from '../learnView'
import type { LearnState } from '../types'
import { Failed, ForWhat, Letters, Level, Making, Picker, Reasons, Start, type Help } from './LearnViews'
import { resetMicOff, RussianCard } from './RussianCard'

const WRONG = 'Something went wrong.'
const said = (e: unknown) => (e instanceof ApiError && e.detail) || WRONG

export function LearnCard() {
  const [s, setS] = useState<LearnState | null>(null)
  const [error, setError] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [step, setStep] = useState<'list' | 'level' | 'for' | 'letters' | null>(null) // the wizard's question, when it is open on top of the page
  const [code, setCode] = useState('')
  const [level, setLevel] = useState<'none' | 'some'>('none')
  const [reasons, setReasons] = useState<string[]>([])
  const [note, setNote] = useState('')
  const [begun, setBegun] = useState(false) // "Start" was tapped
  const [welcome, setWelcome] = useState<number | null>(null)
  const [confirm, setConfirm] = useState(false)
  const [help, setHelp] = useState<Help>(null)
  const [slow, setSlow] = useState(false) // making has run twice as long as usual
  const [copied, setCopied] = useState(false)
  const [tries, setTries] = useState(0) // "Try again" taps since this page opened
  const [fixed, setFixed] = useState(false)
  const [ask, setAsk] = useState('')
  const [asked, setAsked] = useState<string | null>(null)
  const [saved, setSaved] = useState(false)
  const wasOut = useRef(false)
  const clip = useRef<HTMLAudioElement | null>(null)
  const take = (n: LearnState) => {
    setPageLang(langOf(n))
    if (wasOut.current && !n.why) { wasOut.current = false; setFixed(true) }
    setS(n)
  }
  const load = () => api.learn().then(take).catch(() => setError(true))
  useEffect(() => { void load() }, [])
  // Lessons are being made (or made again): look every few seconds.
  useEffect(() => {
    if (s?.state !== 'making') return
    const t = setInterval(() => void api.learn().then(take).catch(() => {}), 3000)
    return () => clearInterval(t)
  }, [s?.state])
  useEffect(() => {
    setSlow(false)
    if (s?.state !== 'making') return
    const t = setTimeout(() => setSlow(true), 2 * MAKE_MIN * 60_000)
    return () => clearTimeout(t)
  }, [s?.state])
  useEffect(() => { if (s?.ask) { setReasons(s.ask.reasons); setNote(s.ask.note) } }, [s?.language])

  const act = async (fn: () => Promise<LearnState>) => {
    setBusy(true); setProblem(null)
    try { const n = await fn(); take(n); return n } catch (e) { setProblem(said(e)); return null } finally { setBusy(false) }
  }
  const leave = () => { setStep(null); setBegun(false); setWelcome(null); setConfirm(false); setHelp(null); setTries(0); setFixed(false); setAsked(null); wasOut.current = false }
  const start = async (c: string, answers?: { level: 'none' | 'some'; reasons: string[]; letters: boolean; note: string }) => {
    const back = !!s?.shelved.includes(c)
    const n = await act(() => api.learnStart({ code: c, ...answers }))
    if (!n) return
    leave()
    if (back) api.russian().then((r) => setWelcome(r.progress.due + r.progress.newLeft)).catch(() => {})
  }
  // Russian and a saved language have their lessons already: no questions.
  const pick = (c: string) => {
    if (c === 'ru' || s?.shelved.includes(c)) return void start(c)
    setCode(c); setReasons([]); setNote(''); setStep('level')
  }
  const retry = async () => {
    setTries((n) => n + 1); setFixed(false); wasOut.current = s?.why === "Claude is not signed in on the Hub's computer."
    await act(api.learnRetry)
  }
  const change = async () => { if (await act(api.learnChange)) { leave(); setStep('list') } }
  const test = () => void act(api.learnVoice).then((n) => { if (n) resetMicOff() })
  const hello = () => { clip.current?.pause(); clip.current = new Audio('/api/learn/hello'); void clip.current.play().catch(() => {}) }
  const sendAsk = async () => {
    setBusy(true); setAsked('Making it. About a minute.')
    try {
      const r = await api.learnAsk(ask.trim())
      if (r.added > 0) { const q = await api.russian(); setAsked(`Added. It is one of your next new cards. ${comesUp(q.progress.newLeft, Date.now())}`); setAsk('') }
      else setAsked(r.why ?? 'I could not make a card I trust for that. Try other words.')
      await load()
    } catch (e) { setAsked(said(e)) } finally { setBusy(false) }
  }

  if (error && !s) return <RussianCard /> // it has its own "couldn't load" and Try again
  if (!s) return <p class="muted">Loading your cards...</p>
  const notice = problem && <p class="notice err" role="status">{problem}</p>
  const bare = step === 'list' || !s.language
  if (bare && step !== 'level' && step !== 'for' && step !== 'letters') return <div class="ru">{notice}<Picker s={s} busy={busy} onPick={pick} onBack={s.language ? () => setStep(null) : undefined} /></div>
  if (step === 'level') return <div class="ru">{notice}<Level onLevel={(l) => { setLevel(l); setStep('for') }} onBack={() => setStep('list')} /></div>
  const picked = s.languages.find((l) => l.code === code)
  const begin = (letters: boolean) => void start(code, { level, reasons, letters, note })
  if (step === 'for') return <div class="ru">{notice}<ForWhat reasons={reasons} note={note} busy={busy} onReasons={setReasons} onNote={setNote} onNext={() => (picked?.letters ? setStep('letters') : begin(false))} onBack={() => setStep('level')} /></div>
  if (step === 'letters') return <div class="ru">{notice}<Letters spoken={picked?.spoken ?? ''} count={picked?.letterCount ?? 0} busy={busy} onPick={begin} onBack={() => setStep('for')} /></div>

  const spoken = nameOf(s, s.language!)
  const failed = { s, busy, help, copied, tries, stillOut: tries > 0 && s.state !== 'making', onHelp: setHelp, onRetry: () => void retry(), onPlay: hello, onBackTo: (c: string) => void start(c), onChange: () => void change(),
    onCopy: () => void navigator.clipboard.writeText((document.querySelector('.learn-copy') as HTMLElement).textContent ?? '').then(() => setCopied(true)).catch(() => {}) }
  const partly = s.made > 0 && s.voiced
  if (s.state === 'making' && !partly) return <div class="ru">{notice}<Making s={s} spoken={spoken} slow={slow} busy={busy} onPlay={hello} onBackTo={(c) => void start(c)} onChange={() => void change()} /></div>
  if (s.state === 'failed' && !partly) return <div class="ru">{notice}<Failed {...failed} /></div>

  const paused = s.state !== 'making' && s.why && (
    <details class="ru-seen"><summary>New lessons are paused. See why</summary><Failed {...failed} folded /></details>
  )
  if (!s.started && !begun) return <div class="ru">{notice}<Start s={s} spoken={spoken} busy={busy} onStart={() => setBegun(true)} onTest={test} onBackTo={(c) => void start(c)} onChange={() => void change()} />{paused}</div>

  const old = s.shelved[0]
  const made = s.language !== 'ru'
  return (
    <div class="ru">
      {notice}
      {welcome !== null && <p role="status">Welcome back. {welcome} due today.{old && ` Your ${nameOf(s, old)} is saved too.`}</p>}
      {fixed && <p role="status">Claude is signed in again. Your lessons carry on.</p>}
      {s.state === 'making' && <p class="muted" role="status">Still making the rest.</p>}
      {paused}
      <RussianCard key={s.language} tips silent={!s.sound} alerts={s.alerts} />
      {made && s.state === 'ready' && (
        <details class="ru-seen">
          <summary>Ask for a phrase</summary>
          <label class="learn-field"><span>What do you want to say?</span><input type="text" maxLength={120} placeholder="congratulations to you both" value={ask} onInput={(e) => setAsk((e.currentTarget as HTMLInputElement).value)} /></label>
          <button class="key" type="button" disabled={busy || !ask.trim()} onClick={() => void sendAsk()}>Make cards</button>
          {asked && <p role="status">{asked}</p>}
          <p class="card-title">What your lessons are for</p>
          <Reasons reasons={reasons} note={note} onReasons={(r) => { setReasons(r); setSaved(false) }} onNote={(n) => { setNote(n); setSaved(false) }} />
          <button class="key" type="button" disabled={busy} onClick={() => void act(() => api.learnFor(reasons, note)).then((n) => setSaved(!!n))}>Save</button>
          {saved && <p class="muted ru-help" role="status">Saved.</p>}
        </details>
      )}
      {old && <button class="ru-new" type="button" disabled={busy} onClick={() => void start(old)}>Back to {nameOf(s, old)} (saved)</button>}
      {confirm ? <div class="card ru-card">
        <p>Your {spoken} cards are put away with your progress. Practice and reminders in {spoken} stop until you pick it again. The way back is at the bottom of the lesson page.</p>
        <button class="key go" type="button" disabled={busy} onClick={() => void change()}>Choose a language</button>
        <button class="key" type="button" onClick={() => setConfirm(false)}>Keep {spoken}</button>
      </div> : <button class="ru-new" type="button" disabled={busy} onClick={() => setConfirm(true)}>Learn another language</button>}
    </div>
  )
}
