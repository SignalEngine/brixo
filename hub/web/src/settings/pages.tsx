// The pages behind a row: his voice, mood lines, what he remembers, sender rules.
import { useEffect, useRef, useState } from 'preact/hooks'
import { ApiError, api, type MoodLine } from '../api'
import { botName } from '../botName'
import { NO_RULES, NO_WATCH, ruleRow, watchRow } from '../mailView'
import { NO_MEMORY, forgetLabel, type MemoryFact } from '../memoryView'
import { moodRatingLabel, toggleMoodRating, type MoodRating } from '../moodLinesView'
import type { MailWatch, SenderRule, VoiceOption } from '../types'
import { Field } from '../ui/Fields'
import { optionLabel, playLabel } from '../voiceView'
import type { RowState } from './saver'

export type Voices = { current: string; voices: VoiceOption[] }

// `tries` on the pages below goes up with the offline banner's Try again, so they read again too.
// Pick one of his ElevenLabs voices and hear a sample. Choosing saves nothing: "Use this voice" does. One Audio element: a new sample stops the last.
export function VoicePage(p: { data: Voices | null; failedLoad: boolean; current: string; state?: RowState; onUse: (id: string) => void; onRetry: () => void; onReload: () => void }) {
  const [pick, setPick] = useState<string | null>(null)
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [making, setMaking] = useState(false) // a new voice's first sample takes a few seconds to generate
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => () => audio.current?.pause(), [])
  if (p.failedLoad) return (
    <div class="set-body">
      <p class="set-note" role="alert">Couldn't load the voices.</p>
      <button class="set-again" type="button" onClick={p.onReload}>Try again</button>
    </div>
  )
  if (!p.data) return <p class="set-note">Loading…</p>
  const sel = pick ?? p.current
  const chosen = p.data.voices.find((v) => v.id === sel)
  const play = () => {
    const a = audio.current ?? (audio.current = new Audio())
    if (playing) { a.pause(); setPlaying(false); return }
    if (!chosen) return
    a.src = `/api/voices/${encodeURIComponent(chosen.id)}/sample`
    a.onended = () => setPlaying(false)
    a.onerror = () => { setPlaying(false); setMaking(false); setFailed(true) }
    setFailed(false)
    setMaking(true)
    void a.play().then(() => { setMaking(false); setPlaying(true) }, (e) => { setMaking(false); setPlaying(false); if (e?.name !== 'AbortError') setFailed(true) }) // a cancelled load isn't a failure
  }
  const s = p.state
  return (
    <div class="set-body">
      <Field label="Voice" hint="Play uses the real voice engine, with the same line for every voice">
        <div class="row two">
          <select value={sel} onChange={(e) => { if (audio.current) { audio.current.onerror = null; audio.current.pause() } setPlaying(false); setMaking(false); setFailed(false); setPick(e.currentTarget.value) }}>
            {!chosen && <option value={sel}>Current voice</option>}
            {p.data.voices.map((v) => <option key={v.id} value={v.id}>{optionLabel(v)}</option>)}
          </select>
          <button class="key" type="button" disabled={(!chosen && !playing) || making} aria-label={playLabel(chosen, playing)} onClick={play}>{making ? 'Making…' : playing ? 'Stop' : 'Play'}</button>
        </div>
        {failed && <small role="alert">Couldn't play that sample.</small>}
      </Field>
      {chosen && sel !== p.current && <button class="key go" type="button" onClick={() => p.onUse(sel)}>Use this voice</button>}
      {s?.state === 'saved' && <span class="set-saved" role="status">Saved</span>}
      {s?.state === 'saving' && s.slow && <span class="set-hint" role="status">Saving…</span>}
      {s?.state === 'failed' && <span class="set-bad" role="alert">{s.text}</span>}
      {s?.state === 'failed' && s.retry && <button class="set-again" type="button" onClick={p.onRetry}>Try again</button>}
    </div>
  )
}

export function MoodPage(p: { tries: number }) {
  const [lines, setLines] = useState<MoodLine[] | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const ref = useRef<MoodLine[] | null>(null) // the latest rows, so two quick taps toggle from the real current rating
  ref.current = lines
  useEffect(() => { setErr(null); api.moodLines().then(setLines).catch(() => setErr("Couldn't load Brixo's mood lines.")) }, [p.tries])
  const rate = async (line: MoodLine, selected: Exclude<MoodRating, null>) => {
    const old = ref.current?.find((row) => row.id === line.id)?.rating ?? line.rating
    const rating = toggleMoodRating(old, selected)
    setErr(null)
    ref.current = ref.current?.map((row) => row.id === line.id ? { ...row, rating } : row) ?? null
    setLines(ref.current)
    try { await api.rateMoodLine(line.id, rating) }
    catch (x) {
      setLines((rows) => rows?.map((row) => row.id === line.id ? { ...row, rating: old } : row) ?? null)
      setErr(x instanceof ApiError && x.detail ? x.detail : "Couldn't save that rating.")
    }
  }
  return (
    <div class="set-body">
      <p class="set-note">Tap 👍 to teach him more like it, 👎 to steer him away from it.</p>
      {err && <p class="notice" role="alert">{err}</p>}
      {lines?.length === 0 && <p class="set-note">No mood lines yet. Put Brixo in a mood and talk to him.</p>}
      {lines?.map((line) => (
        <div class="row two" key={line.id}>
          <span class="grow"><small>{line.mood}</small><br />{line.text}</span>
          <div class="segc">
            <button type="button" aria-pressed={line.rating === 'up'} aria-label={moodRatingLabel('up', line.text)} onClick={() => void rate(line, 'up')}>👍</button>
            <button type="button" aria-pressed={line.rating === 'down'} aria-label={moodRatingLabel('down', line.text)} onClick={() => void rate(line, 'down')}>👎</button>
          </div>
        </div>
      ))}
    </div>
  )
}

// Facts she keeps: he said "remember that…", or tapped Remember on a fact she offered. Here he can see and delete them.
export function MemoryPage(p: { tries: number }) {
  const [facts, setFacts] = useState<MemoryFact[] | null>(null)
  const [err, setErr] = useState<string>()
  useEffect(() => { setErr(undefined); api.memory().then(setFacts).catch(() => setErr(`Couldn't load what ${botName()} remembers.`)) }, [p.tries])
  const forget = async (id: number) => {
    try { await api.forgetMemory(id); setFacts((f) => (f ?? []).filter((x) => x.id !== id)) } catch { setErr("Couldn't delete that.") }
  }
  return (
    <div class="set-body">
      {err && <p class="notice err" role="alert">{err}</p>}
      {facts && !facts.length && <p class="set-note">{NO_MEMORY}</p>}
      {facts?.map((f) => (
        <div class="row two" key={f.id}>
          <span class="grow">{f.text}</span>
          <button class="key" type="button" aria-label={forgetLabel(f.text)} onClick={() => void forget(f.id)}>Delete</button>
        </div>
      ))}
    </div>
  )
}

export function SendersPage(p: { tries: number }) {
  const [rules, setRules] = useState<SenderRule[] | null>(null)
  const [err, setErr] = useState<string>()
  useEffect(() => { setErr(undefined); api.mailRules().then(setRules).catch(() => setErr("Couldn't load the rules.")) }, [p.tries])
  const remove = async (sender: string) => {
    try { await api.removeMailRule(sender); setRules((r) => (r ?? []).filter((x) => x.sender !== sender)) } catch { setErr("Couldn't remove that rule.") }
  }
  const [watch, setWatch] = useState<MailWatch[] | null>(null)
  const [wName, setWName] = useState('')
  const [wMatch, setWMatch] = useState('')
  useEffect(() => { api.mailWatch().then(setWatch).catch(() => setErr("Couldn't load the pings.")) }, [p.tries])
  const removeW = async (match: string) => {
    try { await api.removeMailWatch(match); setWatch((w) => (w ?? []).filter((x) => x.match !== match)) } catch { setErr("Couldn't remove that.") }
  }
  const addW = async (e: Event) => {
    e.preventDefault()
    try { setWatch(await api.addMailWatch(wMatch, wName)); setWName(''); setWMatch(''); setErr(undefined) } catch (x) { setErr(x instanceof ApiError && x.detail ? x.detail : "Couldn't add that.") }
  }
  return (
    <div class="set-body">
      {err && <p class="notice err" role="alert">{err}</p>}
      <h3>Ping me straight away</h3>
      {watch && !watch.length && <p class="notice">{NO_WATCH}</p>}
      {watch?.map((w) => {
        const row = watchRow(w)
        return (
          <div class="row two" key={w.match}>
            <span class="grow">{row.text}</span>
            <button class="key" type="button" aria-label={row.removeLabel} onClick={() => void removeW(w.match)}>Remove</button>
          </div>
        )
      })}
      <form class="exact" onSubmit={(e) => void addW(e)}>
        <Field label="Name"><input value={wName} maxLength={40} onInput={(e) => setWName((e.target as HTMLInputElement).value)} /></Field>
        <Field label="Email or domain"><input value={wMatch} onInput={(e) => setWMatch((e.target as HTMLInputElement).value)} /></Field>
        <button class="key go" type="submit" disabled={!wName.trim() || !wMatch.trim()}>Add</button>
      </form>
      {rules && !rules.length && <p class="notice">{NO_RULES}</p>}
      {rules?.map((r) => {
        const row = ruleRow(r)
        return (
          <div class="row two" key={r.sender}>
            <span class="grow">{row.text}</span>
            <button class="key" type="button" aria-label={row.removeLabel} onClick={() => void remove(r.sender)}>Remove</button>
          </div>
        )
      })}
    </div>
  )
}
