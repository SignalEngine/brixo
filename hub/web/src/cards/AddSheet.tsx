import { useEffect, useRef, useState } from 'preact/hooks'
import { ApiError, api, type CaptureResult } from '../api'
import type { Side } from '../types'
import { useDictation } from '../voice/useDictation'
import { blankReminder, reminderWhen, type ReminderForm } from '../reminderForm'
import { Field, numOrUndef, SideControl, WhereControl, whereToTask, type Where } from '../ui/Fields'
import { ReminderFields } from '../ui/ReminderFields'
import { toBase64, shrink } from '../photo'
import { Sheet } from '../ui/Sheet'
import { FindPanel } from './FindPanel'
import { SlopPanel } from './SlopPanel'

export type Form = 'task' | 'reminder' | 'note' | 'meal' | 'weight' | 'habit' | 'idea' | 'link' | 'find' | 'slop' | 'time'
const WORK_CHIPS: Form[] = ['task', 'reminder', 'note', 'time', 'meal', 'weight', 'habit', 'idea', 'link', 'find', 'slop']
const LIFE_CHIPS: Form[] = ['meal', 'weight', 'habit', 'task', 'reminder', 'note', 'time', 'idea', 'link', 'find', 'slop']
const CHIP_LABEL: Record<Form, string> = { task: 'Task', reminder: 'Reminder', note: 'Note', meal: 'Meal', weight: 'Weight', habit: 'Habit', idea: 'Idea', link: 'Link', find: 'Find', slop: 'Slop check', time: 'Time' }

const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not save — try again')

interface SayInfo { heard: string; auto: boolean }

// Lily reads the reply aloud. The clip is fetched once and replayed from memory: each request spends voice quota.
export function HearIt(p: { heard: string; reply: string; auto: boolean; btn?: string; exact?: boolean }) {
  const [state, setState] = useState<'idle' | 'loading' | 'playing'>('idle')
  const [hint, setHint] = useState<string | null>(null)
  const clip = useRef<{ url: string; audio: HTMLAudioElement } | null>(null)
  const alive = useRef(true)
  const play = async () => {
    setHint(null)
    try {
      if (!clip.current) {
        setState('loading')
        const blob = await api.speak(p.heard, p.reply, p.exact)
        if (!alive.current) return
        if (!blob) { setState('idle'); if (!p.auto) setHint("No voice right now. It's off, or today's cap is used."); return }
        const url = URL.createObjectURL(blob)
        const audio = new Audio(url)
        audio.onended = () => setState('idle')
        clip.current = { url, audio }
      }
      const { audio } = clip.current
      audio.currentTime = 0
      await audio.play()
      if (alive.current) setState('playing')
    } catch (e) {
      if (!alive.current) return
      setState('idle')
      if (!clip.current && !p.auto) setHint(errText(e)) // a rejected play() (autoplay blocked) is silent
    }
  }
  const stop = () => { clip.current?.audio.pause(); setState('idle') }
  useEffect(() => {
    if (p.auto) void play()
    return () => {
      alive.current = false
      const c = clip.current
      if (c) { c.audio.pause(); URL.revokeObjectURL(c.url) }
    }
  }, [])
  return <>
    <button class={p.btn ?? 'textbtn'} type="button" disabled={state === 'loading'} onClick={state === 'playing' ? stop : play}>{state === 'loading' ? 'Getting it…' : state === 'playing' ? 'Stop' : 'Hear it'}</button>
    {hint && <p class="hint" role="status">{hint}</p>}
  </>
}

export function AddSheet(p: { side: Side; lane: 'client' | 'own'; recentHabits: string[]; start?: Form; onClose: () => void; onChanged: () => void }) {
  const [form, setForm] = useState<Form | null>(p.start ?? null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<CaptureResult | null>(null)
  const [say, setSay] = useState<SayInfo | null>(null) // set with a result that gets a Hear it button
  const [msg, setMsg] = useState<string | null>(null)
  const run = async (job: () => Promise<CaptureResult>, sayOf?: (r: CaptureResult) => SayInfo | null) => {
    setBusy(true); setMsg(null); setResult(null); setSay(null)
    try {
      const r = await job()
      setResult(r); setSay(sayOf?.(r) ?? null); setText(''); p.onChanged()
    } catch (e) {
      setMsg(errText(e))
    } finally { setBusy(false) }
  }

  const photo = (e: Event) => {
    const f = (e.currentTarget as HTMLInputElement).files?.[0]
    ;(e.currentTarget as HTMLInputElement).value = ''
    if (f) void run(async () => api.capturePhoto(await shrink(f), text.trim() || undefined)) // typed text is the caption, e.g. "should I eat this?"
  }

  const { recording, stopping, toggle, cancel } = useDictation({
    getBase: () => text,
    setText,
    setMsg,
    onWords: (words) => { void run(() => api.capture(words), () => ({ heard: words, auto: true })) },
    onAudio: (blob, mime) => {
      void run(async () => api.captureVoice(await toBase64(blob), mime), (x) => x.transcript ? { heard: x.transcript, auto: true } : null)
    },
  })

  const undo = async () => {
    if (!result) return
    try {
      if (result.itemId !== undefined) await api.removeItem(result.itemId)
      else await api.undo(result.entryKeys)
      setResult(null); setSay(null); p.onChanged()
    } catch { setMsg('Could not undo — try again') }
  }

  // A suggestion runs only on this tap; its reply replaces the answer, with the usual Undo.
  const runProposal = async (id: number) => {
    setBusy(true); setMsg(null)
    try { setResult(await api.runProposal(id)); setSay(null); p.onChanged() } catch (e) { setMsg(errText(e)) } finally { setBusy(false) }
  }

  const submit = (e: Event) => { e.preventDefault(); if (text.trim() && !busy) { const heard = text.trim(); void run(() => api.capture(heard), () => ({ heard, auto: false })) } }
  const chips = p.side === 'work' ? WORK_CHIPS : LIFE_CHIPS
  // An exact save lands back on the top view with the same confirmation + Undo as capture.
  const saved = (r: CaptureResult) => { setForm(null); setMsg(null); setResult(r); setSay(null); p.onChanged() }

  return (
    <Sheet title="Add" onClose={p.onClose}>
      <form class="addtop" onSubmit={submit}>
        <Field label="Add anything">
          <input type="text" value={text} readOnly={recording} placeholder="Type, speak or snap anything…" onInput={(e) => setText(e.currentTarget.value)} autocomplete="off" />
        </Field>
        <div class="addkeys">
          <label class="key iconkey" aria-label="Take or choose a photo">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z" /><circle cx="12" cy="13" r="3.5" /></svg>
            <input class="sr" type="file" accept="image/*" capture="environment" onChange={photo} disabled={busy} />
          </label>
          <button class="key iconkey" type="button" aria-pressed={recording} onClick={toggle} disabled={busy || stopping}>
            <span class={`led ${recording ? 'blink' : ''}`} aria-hidden="true" /><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
            {recording ? 'Stop' : 'Tap to talk'}
          </button>
          <button class="key go addbtn" type="submit" disabled={busy || !text.trim()}>{busy ? 'Adding…' : 'Add'}</button>
        </div>
      </form>
      {recording && <p class="listening" role="status">Listening — tap Stop when you're done <button class="textbtn" type="button" onClick={() => cancel()}>Cancel</button></p>}
      {msg && <p class="notice err" role="status">{msg}</p>}
      {result && (
        <div class="result" role="status">
          {result.transcript && <p class="macro">“{result.transcript}”</p>}
          <p>{result.reply}</p>
          {result.proposals?.map((x) => <button key={x.id} class="key proposal" type="button" disabled={busy} onClick={() => runProposal(x.id)}>{x.label}</button>)}
          {say && <HearIt key={result.reply} heard={say.heard} reply={result.reply} auto={say.auto} />}
          {(result.entryKeys.length > 0 || result.itemId !== undefined) && <button class="textbtn" type="button" onClick={undo}>Undo</button>}
        </div>
      )}
      <p class="hint" id="exact-label">Or add exactly</p>
      <div class="chips" role="group" aria-labelledby="exact-label">
        {chips.map((c) => <button key={c} class="chipbtn" type="button" aria-pressed={form === c} onClick={() => { setResult(null); setSay(null); setMsg(null); setForm(form === c ? null : c) }}>{CHIP_LABEL[c]}</button>)}
      </div>
      {form === 'find' && <FindPanel key="find" onChanged={p.onChanged} />}
      {form === 'slop' && <SlopPanel key="slop" />}
      {form && form !== 'find' && form !== 'slop' && <ExactForm key={form} form={form} side={p.side} lane={p.lane} recentHabits={p.recentHabits} onSaved={saved} />}
    </Sheet>
  )
}

function ExactForm(p: { form: Exclude<Form, 'find' | 'slop'>; side: Side; lane: 'client' | 'own'; recentHabits: string[]; onSaved: (r: CaptureResult) => void }) {
  const [name, setName] = useState('')
  const [where, setWhere] = useState<Where>(p.side === 'life' ? 'life' : p.lane)
  const [side, setSide] = useState<Side>(p.side)
  const [url, setUrl] = useState('')
  const [guess, setGuess] = useState('')
  const [step, setStep] = useState('')
  const [kcal, setKcal] = useState('')
  const [protein, setProtein] = useState('')
  const [kg, setKg] = useState('')
  const [minutes, setMinutes] = useState('')
  const [rem, setRem] = useState<ReminderForm>(blankReminder)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const save = async (e: Event) => {
    e.preventDefault()
    setErr(null)
    let job: Promise<{ id: number; kcal?: number | null }>
    if (p.form === 'idea' || p.form === 'link') {
      setBusy(true)
      try {
        const it = await (p.form === 'idea' ? api.addItem({ kind: 'idea', side, text: name.trim() }) : api.addItem({ kind: 'link', side, url: url.trim() }))
        p.onSaved({ reply: p.form === 'idea' ? `Saved idea: ${name.trim()}` : `Saved link: ${new URL(it.url ?? url.trim()).host}`, entryKeys: [], itemId: it.id })
      } catch (x) { setErr(errText(x)); setBusy(false) }
      return
    }
    if (p.form === 'time') {
      setBusy(true)
      try {
        const lane = where
        p.onSaved(await api.addPastTime(Number(minutes), lane))
      } catch (x) { setErr(errText(x)); setBusy(false) }
      return
    }
    const W = { client: 'Client', own: 'Own projects', life: 'Life' }
    if (p.form === 'task') job = api.addTask({ title: name.trim(), ...whereToTask(where), estMinutes: numOrUndef(guess), firstStep: step.trim() || undefined })
    else if (p.form === 'meal') job = api.addLog({ kind: 'meal', name: name.trim(), kcal: numOrUndef(kcal), proteinG: numOrUndef(protein) })
    else if (p.form === 'weight') job = api.addLog({ kind: 'metric', name: 'weight', unit: 'kg', value: numOrUndef(kg) })
    else if (p.form === 'habit') job = api.addLog({ kind: 'habit', name: name.trim() })
    else if (p.form === 'note') job = api.addLog({ kind: 'note', name: name.trim(), side: p.side })
    else {
      const when = reminderWhen(rem)
      if ('error' in when) return setErr(when.error)
      job = api.addReminder({ text: rem.text.trim(), side: p.side, lane: p.side === 'work' ? p.lane : null, kind: 'ping', belowWater: !!rem.belowWater, ...when })
    }
    setBusy(true)
    try {
      const row = await job
      const reply = p.form === 'task' ? `Added to ${W[where]}: ${name.trim()}`
        : p.form === 'meal' ? `Logged: ${name.trim()} — ${row.kcal ?? '?'} kcal${'left' in row && row.left ? `\n${row.left}` : ''}${'food' in row && row.food ? `\n${row.food}` : ''}`
        : p.form === 'weight' ? `Logged weight: ${kg.trim()} kg`
        : p.form === 'habit' ? `Logged habit: ${name.trim()}`
        : p.form === 'note' ? 'Saved note'
        : `Reminder set: ${rem.text.trim()}`
      const key = p.form === 'task' ? `task_${row.id}` : p.form === 'reminder' ? `reminder:${row.id}` : `log_${row.id}`
      p.onSaved({ reply, entryKeys: [key] })
    } catch (x) { setErr(errText(x)); setBusy(false) }
  }

  const nameLabel = p.form === 'idea' ? 'Idea' : p.form === 'task' ? 'Task' : p.form === 'meal' ? 'What did you eat?' : p.form === 'habit' ? 'Habit' : 'Note'
  return (
    <form class="exact" onSubmit={save}>
      {p.form !== 'weight' && p.form !== 'link' && p.form !== 'reminder' && p.form !== 'time' && <Field label={nameLabel}><input type="text" value={name} required onInput={(e) => setName(e.currentTarget.value)} autocomplete="off" /></Field>}
      {p.form === 'link' && <Field label="Link"><input type="url" value={url} required placeholder="https://" onInput={(e) => setUrl(e.currentTarget.value)} autocomplete="off" /></Field>}
      {(p.form === 'idea' || p.form === 'link') && <SideControl value={side} onChange={setSide} />}
      {p.form === 'time' && <>
        <Field label="Minutes"><input type="number" inputMode="numeric" min="1" max="600" step="1" required value={minutes} onInput={(e) => setMinutes(e.currentTarget.value)} /></Field>
        <WhereControl value={where} onChange={setWhere} />
      </>}
      {p.form === 'task' && <>
        <WhereControl value={where} onChange={setWhere} />
        <Field label="Guess minutes (optional)"><input type="number" inputMode="numeric" min="1" value={guess} onInput={(e) => setGuess(e.currentTarget.value)} /></Field>
        <Field label="First step (optional)"><input type="text" value={step} onInput={(e) => setStep(e.currentTarget.value)} /></Field>
      </>}
      {p.form === 'meal' && <>
        <Field label="Kcal (optional)" hint="Leave kcal empty and Hub estimates it"><input type="number" inputMode="numeric" min="0" value={kcal} onInput={(e) => setKcal(e.currentTarget.value)} /></Field>
        <Field label="Protein g (optional)"><input type="number" inputMode="decimal" min="0" value={protein} onInput={(e) => setProtein(e.currentTarget.value)} /></Field>
      </>}
      {p.form === 'weight' && <Field label="Weight, kg"><input type="number" inputMode="decimal" step="any" min="0" required value={kg} onInput={(e) => setKg(e.currentTarget.value)} /></Field>}
      {p.form === 'habit' && p.recentHabits.length > 0 && (
        <div class="chips" role="group" aria-label="Recent habits">
          {p.recentHabits.map((h) => <button key={h} class="chipbtn" type="button" onClick={() => setName(h)}>{h}</button>)}
        </div>
      )}
      {p.form === 'reminder' && <ReminderFields value={rem} onChange={(patch) => setRem({ ...rem, ...patch })} />}
      {err && <p class="notice err" role="alert">{err}</p>}
      <div class="sheet-actions">
        <button class="key go" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  )
}
