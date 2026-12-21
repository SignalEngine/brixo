import { useEffect, useRef, useState } from 'preact/hooks'
import { ACCENTS, applyAccent, applyBody, putLook, readAccent, readBody, syncLook, type Accent, type Body, shownAccent, shownBody } from '../look'
import { ApiError, api, type MoodLine } from '../api'
import { NO_RULES, NO_WATCH, ruleRow, watchRow } from '../mailView'
import { NO_MEMORY, forgetLabel, type MemoryFact } from '../memoryView'
import type { MailWatch, SenderRule, Settings, VoiceOption } from '../types'
import { optionLabel, playLabel, settingsPayload } from '../voiceView'
import { Field } from '../ui/Fields'
import { botName } from '../botName'
import { Sheet } from '../ui/Sheet'
import { BUBBLE_HEADING, BUBBLE_SETTINGS } from './bubbleSettings'
import { moodRatingLabel, toggleMoodRating, type MoodRating } from '../moodLinesView'

// The app side of "nudge on/off" and the times the bot uses for the morning pick and the nudge.
function RulesSheet(p: { onClose: () => void }) {
  const [rules, setRules] = useState<SenderRule[] | null>(null)
  const [err, setErr] = useState<string>()
  useEffect(() => { api.mailRules().then(setRules).catch(() => setErr("Couldn't load the rules.")) }, [])
  const remove = async (sender: string) => {
    try { await api.removeMailRule(sender); setRules((r) => (r ?? []).filter((x) => x.sender !== sender)) } catch { setErr("Couldn't remove that rule.") }
  }
  const [watch, setWatch] = useState<MailWatch[] | null>(null)
  const [wName, setWName] = useState('')
  const [wMatch, setWMatch] = useState('')
  useEffect(() => { api.mailWatch().then(setWatch).catch(() => setErr("Couldn't load the pings.")) }, [])
  const removeW = async (match: string) => {
    try { await api.removeMailWatch(match); setWatch((w) => (w ?? []).filter((x) => x.match !== match)) } catch { setErr("Couldn't remove that.") }
  }
  const addW = async (e: Event) => {
    e.preventDefault()
    try { setWatch(await api.addMailWatch(wMatch, wName)); setWName(''); setWMatch(''); setErr(undefined) } catch (x) { setErr(x instanceof ApiError && x.detail ? x.detail : "Couldn't add that.") }
  }
  return (
    <Sheet title="Sender rules" onClose={p.onClose}>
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
      <form onSubmit={(e) => void addW(e)}>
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
    </Sheet>
  )
}

// Facts she keeps: he said "remember that…", or tapped Remember on a fact she offered. Here he can see and delete them.
function Memory() {
  const [facts, setFacts] = useState<MemoryFact[] | null>(null)
  const [err, setErr] = useState<string>()
  useEffect(() => { api.memory().then(setFacts).catch(() => setErr(`Couldn't load what ${botName()} remembers.`)) }, [])
  const forget = async (id: number) => {
    try { await api.forgetMemory(id); setFacts((f) => (f ?? []).filter((x) => x.id !== id)) } catch { setErr("Couldn't delete that.") }
  }
  return (
    <div class="field" role="group" aria-labelledby="memory-label">
      <span id="memory-label">What {botName()} remembers</span>
      {err && <p class="notice err" role="alert">{err}</p>}
      {facts && !facts.length && <small>{NO_MEMORY}</small>}
      {facts?.map((f) => (
        <div class="row two" key={f.id}>
          <span class="grow">{f.text}</span>
          <button class="key" type="button" aria-label={forgetLabel(f.text)} onClick={() => void forget(f.id)}>Delete</button>
        </div>
      ))}
    </div>
  )
}

// Pick one of his ElevenLabs voices and hear a sample. One Audio element: a new sample stops the last, tapping the playing one stops it.
function VoicePicker(p: { onPick: (id: string) => void }) {
  const [data, setData] = useState<{ current: string; voices: VoiceOption[] } | null>(null)
  const [err, setErr] = useState(false)
  const [sel, setSel] = useState('')
  const [playing, setPlaying] = useState(false)
  const [failed, setFailed] = useState(false)
  const [making, setMaking] = useState(false) // a new voice's first sample takes a few seconds to generate
  const audio = useRef<HTMLAudioElement | null>(null)
  useEffect(() => { api.voices().then((d) => { setData(d); setSel(d.current) }).catch(() => setErr(true)); return () => audio.current?.pause() }, [])
  if (err) return <div class="field"><span>Voice</span><small role="alert">Couldn't load the voices.</small></div>
  if (!data) return <div class="field"><span>Voice</span><small>Loading…</small></div>
  const chosen = data.voices.find((v) => v.id === sel)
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
  return (
    <Field label="Voice" hint="Play uses the real voice engine, with the same line for every voice">
      <div class="row two">
        <select value={sel} onChange={(e) => { if (audio.current) { audio.current.onerror = null; audio.current.pause() } setPlaying(false); setMaking(false); setFailed(false); setSel(e.currentTarget.value); p.onPick(e.currentTarget.value) }}>
          {!chosen && <option value={sel}>Current voice</option>}
          {data.voices.map((v) => <option key={v.id} value={v.id}>{optionLabel(v)}</option>)}
        </select>
        <button class="key" type="button" disabled={(!chosen && !playing) || making} aria-label={playLabel(chosen, playing)} onClick={play}>{making ? 'Making…' : playing ? 'Stop' : 'Play'}</button>
      </div>
      {failed && <small role="alert">Couldn't play that sample.</small>}
    </Field>
  )
}

export { applyBody, readBody, type Body }

const NAMES: Record<Accent, string> = { teal: 'Teal', blue: 'Blue', purple: 'Purple', pink: 'Pink', lime: 'Lime', red: 'Red', yellow: 'Yellow', white: 'White' }

export function SettingsSheet(p: { onClose: () => void; onSaved: (s: Settings) => void }) {
  const [s, setS] = useState<Settings | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [body, setBody] = useState<Body>(readBody)
  const [accent, setAccent] = useState<Accent>(readAccent)
  // The look applies at once; a failed save keeps it on this device and says so.
  const saveLook = async () => {
    try { await putLook() } catch (x) { setErr(x instanceof ApiError && x.detail ? x.detail : 'Could not save — try again') }
  }
  const [saved, setSaved] = useState<string | null>(null)
  const [voicePick, setVoicePick] = useState('') // '' = unchanged: voice_id is not sent
  const [loadedMood, setLoadedMood] = useState<string>()
  const [loaded, setLoaded] = useState<Settings>()
  useEffect(() => {
    const req = api.settings()
    req.then((x) => { setS(x); setLoaded(x); setLoadedMood(x.brixo_mood) }).catch(() => setErr('Could not load settings — try again'))
    void syncLook(() => req).then(() => { setAccent(shownAccent()); setBody(shownBody()) }) // another device may have changed the look since this tab opened
  }, [])
  const [moodLines, setMoodLines] = useState<MoodLine[] | null>(null)
  const [moodErr, setMoodErr] = useState<string | null>(null)
  const moodRef = useRef<MoodLine[] | null>(null) // the latest rows, so two quick taps toggle from the real current rating
  moodRef.current = moodLines
  useEffect(() => { api.moodLines().then(setMoodLines).catch(() => setMoodErr("Couldn't load Brixo's mood lines.")) }, [])
  const [rulesOpen, setRulesOpen] = useState(false)
  const set = (k: keyof Settings, v: string) => { setSaved(null); setS((o) => (o ? { ...o, [k]: v } : o)) }
  const save = async (e: Event) => {
    e.preventDefault()
    if (!s) return
    setBusy(true); setErr(null)
    try {
      const st = await api.saveSettings(settingsPayload(s, voicePick, loadedMood, loaded))
      setS(st); setLoaded(st); setLoadedMood(st.brixo_mood); setVoicePick(''); setBusy(false); p.onSaved(st)
      setSaved(`Saved — pick 3 at ${st.pick_time}, nudge ${st.nudge === 'on' ? `at ${st.nudge_time}` : 'off'}`)
    } catch (x) { setErr(x instanceof ApiError && x.detail ? x.detail : 'Could not save — try again'); setBusy(false) }
  }
  const rateMoodLine = async (line: MoodLine, selected: Exclude<MoodRating, null>) => {
    const oldRating = moodRef.current?.find((row) => row.id === line.id)?.rating ?? line.rating
    const rating = toggleMoodRating(oldRating, selected)
    setMoodErr(null)
    moodRef.current = moodRef.current?.map((row) => row.id === line.id ? { ...row, rating } : row) ?? null
    setMoodLines(moodRef.current)
    try { await api.rateMoodLine(line.id, rating) }
    catch (x) {
      setMoodLines((rows) => rows?.map((row) => row.id === line.id ? { ...row, rating: oldRating } : row) ?? null)
      setMoodErr(x instanceof ApiError && x.detail ? x.detail : "Couldn't save that rating.")
    }
  }
  return (
    <Sheet title="Settings" onClose={p.onClose}>
      {!s ? <p class="notice">{err ?? 'Loading…'}</p> : (
        <form class="exact" onSubmit={save}>
          <div class="field">
            <span id="body-label">Brixo's body</span>
            <div class="segc" role="radiogroup" aria-labelledby="body-label">
              {(['black', 'white'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={body === v} onClick={() => { applyBody(v); setBody(v); void saveLook() }}>{v === 'black' ? 'Black' : 'White'}</button>
              ))}
            </div>
            <small>Changes the colours of the whole app.</small>
          </div>
          <div class="field">
            <span id="accent-label">Brixo's colour</span>
            <div class="swatches" role="group" aria-labelledby="accent-label">
              {ACCENTS.map((a) => (
                <button key={a} type="button" class={`swatch${accent === a ? ' on' : ''}`} aria-label={NAMES[a]} aria-pressed={accent === a} onClick={() => { applyAccent(a); setAccent(a); void saveLook() }}>
                  <i style={{ background: `var(--seed-${a})` }}>{accent === a && <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" /></svg>}</i>
                  <span>{NAMES[a]}</span>
                </button>
              ))}
            </div>
            <small>Match his printed body. The face, buttons and glow all follow.</small>
          </div>
          <div class="field">
            <span id="goal-label">Weight goal</span>
            <div class="segc" role="radiogroup" aria-labelledby="goal-label">
              {(['0', '0.25', '0.5', '0.7'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={s.goal_kg_week === v} onClick={() => set('goal_kg_week', v)}>{v === '0' ? 'Stay' : `−${v} kg`}</button>
              ))}
            </div>
            <small>A week. Sets the daily calorie target.</small>
          </div>
          <Field label="Focus block (minutes)"><input type="number" inputMode="numeric" min={1} max={180} value={s.focus_min} onInput={(e) => set('focus_min', e.currentTarget.value)} /></Field>
          <Field label="Break (minutes)"><input type="number" inputMode="numeric" min={1} max={180} value={s.break_min} onInput={(e) => set('break_min', e.currentTarget.value)} /></Field>
          <Field label="Water goal (ml)"><input type="number" inputMode="numeric" min={500} max={6000} value={s.water_goal_ml} onInput={(e) => set('water_goal_ml', e.currentTarget.value)} /></Field>
          <div class="field">
            <span id="water-adapt-label">Adapt to heat and gym</span>
            <div class="segc" role="radiogroup" aria-labelledby="water-adapt-label">
              {(['on', 'off'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={(s.water_adapt ?? 'on') === v} onClick={() => set('water_adapt', v)}>{v === 'on' ? 'On' : 'Off'}</button>
              ))}
            </div>
            <small>Base 2.0 L is drinks only. On gym and hot days the goal goes up (shown on the Water card). A limit from your doctor caps it every day. Check any fluid target with your cardiac team.</small>
          </div>
          <Field label="Fluid limit from your doctor (ml)"><input type="number" inputMode="numeric" min={500} max={6000} value={s.water_limit_ml ?? ''} onInput={(e) => set('water_limit_ml', e.currentTarget.value)} /></Field>
          <Field label="Glass size (ml)"><input type="number" inputMode="numeric" min={50} max={1500} value={s.water_glass_ml} onInput={(e) => set('water_glass_ml', e.currentTarget.value)} /></Field>
          <div class="field">
            <span id="water-nudge-label">Water nudges</span>
            <div class="segc" role="radiogroup" aria-labelledby="water-nudge-label">
              {(['on', 'off'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={s.water_nudge === v} onClick={() => set('water_nudge', v)}>{v === 'on' ? 'On' : 'Off'}</button>
              ))}
            </div>
            <small>Only when you're behind the water line, up to five times a day.</small>
          </div>
          <h3>{BUBBLE_HEADING}</h3>
          {BUBBLE_SETTINGS.map((b) => (
            <div class="field" key={b.key}>
              <span id={`${b.key}-label`}>{b.label}</span>
              <div class="segc" role="radiogroup" aria-labelledby={`${b.key}-label`}>
                {(['on', 'off'] as const).map((v) => (
                  <button key={v} type="button" role="radio" aria-checked={(s[b.key] ?? 'on') === v} onClick={() => set(b.key, v)}>{v === 'on' ? 'On' : 'Off'}</button>
                ))}
              </div>
              <small>{b.hint}</small>
            </div>
          ))}
          <h3>Brixo's mood lines</h3>
          <small>Tap 👍 to teach him more like it, 👎 to steer him away from it.</small>
          {moodErr && <p class="notice" role="alert">{moodErr}</p>}
          {moodLines?.length === 0 && <small>No mood lines yet. Put Brixo in a mood and talk to him.</small>}
          {moodLines?.map((line) => (
            <div class="row two" key={line.id}>
              <span class="grow"><small>{line.mood}</small><br />{line.text}</span>
              <div class="segc">
                <button type="button" aria-pressed={line.rating === 'up'} aria-label={moodRatingLabel('up', line.text)} onClick={() => void rateMoodLine(line, 'up')}>👍</button>
                <button type="button" aria-pressed={line.rating === 'down'} aria-label={moodRatingLabel('down', line.text)} onClick={() => void rateMoodLine(line, 'down')}>👎</button>
              </div>
            </div>
          ))}
          <Field label="Client work (minutes a day)"><input type="number" inputMode="numeric" min={0} max={600} value={s.client_min} onInput={(e) => set('client_min', e.currentTarget.value)} /></Field>
          <Field label="Own projects (minutes a day)" hint="0 hides that lane"><input type="number" inputMode="numeric" min={0} max={600} value={s.own_min} onInput={(e) => set('own_min', e.currentTarget.value)} /></Field>
          <Field label="Fun minutes a day" hint="Reels, YouTube, whatever"><input type="number" inputMode="numeric" min={5} max={480} value={s.fun_min_day} onInput={(e) => set('fun_min_day', e.currentTarget.value)} /></Field>
          <Field label="Morning “pick 3” message" hint="Weekdays"><input type="time" value={s.pick_time} onInput={(e) => set('pick_time', e.currentTarget.value)} /></Field>
          <div class="field">
            <span id="nudge-label">Nudge if nothing started</span>
            <div class="segc" role="radiogroup" aria-labelledby="nudge-label">
              {(['on', 'off'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={s.nudge === v} onClick={() => set('nudge', v)}>{v === 'on' ? 'On' : 'Off'}</button>
              ))}
            </div>
          </div>
          <div class="field">
            <span id="voice-label">Voice replies</span>
            <div class="segc" role="radiogroup" aria-labelledby="voice-label">
              {(['on', 'off'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={s.voice === v} onClick={() => set('voice', v)}>{v === 'on' ? 'On' : 'Off'}</button>
              ))}
            </div>
            <small>Voice notes you send get a spoken reply too.</small>
          </div>
          <Field label="Assistant's name" hint="Shows across the app, and what it calls itself. Say bye and this name to end a call."><input type="text" maxLength={12} value={s.assistant_name} onInput={(e) => set('assistant_name', e.currentTarget.value)} /></Field>
          <VoicePicker onPick={(id) => { setSaved(null); setVoicePick(id) }} />
          {s.nudge === 'on' && <Field label="Nudge time" hint="Weekdays, once a day"><input type="time" value={s.nudge_time} onInput={(e) => set('nudge_time', e.currentTarget.value)} /></Field>}
          <Field label="Evening update" hint="In the chat, once a day, from 17:00"><input type="time" value={s.evening_time} onInput={(e) => set('evening_time', e.currentTarget.value)} /></Field>
          <div class="field">
            <span id="morning-label">Morning briefing</span>
            <div class="segc" role="radiogroup" aria-labelledby="morning-label">
              {(['on', 'off'] as const).map((v) => (
                <button key={v} type="button" role="radio" aria-checked={s.morning_on === v} onClick={() => set('morning_on', v)}>{v === 'on' ? 'On' : 'Off'}</button>
              ))}
            </div>
            <small>In the chat, once a day when your sleep lands (or 10:30).</small>
          </div>
          <Field label="Build-time check" hint="In the chat, once a day, if you built without a timer"><input type="time" value={s.build_ask_time} onInput={(e) => set('build_ask_time', e.currentTarget.value)} /></Field>
          <div class="field">
            <span id="winddown-label">Wind-down nudge</span>
            <div class="segc" role="radiogroup" aria-labelledby="winddown-label">
              {([['1', 'On'], ['0', 'Off']] as const).map(([v, label]) => (
                <button key={v} type="button" role="radio" aria-checked={(s.winddown_on ?? '1') === v} onClick={() => set('winddown_on', v)}>{label}</button>
              ))}
            </div>
            <small>In the chat, 45 minutes before bed, once a night.</small>
          </div>
          <Field label="Bedtime" hint="Used for the wind-down until Hub has 5 nights of sleep data, and in the evening calorie line"><input type="time" value={s.bedtime} onInput={(e) => set('bedtime', e.currentTarget.value)} /></Field>
          <Field label="Protein (g per kg of body weight)" hint="0.5 to 3.5"><input type="number" inputMode="decimal" min={0.5} max={3.5} step="any" value={s.protein_g_per_kg} onInput={(e) => set('protein_g_per_kg', e.currentTarget.value)} /></Field>
          <Memory />
          {saved && <p class="notice" role="status">{saved}</p>}
          {err && <p class="notice err" role="alert">{err}</p>}
          <button class="key go" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
          <button class="textbtn" type="button" onClick={() => setRulesOpen(true)}>Sender rules</button>
        </form>
      )}
      {rulesOpen && <RulesSheet onClose={() => setRulesOpen(false)} />}
    </Sheet>
  )
}
