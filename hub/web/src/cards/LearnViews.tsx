// Pure views of the Learn languages wizard (plan brixo-learn-languages). LearnCard.tsx owns state and fetching.
import { AI_LINE, copyMessage, HINTS, LIMIT, LIMIT_LINE, nameOf, NOT_YET, NOTE_LABEL, REASONS, SIGN_STEPS, SIGNED_OUT, STEP_ONE, stepLine, stillStuck, UNDER_COPY, UNDER_STEPS, voiceLines, WHICH_SUB } from '../learnView'
import type { LearnState } from '../types'

const Back = ({ on }: { on?: () => void }) => (on ? <button class="ru-new" type="button" onClick={on}>Back</button> : null)

export function Picker({ s, busy, onPick, onBack }: { s: LearnState; busy: boolean; onPick(code: string): void; onBack?(): void }) {
  const keep = s.shelved[0]
  return (
    <div class="card ru-card">
      <p class="ru-big">Which language?</p>
      <p class="muted">{WHICH_SUB}</p>
      {keep && !s.language && <button class="key go" type="button" disabled={busy} onClick={() => onPick(keep)}>Keep {nameOf(s, keep)}</button>}
      <div class="learn-list">{[...s.languages].sort((a, b) => a.name.localeCompare(b.name)).map((l) => (
        <button class="key learn-lang" type="button" key={l.code} disabled={busy} onClick={() => onPick(l.code)}>
          <span>{l.name}</span>
          {HINTS[l.code] && <small>{HINTS[l.code]}</small>}
          {s.shelved.includes(l.code) && <small>Saved, with your progress</small>}
        </button>
      ))}</div>
      <p class="muted ru-help">{NOT_YET}</p>
      <Back on={onBack} />
    </div>
  )
}

export function Level({ onLevel, onBack }: { onLevel(l: 'none' | 'some'): void; onBack(): void }) {
  return (
    <div class="card ru-card">
      <p class="ru-big">How much do you know?</p>
      <button class="key" type="button" onClick={() => onLevel('none')}>Nothing, or a word or two</button>
      <button class="key" type="button" onClick={() => onLevel('some')}>Some phrases</button>
      <Back on={onBack} />
    </div>
  )
}

export function Letters({ spoken, count, busy, onPick, onBack }: { spoken: string; count: number; busy: boolean; onPick(letters: boolean): void; onBack(): void }) {
  return (
    <div class="card ru-card">
      <p class="ru-big">Learn the letters too?</p>
      <button class="key go" type="button" disabled={busy} onClick={() => onPick(true)}>Yes, letters and phrases</button>
      <p class="muted ru-help">1 phrase and 2 letters a day, until the letters are done. Then 3 phrases a day. {count} letters take about {Math.ceil(count / 2)} days.</p>
      <p class="muted ru-help">You'll be able to sound out {spoken} words.</p>
      <button class="key" type="button" disabled={busy} onClick={() => onPick(false)}>No, just phrases</button>
      <p class="muted ru-help">Each phrase shows how to say it in English letters.</p>
      <Back on={onBack} />
    </div>
  )
}

export function Reasons({ reasons, note, onReasons, onNote }: { reasons: string[]; note: string; onReasons(r: string[]): void; onNote(n: string): void }) {
  return <>
    <div class="chips">{REASONS.map(([id, label]) => (
      <button class="chipbtn" type="button" key={id} aria-pressed={reasons.includes(id)} onClick={() => onReasons(reasons.includes(id) ? reasons.filter((r) => r !== id) : [...reasons, id])}>{label}</button>
    ))}</div>
    <label class="learn-field"><span>{NOTE_LABEL}</span><textarea maxLength={200} rows={2} value={note} onInput={(e) => onNote((e.currentTarget as HTMLTextAreaElement).value)} /></label>
  </>
}

export function ForWhat(p: { reasons: string[]; note: string; busy: boolean; onReasons(r: string[]): void; onNote(n: string): void; onNext(): void; onBack(): void }) {
  return (
    <div class="card ru-card">
      <p class="ru-big">What is it for?</p>
      <Reasons {...p} />
      <button class="key go" type="button" disabled={p.busy} onClick={p.onNext}>Next</button>
      <Back on={p.onBack} />
    </div>
  )
}

export function Hello({ s, onPlay }: { s: LearnState; onPlay(): void }) {
  if (!s.hello) return null
  return <>
    <p class="muted">Your first word:</p>
    <div class="ru-word"><p class="ru-big ru-hero" lang={s.language ?? undefined}>{s.hello.word}</p>{s.hello.clip && <button class="ru-play" type="button" onClick={onPlay}><svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg><span class="sr">Play</span></button>}</div>
    <p>Hello. Sounds like {s.hello.sounds}.</p>
    <p class="muted ru-help">Capitals are the loud part. Say it out loud.</p>
  </>
}

/** The way out of a page with no cards: back to a saved language, or to the list. */
const GoBack = ({ s, busy, onBackTo, onChange }: { s: LearnState; busy: boolean; onBackTo(code: string): void; onChange?(): void }) =>
  (s.shelved[0] ? <button class="ru-new" type="button" disabled={busy} onClick={() => onBackTo(s.shelved[0])}>Go back to {nameOf(s, s.shelved[0])}</button>
    : onChange ? <button class="ru-new" type="button" disabled={busy} onClick={onChange}>Choose another language</button> : null)

export function Making({ s, spoken, slow, busy, onPlay, onBackTo, onChange }: { s: LearnState; spoken: string; slow?: boolean; busy: boolean; onPlay(): void; onBackTo(code: string): void; onChange(): void }) {
  return (
    <div class="card ru-card">
      <p class="ru-big">Making your {spoken} lessons</p>
      <Hello s={s} onPlay={onPlay} />
      <p role="status">{stepLine(s.step)} <span class="chat-dots" aria-hidden="true"><i /><i /><i /></span></p>
      <p class="muted ru-help">{AI_LINE}</p>
      <p class="muted ru-help">The first cards take about a minute. You can leave this page.</p>
      {slow && <p class="muted ru-help" role="status">Taking longer than usual. Still working.</p>}
      <p class="muted ru-help">{s.alerts ? "I'll tell your phone when they're ready." : 'Open this tile again to check. The tile says ready.'}</p>
      <p class="muted ru-help">If you stay: Start shows here by itself.</p>
      <GoBack s={s} busy={busy} onBackTo={onBackTo} onChange={onChange} />
    </div>
  )
}

export function Start({ s, spoken, busy, onStart, onTest, onBackTo, onChange }: { s: LearnState; spoken: string; busy: boolean; onStart(): void; onTest(): void; onBackTo(code: string): void; onChange(): void }) {
  const lines = voiceLines(s, spoken)
  return (
    <div class="card ru-card">
      <p class="ru-big">Your {spoken} lessons are ready.</p>
      {lines.map((l) => <p key={l}>{l}</p>)}
      {lines.length > 0 && <button class="ru-new" type="button" disabled={busy} onClick={onTest}>{busy ? 'Testing…' : 'Test again'}</button>}
      <p class="muted">3 new cards today, about 5 minutes.</p>
      <button class="key go" type="button" onClick={onStart}>Start</button>
      {s.state === 'making' && <p class="muted ru-help" role="status">{s.step === 'chats' ? 'Still making short talks.' : 'Still making more phrases.'}</p>}
      <GoBack s={s} busy={busy} onBackTo={onBackTo} onChange={onChange} />
    </div>
  )
}

/** Where the sign-in help is: closed, asking which computer, its steps, or the message for somebody else. */
export type Help = null | 'which' | 'own' | 'rented' | 'copy' | 'copy-own' | 'copy-rented'
export type FailedProps = {
  s: LearnState; busy: boolean; help: Help; copied: boolean; tries: number; stillOut: boolean
  onHelp(h: Help): void; onCopy(): void; onRetry(): void; onPlay(): void; onBackTo(code: string): void; onChange(): void
}

/** The failed block. `folded` = it sits under "New lessons are paused" on a page that still has cards. */
export function Failed({ folded, ...p }: FailedProps & { folded?: boolean }) {
  const s = p.s, out = s.why === SIGNED_OUT
  const retry = <button class="key go" type="button" disabled={p.busy} onClick={p.onRetry}>Try again</button>
  const list = (lines: string[]) => lines.map((l) => <li key={l}>{l}</li>)
  return (
    <div class="card ru-card">
      <p class="ru-big">Your lessons are paused.</p>
      {s.made > 0 && <p>{s.voiced ? 'The cards you have are saved.' : 'The cards made so far are saved. Try again finishes them.'}</p>}
      {out ? <>
        <p>{s.made === 0 && 'Nothing is lost. '}Claude is signed out on {s.computer}, the computer you set Brixo up on. Signing in again takes about 5 minutes at that computer. It can wait.</p>
        {p.stillOut && <p class="notice err" role="status">Claude is still signed out.</p>}
        {!folded && s.made === 0 && <Hello s={s} onPlay={p.onPlay} />}
        <button class="key" type="button" onClick={() => p.onHelp('which')}>Show me how</button>
        <button class="key" type="button" onClick={() => p.onHelp('copy')}>Send to someone who can</button>
        {retry}
        {p.help === 'which' && <>
          <p>Which computer is it?</p>
          <button class="key" type="button" onClick={() => p.onHelp('own')}>My own computer</button>
          <button class="key" type="button" onClick={() => p.onHelp('rented')}>A rented server</button>
        </>}
        {(p.help === 'own' || p.help === 'rented') && <>
          <ol class="learn-steps">{list([...STEP_ONE[p.help], ...SIGN_STEPS])}</ol>
          {UNDER_STEPS.map((l) => <p class="muted ru-help" key={l}>{l}</p>)}
        </>}
        {p.help === 'copy' && <>
          <p>Which computer is it?</p>
          <button class="key" type="button" onClick={() => p.onHelp('copy-own')}>My own computer</button>
          <button class="key" type="button" onClick={() => p.onHelp('copy-rented')}>A rented server</button>
        </>}
        {(p.help === 'copy-own' || p.help === 'copy-rented') && <>
          <p>Did somebody else set it up? Send them this.</p>
          <p class="learn-copy">{copyMessage(s.computer, p.help === 'copy-rented')}</p>
          <p>Paste this into a message to them.</p>
          <button class="key" type="button" onClick={p.onCopy}>{p.copied ? 'Copied' : 'Copy message'}</button>
          {UNDER_COPY.map((l) => <p class="muted ru-help" key={l}>{l}</p>)}
        </>}
      </> : <>
        <p>{s.why === LIMIT ? LIMIT_LINE : s.why}</p>
        {retry}
        {s.why !== LIMIT && p.tries >= 2 && <p>{stillStuck(s.computer)}</p>}
      </>}
      {folded && s.made > 0 && <p class="muted ru-help">Keep practising the cards you have.</p>}
      <GoBack s={s} busy={p.busy} onBackTo={p.onBackTo} onChange={folded ? undefined : p.onChange} />
    </div>
  )
}
