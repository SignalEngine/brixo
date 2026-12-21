import type { ReminderItem } from './types'

export interface ReminderForm { text: string; repeats: boolean; days: string[]; date: string; time: string; belowWater?: boolean }

export const blankReminder: ReminderForm = { text: '', repeats: false, days: [], date: '', time: '' }

// A listed reminder -> the form fields: `at` is London "YYYY-MM-DD HH:MM", `repeatSpec` the days + time.
export const reminderToForm = (r: ReminderItem): ReminderForm => {
  if (r.repeatSpec) return { text: r.text, repeats: true, days: [...r.repeatSpec.days], date: '', time: r.repeatSpec.time, ...(r.belowWater ? { belowWater: true } : {}) }
  const [date = '', time = ''] = (r.at ?? '').split(' ')
  return { text: r.text, repeats: false, days: [], date, time, ...(r.belowWater ? { belowWater: true } : {}) }
}

// The form's when-fields in the shape the API takes, or the message to show.
export const reminderWhen = (f: ReminderForm): { error: string } | { at: string } | { repeat: { days: string[]; time: string } } => {
  if (f.repeats) return f.days.length ? { repeat: { days: f.days, time: f.time } } : { error: 'Pick at least one day' }
  return f.date && f.time ? { at: `${f.date} ${f.time}` } : { error: 'Pick a date and a time' }
}
