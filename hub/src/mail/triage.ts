import type { Answers } from './questions.js'

export type MailAction = 'trash' | 'receipt' | 'book' | 'newsletter' | 'needs_reply' | 'important' | 'none'

export interface Decision {
  action: MailAction
  labels: string[] // Hub labels to add (side label included)
  archive: boolean
  side: 'work' | 'life'
  sideLabel: 'work' | 'life' | null
  project: string | null
  deadline: boolean
  dated: 'parcel' | 'bill' | null // a delivery or a bill with a date worth extracting
}

export const LABEL = { receipt: 'Hub/Receipts', book: 'Hub/Books', newsletter: 'Hub/Newsletters', needs_reply: 'Hub/Needs reply', work: 'Hub/Work', life: 'Hub/Life' } as const
export const ALL_LABELS = Object.values(LABEL)

const YES = 0.7, NO = 0.3
const yes = (p: number) => p >= YES
const no = (p: number) => p < NO

const top = (o: Record<string, number>) => Object.entries(o).sort((a, b) => b[1] - a[1])[0] as [string, number] | undefined

// Senders with their own app (Robin 2026-10-29): never "needs reply" or "important", still filed if a receipt/newsletter.
export const QUIET_SENDERS = [] as RegExp[]
export const isQuiet = (addr: string) => QUIET_SENDERS.some((r) => r.test(addr))

// Hub labels and archive flag for an action; the one place decide and a relabel both read.
export function labelsFor(action: MailAction, sideLabel: 'work' | 'life' | null): { labels: string[]; archive: boolean } {
  const labels: string[] = []
  if (action !== 'trash') {
    if (action === 'receipt' || action === 'book' || action === 'newsletter' || action === 'needs_reply') labels.push(LABEL[action])
    if (sideLabel) labels.push(LABEL[sideLabel])
  }
  return { labels, archive: action === 'receipt' || action === 'book' || action === 'newsletter' }
}

// override: a sender rule's action, applied instead of the answers' verdict (quiet senders are still clamped).
export function decide(a: Answers, safeSender: boolean, quietSender = false, override?: MailAction): Decision {
  const { p } = a
  let action: MailAction = 'none'
  if (override) action = override
  else if (p.spam >= 0.9 && no(p.important) && no(p.needsReply) && !safeSender) action = 'trash'
  else if (yes(p.receipt)) action = 'receipt'
  else if (yes(p.bookAlert)) action = 'book'
  else if (yes(p.newsletter) && !yes(p.needsReply) && !yes(p.important)) action = 'newsletter'
  else if (yes(p.needsReply)) action = 'needs_reply'
  else if (yes(p.important)) action = 'important'
  if (quietSender && (action === 'needs_reply' || action === 'important')) action = 'none'

  const s = top(a.side)
  const sideLabel = s && s[1] >= YES && (s[0] === 'work' || s[0] === 'life') ? s[0] : null
  const proj = top(a.project)
  return {
    action, ...labelsFor(action, sideLabel),
    side: sideLabel ?? 'life', sideLabel, project: yes(p.aboutProject) && proj ? proj[0] : null, deadline: yes(p.deadline),
    dated: action === 'trash' ? null : yes(p.billDue) ? 'bill' : yes(p.delivery) ? 'parcel' : null,
  }
}
