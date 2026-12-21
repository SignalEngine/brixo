import type { Review } from './types'

export const NO_REVIEW = 'No review yet — it arrives Sunday 19:00.'

// What the streak sheet's "Weekly review" section shows: undefined = still loading, null = none yet.
export function reviewView(r: Review | null | undefined): { label: string | null; text: string } {
  if (r === undefined) return { label: null, text: '' }
  if (r === null) return { label: null, text: NO_REVIEW }
  // The text already opens with "Week of …"; the label says when it was written, so a fresh write visibly changes it.
  const when = new Date(r.createdAt).toLocaleString('en-GB', { weekday: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London' })
  return { label: `Written ${when.replace(',', '')}`, text: r.text }
}

const HEADINGS = new Set(['Done', 'Slipped', 'Time', 'Body'])

// Splits the review text into headings and lines; the opening "Week of …" line moves into the meta label.
export function reviewLines(text: string): { week: string | null; lines: { heading: boolean; text: string }[] } {
  const all = text.split('\n').map((l) => l.trim()).filter(Boolean)
  const week = all[0]?.startsWith('Week of') ? all.shift()! : null
  return { week, lines: all.map((l) => ({ heading: HEADINGS.has(l), text: l })) }
}
