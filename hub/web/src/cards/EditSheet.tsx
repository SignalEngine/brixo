import { useState } from 'preact/hooks'
import { ApiError, api } from '../api'
import type { EditTarget } from '../screen'
import { reminderToForm, reminderWhen, type ReminderForm } from '../reminderForm'
import { hhmm, withLondonTime } from '../time'
import { Field, numOrUndef, taskWhere, WhereControl, whereToTask, type Where } from '../ui/Fields'
import { ReminderFields } from '../ui/ReminderFields'
import { Sheet } from '../ui/Sheet'

// Under the Guess field once focus blocks have run on the task.
export const spentLine = (actualMin: number, guess: number | null): string => `Spent so far: ${actualMin} min${guess ? ` — guessed ${guess}` : ''}`

const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not save — try again')

export function EditSheet(p: { target: EditTarget; onClose: () => void; onSaved: () => void; portal?: boolean }) {
  const t = p.target
  const task = t.kind === 'task' ? t.task : null
  const log = t.kind === 'log' ? t.log : null
  const reminder = t.kind === 'reminder' ? t.reminder : null
  const [name, setName] = useState(task?.title ?? log?.name ?? '')
  const [where, setWhere] = useState<Where>(task ? taskWhere(task) : 'client')
  const [guess, setGuess] = useState(task?.estMinutes?.toString() ?? '')
  const [step, setStep] = useState(task?.firstStep ?? '')
  const [kcal, setKcal] = useState(log?.kcal?.toString() ?? '')
  const [protein, setProtein] = useState(log?.proteinG?.toString() ?? '')
  const [value, setValue] = useState(log?.value?.toString() ?? '')
  const [time, setTime] = useState(log ? hhmm(log.at) : '')
  const [rem, setRem] = useState<ReminderForm | null>(reminder ? reminderToForm(reminder) : null)
  const [err, setErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const run = async (job: () => Promise<unknown>) => {
    setBusy(true); setErr(null)
    try { await job(); p.onSaved() } catch (e) { setErr(errText(e)); setBusy(false) }
  }

  const save = (e: Event) => {
    e.preventDefault()
    if (task) return run(() => api.editTask(task.id, { title: name.trim(), ...whereToTask(where), estMinutes: numOrUndef(guess) ?? null, firstStep: step.trim() || null }))
    if (reminder && rem) {
      const when = reminderWhen(rem)
      if ('error' in when) return setErr(when.error)
      return run(() => api.editReminder(reminder.id, { text: rem.text.trim(), kind: reminder.kind, belowWater: !!rem.belowWater, ...when }))
    }
    if (!log) return
    // Only rewrite the instant when the time was changed: an unchanged 01:30 on clock-change night is ambiguous.
    const at = time === hhmm(log.at) ? undefined : withLondonTime(log.at, time)
    if (log.kind === 'meal') return run(() => api.editLog(log.id, { name: name.trim(), kcal: numOrUndef(kcal) ?? null, proteinG: numOrUndef(protein) ?? null, at }))
    return run(() => api.editLog(log.id, { name: name.trim(), ...(log.kind === 'metric' || log.kind === 'reading' ? { value: numOrUndef(value) } : {}), at }))
  }

  const title = reminder ? 'Edit reminder' : task ? 'Edit task' : log?.kind === 'meal' ? 'Edit meal' : log?.kind === 'metric' ? 'Edit measurement' : log?.kind === 'reading' ? 'Edit reading' : 'Edit habit'
  return (
    <Sheet title={title} onClose={p.onClose} portal={p.portal}>
      <form class="exact" onSubmit={save}>
        {rem && <ReminderFields value={rem} onChange={(patch) => setRem({ ...rem, ...patch })} />}
        {!rem && <Field label={task ? 'Task' : 'Name'}><input type="text" value={name} required onInput={(e) => setName(e.currentTarget.value)} autocomplete="off" /></Field>}
        {task && <>
          <WhereControl value={where} onChange={setWhere} />
          <Field label="Guess minutes (optional)"><input type="number" inputMode="numeric" min="1" value={guess} onInput={(e) => setGuess(e.currentTarget.value)} /></Field>
          {!!task.actualMin && <p class="notice">{spentLine(task.actualMin, task.estMinutes)}</p>}
          <Field label="First step (optional)"><input type="text" value={step} onInput={(e) => setStep(e.currentTarget.value)} /></Field>
        </>}
        {log?.kind === 'meal' && <>
          <Field label="Kcal"><input type="number" inputMode="numeric" min="0" value={kcal} onInput={(e) => setKcal(e.currentTarget.value)} /></Field>
          <Field label="Protein g"><input type="number" inputMode="decimal" min="0" value={protein} onInput={(e) => setProtein(e.currentTarget.value)} /></Field>
        </>}
        {log?.kind === 'metric' && <Field label={`Value${log.unit ? `, ${log.unit}` : ''}`}><input type="number" inputMode="decimal" step="any" required value={value} onInput={(e) => setValue(e.currentTarget.value)} /></Field>}
        {log?.kind === 'reading' && <Field label="Minutes"><input type="number" inputMode="numeric" min="1" max="600" step="1" required value={value} onInput={(e) => setValue(e.currentTarget.value)} /></Field>}
        {log && <Field label="Time"><input type="time" value={time} required onInput={(e) => setTime(e.currentTarget.value)} /></Field>}
        {err && <p class="notice err" role="alert">{err}</p>}
        <div class="sheet-actions">
          {task && <button class="textbtn danger" type="button" disabled={busy} onClick={() => run(() => api.dropTask(task.id))}>Delete task</button>}
          <button class="key go" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
        </div>
      </form>
    </Sheet>
  )
}
