import type { ReminderForm } from '../reminderForm'
import { Field } from './Fields'

const DAY_IDS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']
const DAY_LABELS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']

export function ReminderFields(p: { value: ReminderForm; onChange: (patch: Partial<ReminderForm>) => void }) {
  const { value: v, onChange } = p
  return <>
    <Field label="Remind me to"><input type="text" value={v.text} required onInput={(e) => onChange({ text: e.currentTarget.value })} autocomplete="off" /></Field>
    <div class="segc" role="radiogroup" aria-label="When">
      <button type="button" role="radio" aria-checked={!v.repeats} onClick={() => onChange({ repeats: false })}>Once</button>
      <button type="button" role="radio" aria-checked={v.repeats} onClick={() => onChange({ repeats: true })}>Repeats</button>
    </div>
    {v.repeats
      ? <div class="chips" role="group" aria-label="Days">
          {DAY_IDS.map((d, i) => (
            <button key={d} class="chipbtn" type="button" aria-pressed={v.days.includes(d)} onClick={() => onChange({ days: v.days.includes(d) ? v.days.filter((x) => x !== d) : [...v.days, d] })}>{DAY_LABELS[i]}</button>
          ))}
        </div>
      : <Field label="Date"><input type="date" value={v.date} onInput={(e) => onChange({ date: e.currentTarget.value })} /></Field>}
    <Field label="Time"><input type="time" value={v.time} onInput={(e) => onChange({ time: e.currentTarget.value })} /></Field>
    <label class="check-row"><input type="checkbox" checked={!!v.belowWater} onChange={(e) => onChange({ belowWater: e.currentTarget.checked })} /> Only if I'm behind on water</label>
  </>
}
