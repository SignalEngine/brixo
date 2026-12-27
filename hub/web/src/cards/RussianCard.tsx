import { useEffect, useRef, useState } from 'preact/hooks'
import { play as sfx } from '../game/sfx'
import { api, ApiError } from '../api'
import { backOn, CHECK_FAILED, dailyNote, DIDNT, DIDNT_HANDS, QUIET_STOP, REVEALED_LINE, SAY_AGAIN, DOTS, drilledIds, MIC_BLOCKED, PRACTICE_LINE, PRACTICE_ONLY, progressMinutes, readRound, countCard, roundLine, roundRunning, startReminderRound, takeReminderRound, writeRound, type Round, verdictOf, ROUND, dueText, gradeLine, gradeOf, hintFor, londonDay, passes, progressLine, renewOutcome, stepsFor, storyParts, stressParts, type DrillUi, type DrillWord } from '../russianView'
import { listen, listenSupported, micSupported, record, tryQueue, type Clip } from '../ruMic'
import type { RuCard, RuChatScript, RuSeen, RuState, RuWord } from '../types'
import { CHAT_KEY } from '../ruChat'
import { RussianChat } from './RussianChat'
import { pageLang, setPageLang } from '../learnView'

type Parked = { id: number; ru: string; en: string; back: boolean }

type Props = {
  state: RuState | null; error: boolean; shown: boolean; busy: boolean; failed: boolean
  seen: RuSeen[] | null; seenFailed: boolean; now?: number; storyFailed: boolean
  drill?: DrillUi
  round?: (Round & { more?: boolean }) | null // a round is open or just ended (state.next is null once it ends; more = cards are still due or new)
  onAnother?(): void; onFinish?(): void
  onChat?(): void // set only when a chat script can be played
  onPractice?(): void; onNudge?(on: boolean): void
  parked?: Parked | null // the card just parked with "Too hard" (back = Undo was tapped)
  tips?: boolean // the wizard's page: a newcomer's first cards explain themselves
  silent?: boolean // no voice at all
  alerts?: boolean // Phone alerts are on
  removed?: boolean; onWrong?(id: number): void; onUndoWrong?(): void
  setup?: boolean; onSetup?(open: boolean): void
  consent?: boolean; onConsent?(ok: boolean): void
  onLater?(id: number): void; onUndo?(id: number): void; onBringBack?(id: number): void
  onRetry(): void; onShow(): void; onPlay(id: number): void; onNext(id: number): void; onGrade(id: number, grade: 'good' | 'again'): void; onHide(id: number): void; onNewStory(id: number): void; onNewPicture(id: number): void
}

const NO_AUDIO = 'No audio for this card yet. It is still being made, try again in a few minutes.'
const NO_PIC = 'Picture coming soon.'
const NO_PIC_CAP = "No picture yet. Today's pictures are used up. It comes tomorrow."
const STORY_HELP = 'Picture this scene. The orange word sounds like the Russian. The teal words are the meaning.' // {language} is filled below
const STORY_FAILED = "Couldn't make a story. Tap the button to try again."
const DRILL_PER_DAY = 10
const MISS_HOLD = 1500 // the miss line stays this long before a queued try counts
type Try = { id: number; from: number; clip: Promise<Clip> }
const MIC_OFF = 'Mic check is off right now, so this is the plain card.'
const PlayIcon = () => <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path d="M8 5v14l11-7z" fill="currentColor" /></svg>

// The phrase after a miss: green = heard right, amber = nearly, red = wrong (with its sounds-like big under it).
export const Words = ({ words }: { words: DrillWord[] }) => (
  <ul class="ru-words">{words.map((w, i) => (
    <li key={i} class={'ru-w' + (w.state ? ' ru-w-' + w.state : '')}><span class="ru-wt" lang={pageLang().code}>{w.text}</span>{w.state === 'miss' && <span class="ru-ws">{w.sounds}</span>}</li>
  ))}</ul>
)

export const MicIcon = () => <svg class="ru-mic-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" /></svg>

function Body(p: Props & { card: RuCard; mode: 'intro' | 'test' }) {
  const { card: c } = p
  const dr = p.drill?.on ? p.drill : null
  // A blocked mic or the daily limit is the verdict of the plain card.
  const note = !dr && p.drill?.note ? <p class={p.drill.note === MIC_OFF ? 'muted ru-help' : 'ru-verdict'} role="status">{p.drill.note}</p> : null
  const m = c.mem
  const bold = (s: string) => s.split(/([A-Z]+)/).map((x, i) => (i % 2 ? <b key={i}>{x}</b> : x))
  const soundTop = <div class="ru-soundbox"><p class="muted ru-help">Sounds like</p><p class="ru-sound-top">{bold(c.sounds)}</p></div>
  const english = <p class="ru-en ru-meaning-top">{c.en}</p> // first on every word card, in every state (Robin 11-29)
  const play = (label: string) => c.audio && <button class="ru-play" type="button" disabled={p.busy} onClick={() => p.onPlay(c.id)}><PlayIcon /><span class="sr">{label}</span></button>
  const noAudio = !c.audio && !p.silent && <p class="muted">{NO_AUDIO}</p>
  const pic = m?.pic ? <img class="ru-pic" src={m.pic} alt="" width="1024" height="1024" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).hidden = true }} />
    : c.memBusy === 'picture' ? <p class="ru-pic ru-pic-wait" role="status">Drawing the picture (about 1 minute)...</p>
    : m?.picState === 'checking' ? <p class="ru-pic ru-pic-wait" role="status">Checking the picture...</p>
    : m && m.picState !== 'failed' ? <p class="muted">{m.capped ? NO_PIC_CAP : NO_PIC}</p> : null // failed the check twice: no picture line at all
  const cue = m?.pic && <img class="ru-pic ru-cue" src={m.pic} alt="" width="1024" height="1024" decoding="async" onError={(e) => { (e.currentTarget as HTMLImageElement).hidden = true }} />
  const hint = m?.keyword && <p class="ru-help ru-keyword">Memory word: {m.keyword}</p> // the one line under a word card's picture; a letter's is its anchor line
  const story = <>
    {m?.word && c.kind !== 'word' && c.ru.trim().split(/\s+/).length > 1 && <p class="muted" lang={pageLang().code}>{m.word} = {m.keyword}</p>}
    {m && <details class="ru-more" key={c.id}><summary>Show story</summary>{/* closed by default; the key closes it again on the next card */}
      {p.mode === 'intro' && <p class="muted ru-help">{STORY_HELP.replace('Russian', pageLang().spoken)}</p>}
      <p class="ru-story">{storyParts(m.story).map((x, i) => (x.meaning ? <b class="ru-meaning" key={i}>{x.text}</b> : x.caps ? <b key={i}>{x.text}</b> : x.text))}</p>
    </details>}
    {c.memBusy === 'story' ? <p class="muted" role="status">Writing a new story (about 30 seconds)...</p>
      : c.memBusy === null && (!m ? <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onNewStory(c.id)}>Make a story</button>
        : m.canRepicture && m.picState !== 'checking' && <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onNewPicture(c.id)}>New picture</button>)}
    {p.storyFailed && <p class="notice err" role="status">{STORY_FAILED}</p>}
  </>
  const word = (label: string) => <div class="ru-word"><p class="ru-big ru-hero" lang={pageLang().code}>{stressParts(c.ru).map((x, i) => (x.stress ? <span class="ru-stress" key={i}>{x.text}</span> : x.text))}</p>{play(label)}</div>
  // A letter card: the letter is the hero, then its English anchor line, the picture of it, and the example word.
  const letter = c.kind === 'letter'
  const parts = letter && c.note ? c.note.split(' · ') : []
  const anchor = parts.length === 3 ? parts[1] : parts[0]
  const meaning = parts.at(-1)?.split(' = ')[1]
  const falseFriend = parts.length === 3 && parts[0].startsWith('looks like') ? parts[0].charAt(0).toUpperCase() + parts[0].slice(1) : null
  const letterBody = (label: string) => <>
    <p class="ru-big ru-hero" lang={pageLang().code}>{c.en}</p>
    {anchor && <p class="ru-big ru-anchor">{anchor}</p>}
    {falseFriend && <p class="muted ru-help">{falseFriend}</p>}
    {pic}
    <div class="ru-word"><p class="ru-en ru-example">Example: <span lang={pageLang().code}>{c.ru}</span>{meaning ? ` (${meaning})` : ''}</p>{play(label)}</div>
  </>
  // The drill: one verdict line, one main key.
  const v = dr && verdictOf(dr)
  const tried = !!dr?.words
  const pr = p.drill?.practice ?? null
  const verdict = v?.line && <p class="ru-verdict" role="status">{v.line}</p>
  const micKey = (main: boolean) => dr && v && <button class={main ? 'key go ru-mic ru-primary' : 'ru-new ru-mic'} type="button" data-rec={dr.mic === 'rec' ? '1' : undefined} data-listen={dr.listening ? '1' : undefined} disabled={p.busy || dr.mic === 'checking'} onClick={dr.onMic}>{!dr.listening && <MicIcon />}{v.mic}</button>
  const live = dr && v && <span class="sr" aria-live="polite">{dr.mic === 'rec' || dr.listening ? v.mic : ''}</span>
  const dotRow = dr && <div class="ru-dotline"><div class="ru-dots" aria-hidden="true">{Array.from({ length: DOTS }, (_, i) => <span key={i} class={i < dr.dots ? 'on' : ''} />)}</div><span>{dr.dots} of {DOTS} in a row</span><span class="muted ru-help ru-chk">{dr.checking ? 'Checking…' : ''}</span></div>
  // Hands-free before any result: the dots show on the front and on a new card too.
  const startDots = dr?.hands && !dr.words && <div class="ru-row5">{dotRow}</div>
  const revealed = p.mode === 'test' && p.shown
  const revealedLine = revealed && <p class="muted ru-help">{REVEALED_LINE}</p>
  const count = dr && dr.mic === 'idle' && !tried && !pr && <p class="muted ru-help ru-count">Mic drill: {dr.count} of {dr.limit} today{dr.count === 0 ? '. The mic only checks what you say. Nothing is kept.' : ''}</p>
  const top = parkedLine(p)
  const later = <>
    <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onLater?.(c.id)}>Too hard</button>
    {p.onWrong && <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onWrong!(c.id)}>This looks wrong</button>}
  </>
  const fresh = !!p.tips && !!p.seen && p.seen.length < 3
  const early = !!p.tips && !!p.seen && p.seen.reduce((n, r) => n + r.total, 0) < 3
  const introLine = letter ? (fresh ? 'New letter. Play it, say the sound, then tap Next.' : 'Say the sound, then tap Next.')
    : !c.audio && p.silent ? 'New card. Read the sounds line, say it out loud, then tap Next.'
    : fresh ? 'New card. Play it, say it out loud, then tap Next.' : 'Listen, say it out loud, then tap Next.'
  const tips = fresh && !letter && <>
    {dr && <p class="muted ru-help">New card. Play it, then tap the mic once and say it. Each dot is one time I heard it right. Get 5, or tap Skip.</p>}
    {c.sounds && <p class="muted ru-help">Under Sounds like, capitals are the loud part.</p>}
  </>
  const testLine = !early ? hintFor(c.kind)
    : dr ? "You've seen this one. Tap the mic and say it. If you miss it, it comes back today. If you get it, it comes back in a few days."
    : letter ? 'Think of the sound, then tap Show answer. Tap Missed or Got it.'
    : p.silent ? "You've seen this one. Say it out loud, then tap Show answer. Tap Missed or Got it." : hintFor(c.kind)
  const wordBody = (label: string) => <>
    {pic}
    {hint}
    {word(label)}
    {c.note && <p class="muted">{c.note}</p>}
    {story}
  </>
  // The drill layout: after a first result, after Show answer, and on a new card while it listens (the key and dots stay on screen).
  if (dr && v && (dr.words || revealed || (p.mode === 'intro' && dr.listening))) {
    // In the build-up only the latest check of the current part is marked, so a passed part never turns red again.
    const all = dr.words ?? []
    const from = dr.stage === 'build' && dr.step ? all.length - dr.step.words.length : all.length
    const words: DrillWord[] = all.map((w, i) => {
      const x: DrillWord = dr.stage === 'build' || v.afterParts ? (i >= from ? dr.step!.words[i - from] : { ...w, state: null }) : w
      return dr.flipped && x.state === 'miss' ? { ...x, state: null } : x
    })
    const close = words.filter((w) => w.state === 'close').map((w) => w.text).join(' ')
    const link = (label: string, on: () => void, off = p.busy) => <button class="ru-new" type="button" disabled={off} onClick={on}>{label}</button>
    return (
      <div class="card ru-card ru-ans">
        {top}
        {english}
        {soundTop}
        {p.mode === 'intro' && <p class="ru-tag">New</p>}
        {word('Play')}
        {dr.listening && cue}{/* the picture stays while it listens, so the word and the picture are learnt together (Robin 12-02) */}
        {revealedLine}
        {verdict}
        {words.some((w) => w.state !== 'ok') && <Words words={words} />}{/* the hero already shows the phrase; the row only marks a word */}
        {close && <p class="muted ru-help">Nearly: <span lang={pageLang().code}>{close}</span></p>}
        {!dr.words ? startDots : v.dots && <div class="ru-row5">
          {dotRow}
        </div>}
        <div class="ru-act">{v.next ? <button class="key go ru-primary" type="button" disabled={p.busy} onClick={dr.onNext}>Next card</button> : micKey(true)}{!dr.words && !dr.listening && count}</div>
        <div class="ru-links">
          {c.audio && link('Play slowly', dr.onSlow)}
          {v.next ? micKey(false) : link('Next card', dr.onNext)}
          {dr.flipped ? !dr.revealed && <p class="muted ru-help" role="status">OK, counted as Got it.</p> : (dr.revealed ? dr.missed : dr.grade === 'again') && link('It heard me wrong', dr.onFlip, false)}
          {!dr.flipped && dr.stage === 'build' && dr.step && dr.step.misses >= 2 && !dr.step.passed && link('Move on', dr.onMove, false)}
          {!dr.flipped && dr.stage === 'row' && dr.resets >= 3 && link('Good enough', dr.onEnough, false)}
          {later}
        </div>
        {live}
        {!dr.listening && <div class="ru-below">{/* nothing competes with the drill while it listens */}
          {c.note && <p class="muted">{c.note}</p>}
          {dr.grade && !pr && !revealed && <p class="muted ru-help ru-grade">{gradeLine(dr.grade)}</p>}
          {noAudio}
          {pic}
          {hint}
          {story}
        </div>}
      </div>
    )
  }
  if (p.mode === 'intro') return (
    <div class="card ru-card">
      {top}
      {!letter && english}
      {!letter && soundTop}
      <p class="ru-tag">{letter ? 'New letter' : 'New'}</p>
      {letter ? letterBody('Play') : wordBody('Play')}
      {noAudio}
      {verdict}
      {startDots}
      {note}
      {tips}
      {!dr && <p class="muted ru-help">{introLine}</p>}
      {dr ? <div class="ru-act"><div class="ru-keys">{micKey(true)}<button class="key ru-skip" type="button" disabled={p.busy} onClick={() => p.onNext(c.id)}>Skip</button></div>{count}</div>
        : <div class="ru-act"><button class="key go" type="button" disabled={p.busy} onClick={() => p.onNext(c.id)}>Next</button></div>}
      {later}
      {live}
    </div>
  )
  // The test front: the picture only, as a recall cue (Robin 12-02); no story or memory word, they give the sound away.
  if (dr && !tried) return (
    <div class="card ru-card">
      {top}
      <p class="ru-big">{c.en}</p>
      {cue}
      <p class="muted ru-help">{testLine}</p>
      {verdict}
      {startDots}
      <div class="ru-act">{micKey(true)}{!dr.listening && count}</div>
      <button class="ru-new" type="button" disabled={p.busy} onClick={p.onShow}>Show answer</button>
      {p.mode === 'test' && <p class="muted ru-help">Show answer counts as missed.</p>}{/* the cost is said before the tap (design-gate copy + journey) */}
      {later}
      {live}
    </div>
  )
  if (!p.shown && !dr) return (
    <div class="card ru-card">
      {top}
      <p class="ru-big">{c.en}</p>
      {cue}
      <p class="muted ru-help">{testLine}</p>
      {note}
      <div class="ru-act"><button class="key go" type="button" disabled={p.busy} onClick={p.onShow}>Show answer</button></div>
      {later}
    </div>
  )
  return (
    <div class="card ru-card ru-ans">
      {top}
      {!letter && english}
      {!letter && soundTop}
      {letter ? letterBody('Play again') : wordBody('Play again')}
      {noAudio}
      {note}
            <p class="muted ru-help">{pr ? PRACTICE_LINE : 'Compare with what you said. Missed cards come back today, Got it cards come back later.'}</p>
      <div class="ru-act"><div class="ru-keys">{/* no drill here (letter, mic off, daily limit): self-grade, or the card could never pass (review-gate P1) */}
        <button class="key" type="button" disabled={p.busy} onClick={() => p.onGrade(c.id, 'again')}>Missed</button>
        <button class="key go" type="button" disabled={p.busy} onClick={() => p.onGrade(c.id, 'good')}>Got it</button>
      </div></div>
      {later}
    </div>
  )
}

// Still parked: a date in the past means the card is back in the queues.
const parkedUntil = (r: RuSeen | undefined, now: number) => (r?.laterUntil && Date.parse(r.laterUntil) > now ? r.laterUntil : null)

/** The line at the top of the card after "Too hard" or Undo. The date comes from the seen list, reloaded after every tap. */
function parkedLine(p: Props) {
  if (p.removed) return <p class="muted ru-help ru-parked" role="status">Removed. A new card will come later. <button class="ru-new" type="button" disabled={p.busy} onClick={p.onUndoWrong}>Undo</button></p>
  const k = p.parked
  if (!k) return null
  const until = parkedUntil(p.seen?.find((r) => r.id === k.id), p.now ?? Date.now())
  if (!k.back && !until) return null
  return <p class="muted ru-help ru-parked" role="status"><span lang={pageLang().code}>{k.ru}</span> ({k.en}) {k.back ? 'is back in your cards.' : <>is back on {backOn(until!)}. <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onUndo?.(k.id)}>Undo</button></>}</p>
}

/** The end of a reminder round. With no round at all (of 0) there is nothing to call done. */
function roundEnd(p: Props, s: RuState, r: Round & { more?: boolean }) {
  const another = r.more || s.practice.count > 0
  const n = s.progress.due + s.progress.newLeft
  return <>
    <p class="ru-big">{r.of === 0 ? 'Nothing else due.' : 'Done for now.'}</p>
    {r.of > 0 && <p>{r.more ? `${n} more cards · about ${progressMinutes(s.progress)} min` : 'Nothing else due.'}</p>}
    {r.kind === 'practice' && <p>That was practice. Your review dates stay the same.</p>}
    {another && <div class="ru-act"><button class="key go" type="button" disabled={p.busy} onClick={p.onAnother}>Another 2 min</button></div>}
    {another && !r.more && <p class="muted ru-help">{PRACTICE_ONLY}</p>}
    {r.more && <button class="ru-new" type="button" disabled={p.busy} onClick={p.onFinish}>Finish all now</button>}
  </>
}

// Pure view so it can be rendered without hooks: the card below owns the fetching.
export function RussianView(p: Props) {
  const s = p.state
  setPageLang(s?.language)
  const made = !!p.tips && pageLang().code !== 'ru'
  const running = s?.next ? p.round ?? null : null
  const main = !s ? (
    p.error ? <><p class="notice">Couldn't load your cards. Try again.</p><button class="key" type="button" onClick={p.onRetry}>Try again</button></> : <p class="muted">Loading your cards...</p>
  ) : s.deck === 0 ? (
    <p class="muted">{pageLang().code === 'ru' ? 'No Russian cards yet. A Russian speaker is checking the voice first. You get a Hub message when cards are ready.' : pageLang().code ? `No ${pageLang().spoken} cards yet.` : 'No cards yet. Pick a language first.'}</p>
  ) : s.next ? (
    <Body key={`${s.next.card.id}-${s.next.mode}-${p.shown}`} {...p} card={s.next.card} mode={s.next.mode} />
  ) : (
    <div class="card ru-card">
      {parkedLine(p)}
      {p.round?.reminder ? roundEnd(p, s, p.round) : <>
      <p class="ru-big">{p.round ? 'Practice done.' : 'Done for today.'}</p>
      <p>{s.progress.doneToday === 0 ? 'New cards come tomorrow.' : `${s.progress.doneToday} cards today. More tomorrow.`}</p>
      {!p.round && s.practice.count > 0 && <>
        <div class="ru-act"><button class="key go" type="button" disabled={p.busy} onClick={p.onPractice}>Practise {Math.min(s.practice.count, ROUND)} cards (about 2 min)</button></div>
        <p class="muted ru-help">Extra practice with this week's cards. Your review dates stay the same.</p>
      </>}
      {p.round && s.practice.count > 0 && <div class="ru-act"><button class="key go" type="button" disabled={p.busy} onClick={p.onPractice}>Practise again</button></div>}
      {!p.round && s.practice.count === 0 && s.practice.recent && <p class="muted ru-help">Practice opens after your next card.</p>}
      </>}
      {made && !p.round && <p>Open this tile tomorrow. It takes about 5 minutes.</p>}
      {made && p.alerts === false ? <>
        <p class="muted ru-help">Reminders reach your phone once Phone alerts are on.</p>
        {!p.setup ? <button class="ru-new" type="button" onClick={() => p.onSetup?.(true)}>Set up Phone alerts</button> : <>
          <ol class="learn-steps"><li>On the next page, switch Phone alerts on.</li><li>Your phone asks if Brixo may send notifications. Tap Allow.</li><li>Press Back to come back to your lessons.</li></ol>
          <p class="muted ru-help">Reminders are then on. If you tapped Don't allow: phone Settings, Apps, Brixo, Notifications, switch on.</p>
          {typeof window !== 'undefined' && window.HubDesk?.openTool && <button class="key go" type="button" onClick={() => window.HubDesk!.openTool!('alerts')}>Open Phone alerts</button>}
          <button class="ru-new" type="button" onClick={() => p.onSetup?.(false)}>Not now</button>
        </>}
      </> : <>
        <p class="muted ru-help">{s.nudge === 'on' ? 'Practice reminders are on: 20 min, 1 h and 3 h after your last card, never after 21:00.' : 'Practice reminders are off.'}</p>
        <button class="ru-new" type="button" disabled={p.busy} onClick={() => p.onNudge?.(s.nudge !== 'on')}>{s.nudge === 'on' ? 'Turn off practice reminders' : 'Turn on practice reminders'}</button>
      </>}
    </div>
  )
  const n = p.seen?.length ?? 0
  return (
    <div class="ru">
      {s && s.deck > 0 && <p class="ru-top">{running ? roundLine(running) : progressLine(s.progress)}</p>}
      {running?.kind === 'practice' && <p class="muted ru-help">{PRACTICE_ONLY}</p>}
      {p.consent && <div class="card ru-card">
        <p>To check how you say it, I need the microphone. I listen only while the button is on. Tap OK, then Allow, then say it.</p>
        <button class="key go" type="button" onClick={() => p.onConsent?.(true)}>OK</button>
        <button class="ru-new" type="button" onClick={() => p.onConsent?.(false)}>Not now</button>
      </div>}
      {main}
      {p.onChat && <>
        {s && !s.next && !p.round && <p class="muted ru-help">Extra: a quick chat?</p>}{/* only under "Done for today." */}
        <button class="ru-new" type="button" disabled={p.busy} onClick={p.onChat}>{CHAT_KEY}</button>
      </>}
      {running?.kind === 'due' && <button class="ru-new" type="button" disabled={p.busy} onClick={p.onFinish}>Finish all now</button>}
      {p.failed && <p class="notice err" role="status">That didn't save. Tap again.</p>}
      {s && s.deck > 0 && (p.seenFailed ? <p class="muted">Couldn't load the list.</p> : n > 0 && (
        <details class="ru-seen">
          <summary>Cards you've seen ({n})</summary>
          {p.seen!.map((r) => {
            const until = parkedUntil(r, p.now ?? Date.now())
            return (
              <div class="ru-row" key={r.id}>
                <div><span class="ru-ru">{r.ru}</span> <span class="muted">{r.en}</span><div class="muted">{r.good} of {r.total} · {until ? `Back on ${backOn(until)}` : dueText(r.dueAt, p.now ?? Date.now())}</div></div>
                {until && <button class="key-sm" type="button" onClick={() => p.onBringBack?.(r.id)}>Bring back</button>}
                <button class="key-sm" type="button" onClick={() => p.onHide(r.id)}>Hide</button>
              </div>
            )
          })}
        </details>
      ))}
      <details class="ru-seen ru-about">
        <summary>About this drill</summary>
        {s && s.deck > 0 && <>{pageLang().code === 'ru' && <p class="muted">The accent mark (´) shows the vowel to stress.</p>}<p class="muted">Capitals in "sounds like" are the loud part.</p><p class="muted">The mic only checks what you say. Nothing is kept.</p></>}
        <p class="muted">Your watch buzzes at 10:30, 14:30 and 19:30 only when a card is due.</p>
        {s && <p class="ru-credit">{s.credit}</p>}
      </details>
    </div>
  )
}

let micOff = false // /check answered 503: the mic check is off, so every card is plain until the page reloads
const drillKey = () => 'ru-drill-' + londonDay()
const readDrilled = () => { try { return drilledIds(localStorage.getItem(drillKey())) } catch { return [] } }
type DS = { listening: boolean; checking: boolean; missed: boolean; revealed: boolean; blocked: boolean; mic: 'idle' | 'rec' | 'checking'; left: number; msg: string | null; words: RuWord[] | null; stage: 'start' | 'build' | 'row'; steps: number[]; si: number; stepWords: RuWord[] | null; misses: number; passed: boolean; dots: number; resets: number; grade: 'good' | 'again' | null; flipped: boolean; plain: boolean; note: string | null }
const DS0: DS = { listening: false, checking: false, missed: false, revealed: false, blocked: false, mic: 'idle', left: 6, msg: null, words: null, stage: 'start', steps: [], si: 0, stepWords: null, misses: 0, passed: false, dots: 0, resets: 0, grade: null, flipped: false, plain: false, note: null }

export const resetMicOff = () => { micOff = false }
const MIC_OK = 'learn-mic-ok'
const micAsked = () => { try { return !!localStorage.getItem(MIC_OK) } catch { return true } }

export function RussianCard(props: { tips?: boolean; silent?: boolean; alerts?: boolean } = {}) {
  const [state, setState] = useState<RuState | null>(null)
  const [error, setError] = useState(false)
  const [shown, setShown] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [storyFailed, setStoryFailed] = useState(false)
  const renew = useRef<{ id: number; before: string | null } | null>(null)
  const [seen, setSeen] = useState<RuSeen[] | null>(null)
  const [seenFailed, setSeenFailed] = useState(false)
  const [scripts, setScripts] = useState<RuChatScript[]>([])
  const [chat, setChat] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const [d, setD] = useState<DS>(DS0)
  const [round, setRound] = useState<Round | null>(() => readRound()) // up to ROUND cards: due ones are graded as usual, practice ones never touch the schedule
  const [parked, setParked] = useState<Parked | null>(null) // lasts until the next card action
  const [dk, setDk] = useState(0) // bumps after each card is answered, so the drill resets even when the same card comes back
  const [removed, setRemoved] = useState<number | null>(null) // the card just called wrong; lasts until the next card action
  const [setup, setSetup] = useState(false)
  const [consent, setConsent] = useState(false)
  const dref = useRef(d); dref.current = d
  // The ref changes at once: a queued result can arrive before the next render.
  const put = (x: DS) => { dref.current = x; setD(x) }
  const listenRef = useRef<ReturnType<typeof listen> | null>(null)
  const queueRef = useRef<ReturnType<typeof tryQueue<Try>> | null>(null)
  const holdUntil = useRef(0)
  const lastMiss = useRef<{ before: DS; r: { heard: string; words: RuWord[] } } | null>(null)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const stRef = useRef<RuState | null>(null)
  const recRef = useRef<ReturnType<typeof record> | null>(null)
  const tick = useRef(0), flash = useRef(0), busyRef = useRef(false), heardRef = useRef('')
  const loadChat = () => api.russianChat().then((r) => setScripts(r.scripts)).catch(() => {}) // no chat key when it cannot load
  const loadSeen = () => api.russianCards().then((r) => { setSeen(r); setSeenFailed(false) }).catch(() => setSeenFailed(true))
  // The reminder's round starts in the same render as the first cards, so the progress line never shows first.
  const remind = useRef(takeReminderRound()) // taken once at mount: a failed load never leaves it for a later plain open (review P3)
  const arrive = (s: RuState) => { setState(s); if (remind.current) { remind.current = false; setRound(startReminderRound(s)) } }
  const load = () => { setError(false); api.russian().then(arrive).catch(() => setError(true)); void loadSeen(); void loadChat() }
  useEffect(load, [])
  const act = async (fn: () => Promise<RuState>, leaves?: number) => { // leaves = the id of the card this tap takes out of the round
    if (busyRef.current) return
    busyRef.current = true
    setBusy(true); setFailed(false); setStoryFailed(false); setParked(null); setRemoved(null); renew.current = null
    try { const s = await fn(); setState(s); if (leaves !== undefined) setRound((r) => r && countCard(r, leaves)); setShown(false); setDk((k) => k + 1); void loadSeen(); void loadChat() } catch (e) {
      if (e instanceof ApiError && e.status === 409) { setDk((k) => k + 1); load() } // an old card: another surface already did it
      else setFailed(true)
    } finally { busyRef.current = false; setBusy(false) }
  }
  const quiet = () => { audioRef.current?.pause(); audioRef.current = null }
  const play = (id: number, rate = 1, auto = false) => { if (listenRef.current) { if (auto) return; endMic() } /* card audio would count as a try (review-gate P2) */ quiet(); const a = new Audio('/api/russian/audio/' + id); a.playbackRate = rate; a.preservesPitch = true; audioRef.current = a; void a.play().catch(() => {}) }
  // In a practice round the practice card stands in for the due card; once any round is over nothing is shown but its end screen.
  const running = !!state && !!round && roundRunning(round, state)
  const inPractice = running && round!.kind === 'practice'
  const view: RuState | null = state && round ? { ...state, next: !running ? null : round.kind === 'due' ? state.next : { mode: 'test', card: state.practice.card! } } : state
  const rref = useRef(round); rref.current = round
  const hadNext = useRef(false)
  useEffect(() => { if (hadNext.current && state && !state.next) sfx('ru-done'); hadNext.current = !!state?.next }, [state?.next]) // the last card of the session is done
  useEffect(() => { if (round && !round.reminder && !running && state?.next) setRound(null) }, [round, running, state?.next]) // a finished round from the done screen never hides cards that are due
  useEffect(() => { if (state) writeRound(round?.reminder && running ? round : null) }, [round, running, !!state])
  stRef.current = view
  // ---- the say-it drill (plan ru-say-drill-2026-11-25) ----
  const cur0 = view?.next ?? null
  const supported = micSupported()
  const ids = readDrilled()
  const capped = !inPractice && !!cur0 && !ids.includes(cur0.card.id) && ids.length >= DRILL_PER_DAY
  const eligible = !!cur0 && cur0.card.kind !== 'letter'
  const on = eligible && supported && !micOff && !capped && !d.plain
  const dnote = !eligible || on ? null : capped ? dailyNote(DRILL_PER_DAY) : d.blocked ? MIC_BLOCKED(cur0!.mode === 'intro', shown) : d.note ?? (!supported || micOff ? MIC_OFF : null)
  // Releases the hands-free mic. Finished tries still get checked: a stop is not a miss.
  const endMic = (msg?: string) => { listenRef.current?.stop(); listenRef.current = null; if (dref.current.listening || msg) put({ ...dref.current, listening: false, msg: msg ?? dref.current.msg }) }
  // Leaving the drill: the mic is released and unchecked tries are dropped.
  const stop = () => { clearInterval(tick.current); clearTimeout(flash.current); recRef.current?.cancel(); recRef.current = null; queueRef.current?.clear(); endMic(); lastMiss.current = null; holdUntil.current = 0; if (dref.current.mic !== 'idle' || dref.current.checking) put({ ...dref.current, mic: 'idle', checking: false }) } // a failed save keeps this card: the mic key must work again
  useEffect(() => { stop(); heardRef.current = ''; put(DS0); return stop }, [cur0?.card.id, cur0?.mode, dk])
  useEffect(() => {
    const hide = () => { if (document.visibilityState === 'hidden') endMic() }
    document.addEventListener('visibilitychange', hide)
    return () => document.removeEventListener('visibilitychange', hide)
  }, [])
  // Apply the stored grade (test) or the intro tap: the same call the old Next / Missed / Got it make.
  const nextCard = () => {
    const n = stRef.current?.next
    if (!n || busyRef.current) return
    stop()
    const g = dref.current.grade
    if (rref.current?.kind === 'practice') { if (g) void act(() => api.russianPractice(n.card.id, g, heardRef.current || undefined), n.card.id) }
    else if (n.mode === 'intro') void act(() => api.russianIntro(n.card.id))
    else if (g) void act(() => api.russianReview(n.card.id, g, heardRef.current || undefined, dref.current.dots >= DOTS), n.card.id)
  }
  const advance = () => { const x = dref.current; put(x.si + 1 < x.steps.length ? { ...x, si: x.si + 1, stepWords: null, misses: 0, passed: false, missed: false, msg: null } : { ...x, stage: 'row', dots: 0, stepWords: null, passed: false, missed: false, msg: null }) }
  const handle = (r: { heard: string; words: RuWord[] }, n: NonNullable<RuState['next']>, hands = false) => {
    if (!r.words.length) return put({ ...dref.current, mic: 'idle', msg: hands ? DIDNT_HANDS : DIDNT, missed: false })
    const before = dref.current
    const right = passes(r.words)
    sfx(!right ? 'ru-miss' : before.stage === 'row' && before.dots + 1 >= DOTS ? 'ru-row' : 'ru-right') // game sounds (Robin 11-27); muted by the Character sheet switch and quiet hours
    const x = { ...before, mic: 'idle' as const, msg: null, flipped: false, missed: !right }
    if (!right) { lastMiss.current = { before, r }; if (hands) holdUntil.current = Date.now() + MISS_HOLD }
    const done = () => { endMic(); queueRef.current?.clear(); put({ ...dref.current, checking: false }); flash.current = window.setTimeout(nextCard, 600) }
    if (x.stage === 'start') {
      if (rref.current?.kind !== 'practice') try { localStorage.setItem(drillKey(), JSON.stringify([...new Set([...readDrilled(), n.card.id])])) } catch { /* private mode: no limit counted */ }
      if (!x.revealed) heardRef.current = r.heard // after Show answer the review is the plain Missed one
      play(n.card.id, 1, true)
      const build = false // Robin 11-26: always the whole phrase; the last-word-first build-up read as 'words out of order' (log: 14 failed parts in a row)
      const dots = hands && right ? 1 : 0 // hands-free: every right try of the whole phrase fills a dot
      return put({ ...x, msg: dots ? SAY_AGAIN : null, words: r.words, stage: build ? 'build' : 'row', steps: stepsFor(r.words.length), si: 0, stepWords: null, misses: 0, passed: false, dots, resets: 0, grade: x.revealed ? 'again' : n.mode === 'test' ? gradeOf(r.words) : null })
    }
    if (x.stage === 'build') {
      if (right) { put({ ...x, stepWords: r.words, passed: true }); clearTimeout(flash.current); flash.current = window.setTimeout(advance, 1000); return }
      return put({ ...x, stepWords: r.words, misses: x.misses + 1 })
    }
    if (right) {
      const dots = x.dots + 1
      put({ ...x, msg: hands && dots < DOTS ? SAY_AGAIN : null, words: r.words, dots })
      if (dots >= DOTS) done()
    } else put({ ...x, words: r.words, resets: x.resets + 1 }) // a miss adds no dot and keeps the ones made: one mishear in 5 tries wiped the row (Robin 11-26)
  }
  // One finished try: checked in order, applied only while its card and step are still the current ones.
  const stepFrom = () => (dref.current.stage === 'build' ? dref.current.steps[dref.current.si] : 0)
  const checkTry = async (t: Try, live: () => boolean) => {
    const current = () => { const n = stRef.current?.next; return live() && n && n.card.id === t.id && stepFrom() === t.from && !dref.current.passed && dref.current.dots < DOTS ? n : null }
    put({ ...dref.current, checking: true })
    try {
      const a = await t.clip
      if (!live()) return
      const r = await api.russianCheck(t.id, a.mime, a.base64, t.from)
      const wait = holdUntil.current - Date.now()
      if (wait > 0) await new Promise((res) => setTimeout(res, wait))
      const n = current()
      if (n) handle(r, n, true)
    } catch (e) {
      if (!live()) return
      queueRef.current?.clear()
      endMic()
      if (e instanceof ApiError && e.status === 503) { micOff = true; put({ ...dref.current, checking: false, plain: true, note: MIC_OFF }) }
      else put({ ...dref.current, checking: false, msg: CHECK_FAILED }) // clear() made live() false, so finally skips (review-gate P3)
    } finally { if (live()) put({ ...dref.current, checking: false }) }
  }
  const handsTap = async (n: NonNullable<RuState['next']>) => {
    if (listenRef.current) return endMic()
    if (busyRef.current) return
    setParked(null)
    quiet() // card audio never plays into the open mic
    queueRef.current ??= tryQueue<Try>((t, live) => checkTryRef.current(t, live))
    const s = listen({
      onTry: (clip) => { if (listenRef.current === s) queueRef.current!.push({ id: n.card.id, from: stepFrom(), clip }) },
      onQuiet: () => { if (listenRef.current === s) endMic(QUIET_STOP) },
      onError: () => { if (listenRef.current === s) { queueRef.current?.clear(); endMic(CHECK_FAILED); put({ ...dref.current, checking: false }) } },
    })
    listenRef.current = s
    try { await s.ready } catch { if (listenRef.current === s) { listenRef.current = null; put({ ...dref.current, plain: true, blocked: true }) } return }
    if (listenRef.current === s) put({ ...dref.current, listening: true, msg: null })
  }
  const checkTryRef = useRef(checkTry); checkTryRef.current = checkTry
  const stopCheck = async () => {
    const rec = recRef.current, n = stRef.current?.next
    if (!rec || !n || dref.current.mic !== 'rec') return
    clearInterval(tick.current)
    put({ ...dref.current, mic: 'checking' })
    const from = stepFrom()
    try {
      const a = await rec.stop()
      if (recRef.current !== rec) return // he left the drill while it was recording: nothing is sent
      const r = await api.russianCheck(n.card.id, a.mime, a.base64, from)
      if (recRef.current === rec) handle(r, n)
    } catch (e) {
      if (recRef.current !== rec) return
      if (e instanceof ApiError && e.status === 503) { micOff = true; put({ ...dref.current, mic: 'idle', plain: true, note: MIC_OFF }) }
      else put({ ...dref.current, mic: 'idle', msg: CHECK_FAILED })
    }
  }
  const hands = listenSupported()
  const micTap = async () => {
    const x = dref.current
    if (props.tips && (seen?.length ?? 0) < 3 && !x.listening && !micAsked()) return setConsent(true) // said once, before the phone asks
    if (hands) return view?.next ? void handsTap(view.next) : undefined
    if (x.mic === 'rec') return void stopCheck()
    if (x.mic !== 'idle' || x.passed || busyRef.current) return
    setParked(null)
    quiet()
    const rec = record(6000)
    recRef.current = rec
    try { await rec.ready } catch { if (recRef.current === rec) { recRef.current = null; put({ ...dref.current, plain: true, blocked: true }) } return }
    if (recRef.current !== rec) return
    put({ ...dref.current, mic: 'rec', left: 6, msg: null })
    tick.current = window.setInterval(() => {
      const left = Math.max(0, dref.current.left - 1)
      put({ ...dref.current, left })
      if (left === 0) void stopCheck()
    }, 1000)
  }
  const slow = () => { const n = view?.next; if (n) play(n.card.id, 0.7) }
  // "It heard me wrong". After Show answer it only replays that miss as a right try; the grade stays Missed.
  const flip = () => {
    if (!dref.current.revealed) return put({ ...dref.current, grade: 'good', flipped: true, msg: null })
    const m = lastMiss.current, n = stRef.current?.next
    if (!m || !n) return
    lastMiss.current = null; holdUntil.current = 0
    put({ ...m.before, listening: dref.current.listening, checking: dref.current.checking })
    handle({ heard: m.r.heard, words: m.r.words.map((w) => (w.state === 'miss' ? { ...w, state: 'ok' as const } : w)) }, n, hands)
  }
  const stepUi = (() => {
    if (d.stage !== 'build' || !d.words) return null
    const from = d.steps[d.si] ?? 0
    const base = d.words.slice(from)
    const words: DrillWord[] = d.stepWords ? d.stepWords.map((w) => ({ ...w })) : base.map((w) => ({ text: w.text, sounds: w.sounds, state: null }))
    return { n: d.si + 1, of: d.steps.length, words, misses: d.misses, passed: d.passed }
  })()
  const drill: DrillUi | undefined = !eligible ? undefined : {
    on, note: dnote, mic: d.mic, left: d.left, msg: d.msg, words: d.words, stage: d.stage, step: stepUi, dots: d.dots, resets: d.resets, grade: d.grade, flipped: d.flipped, count: ids.length, limit: DRILL_PER_DAY, practice: inPractice ? { n: round!.done + 1, of: round!.of } : null,
    hands, listening: d.listening, checking: d.checking, missed: d.missed, revealed: d.revealed,
    onMic: () => void micTap(), onSlow: slow, onFlip: flip, onMove: () => { clearTimeout(flash.current); advance() },
    onEnough: nextCard, onNext: nextCard,
  }
  const h = {
    onRetry: load,
    // Show answer = Missed (sent when the card leaves), then the say-it drill. The mic waits for a tap.
    onShow: () => { stop(); setParked(null); const x = dref.current; put({ ...DS0, plain: x.plain, note: x.note, blocked: x.blocked, revealed: true, grade: 'again' }); setShown(true); if (view?.next) play(view.next.card.id) },
    onPlay: (id: number) => play(id),
    onNext: (id: number) => { stop(); void act(() => api.russianIntro(id)) },
    onGrade: (id: number, g: 'good' | 'again') => { stop(); void act(() => (rref.current?.kind === 'practice' ? api.russianPractice(id, g) : api.russianReview(id, g)), id) },
    onPractice: () => { stop(); setRound({ kind: 'practice', reminder: false, of: Math.min(state?.practice.count ?? 0, ROUND), done: 0 }) },
    onAnother: () => { stop(); setParked(null); if (state) setRound(startReminderRound(state)) },
    onFinish: () => setRound(null),
    onChat: scripts.length && hands ? () => { stop(); quiet(); setChat(true) } : undefined, // the drill's mic and sound stop; the card stays as he left it (hands: chat has no record() fallback)
    onNudge: (on: boolean) => { void api.russianNudge(on).then(setState).catch(() => setFailed(true)) },
    onHide: (id: number) => { stop(); void act(() => api.russianHide(id)) },
    // In a round the parked card counts as one of the round's cards; Undo leaves the count alone.
    onLater: (id: number) => {
      const card = view?.next?.card
      if (!card || card.id !== id) return
      stop()
      void act(async () => { const s = await api.russianLater(id); setParked({ id, ru: card.ru, en: card.en, back: false }); return s }, id)
    },
    onUndo: (id: number) => { const k = parked; if (!k) return; stop(); void act(async () => { try { const s = await api.russianLater(id, true); setParked({ ...k, back: true }); return s } catch (e) { setParked(k); throw e } }) }, // a failed Undo keeps its link to tap again
    onBringBack: (id: number) => { stop(); void act(() => api.russianLater(id, true)) },
    onNewPicture: (id: number) => {
      if (view?.next?.card.id !== id) return
      setStoryFailed(false); setFailed(false)
      void api.russianPicture(id).then(setState).catch(() => setFailed(true)) // not `act`: that flips the card back to its front
    },
    onNewStory: (id: number) => {
      const card = view?.next?.card
      if (!card || card.id !== id) return
      const before = card.mem?.story ?? null
      setStoryFailed(false)
      // Not `act`: that flips the card back to its front.
      void api.russianStory(id).then((s) => { renew.current = { id, before }; setState(s) }).catch(() => setStoryFailed(true))
    },
  }
  // Poll while the shown card is being made (4 s) or has a story but no picture yet (30 s); stops when the card changes.
  const cur = view?.next ?? null
  const wait = !cur ? null : cur.card.memBusy !== null || cur.card.mem?.picState === 'checking' ? 4000 : cur.card.mem && !cur.card.mem.pic ? 30_000 : null
  useEffect(() => {
    if (!cur || wait === null) return
    const id = cur.card.id, mode = cur.mode
    // setState checks the CURRENT card: a late reply never brings back a card Robin already answered.
    const t = setInterval(() => { api.russian().then((s) => { if (s.next?.card.id === id && s.next.mode === mode) setState((prev) => (prev?.next?.card.id === id && prev.next.mode === mode ? s : prev)) }).catch(() => {}) }, wait)
    return () => clearInterval(t)
  }, [cur?.card.id, cur?.mode, wait])
  useEffect(() => {
    const r = renew.current
    if (!r || !cur || cur.card.id !== r.id) return
    const o = renewOutcome(r.before, cur.card)
    if (o === 'wait') return
    renew.current = null
    if (o === 'failed') setStoryFailed(true)
  }, [cur?.card.id, cur?.card.memBusy, cur?.card.mem?.story])
  // Focus the main key after each change.
  useEffect(() => {
    // Keyboard focus only where there is a mouse/keyboard: on a touch phone it just draws a ring round the key.
    if (matchMedia('(hover: hover)').matches) root.current?.querySelector<HTMLElement>('.ru-card .key.go')?.focus({ preventScroll: true })
    // Answer side and the drill: bring the card to the top so the key and dots are on screen.
    if (shown || d.words || d.listening) root.current?.querySelector('.ru-ans')?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  }, [cur0?.card.id, cur0?.mode, shown, !!d.words, d.listening])
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA')) return
      if (t && t.tagName === 'SUMMARY' && (e.key === 'Enter' || e.key === ' ')) return // Show story opens itself
      if (t && t.tagName === 'BUTTON' && !t.classList.contains('go') && (e.key === 'Enter' || e.key === ' ')) return // a focused Play, New story or Hide key takes Enter and Space itself
      if (document.querySelector('.scrim, .chat, .talk, .ru-chatx')) return
      const n = stRef.current?.next
      if (!n || busy) return
      const press = (label: string) => { const b = [...(root.current?.querySelectorAll<HTMLButtonElement>('.ru-card button') ?? [])].find((x) => x.textContent === label); b?.click() }
      const micKey = root.current?.querySelector<HTMLButtonElement>('.ru-primary')
      const primary = n.mode === 'intro' ? 'Next' : shown ? null : 'Show answer'
      if ((e.key === 'Enter' || e.key === ' ') && micKey) { e.preventDefault(); micKey.click() }
      else if ((e.key === 'Enter' || e.key === ' ') && primary) { e.preventDefault(); press(primary) }
      else if (n.mode === 'test' && shown && (e.key === '1' || e.key === 'ArrowLeft')) press('Missed')
      else if (n.mode === 'test' && shown && (e.key === '2' || e.key === 'ArrowRight')) press('Got it')
      else if (e.key === 'p') root.current?.querySelector<HTMLButtonElement>('.ru-play')?.click()
    }
    window.addEventListener('keydown', on)
    return () => window.removeEventListener('keydown', on)
  }, [state, shown, busy])
  return <div ref={root}>{chat ? <RussianChat scripts={scripts} onBack={() => setChat(false)} /> : <RussianView drill={drill} round={round && { ...round, more: !!state?.next }} state={view} error={error} shown={shown} busy={busy} failed={failed} storyFailed={storyFailed} parked={parked} seen={seen} seenFailed={seenFailed} {...h}
    tips={props.tips} silent={props.silent} alerts={props.alerts} removed={removed !== null} setup={setup} onSetup={setSetup} consent={consent}
    onConsent={(ok) => {
      setConsent(false)
      try { localStorage.setItem(MIC_OK, '1') } catch { /* private mode: asked again */ }
      if (!ok) return put({ ...dref.current, plain: true })
      const n = stRef.current?.next
      if (n && hands) void handsTap(n)
    }}
    onWrong={state?.language && state.language.code !== 'ru' ? (id) => { if (!view?.next) return; stop(); void act(() => api.russianHide(id, { wrong: true }), id).then(() => setRemoved(id)) } : undefined}
    onUndoWrong={() => { const id = removed; if (id !== null) void act(() => api.russianHide(id, { undo: true })) }} />}</div>
}
