import type { Mail } from './gmail.js'
import { ownerName } from '../ai.js'

export const MAIL_QUESTIONS_VERSION = 3
export const JEV_MODEL = 'jev-latest'
export const ENDPOINT = 'https://api.typesafe.ai/v1/systemone'

// Set per user: replace these with your own projects
export const MAIL_PROJECTS: Record<string, { vault: string; description: string }> = {}

export const ownerProfile = (): string => `${ownerName()}: runs a small business (client work, contracts, colleagues) and has side projects. Personal side: friends, family, books, health.`

export const NOULS = ['spam', 'receipt', 'newsletter', 'needsReply', 'important', 'deadline', 'bookAlert', 'aboutProject', 'delivery', 'billDue'] as const
export type NoulName = (typeof NOULS)[number]

export const buildState = (m: Mail) => ({
  email: { from: m.from, replyTo: m.replyTo, to: m.to, subject: m.subject, date: m.date, hasUnsubscribeLink: m.hasUnsubscribeLink, body: m.body },
  james: ownerProfile(),
})

const noul = (instructions: string, t: string, f: string) => ({ type: 'noul', instructions, criteria: { true: t, false: f } })
const projectList = Object.entries(MAIL_PROJECTS).map(([k, p]) => `${k} (${p.description})`).join('; ') || 'none set up'

export const buildQuestions = () => { const n = ownerName(); return {
  spam: noul(`Is \`email\` spam: a scam, phishing, or bulk mail ${n} never signed up for?`, `A scam, phishing attempt, or bulk mail from a sender ${n} has no relationship with`, 'Mail from a person, a company he uses, or a list he joined'),
  receipt: noul('Is `email` a receipt, invoice, or order or payment confirmation?', 'A receipt, an invoice, or a confirmation of an order or payment', 'Anything else'),
  newsletter: noul('Is `email` a newsletter or marketing email sent to a mailing list?', 'A newsletter, promotion or digest sent to many subscribers', `A message written to ${n} personally, or a transactional email`),
  needsReply: noul(`Does \`email\` ask ${n} personally to reply or do something?`, `Someone who knows ${n}, or a company he deals with, asks him a question or asks him to do something`, `Nothing is asked of ${n}; or it is an automated mailing, a sales pitch, or a scam asking him to click, pay or hand over details`),
  important: noul(`Is \`email\` about a contract, a client job, or work ${n} is doing with a colleague?`, 'A contract, a client job, or joint work with a colleague', 'Unrelated to contracts, clients or colleagues'),
  deadline: noul(`Does \`email\` name a date or deadline ${n} must act by?`, `It states a date or deadline ${n} has to act by`, 'No date or deadline to act by'),
  bookAlert: noul(`Is \`email\` an alert about a new or discounted book from an author ${n} follows?`, 'A new-release or discount alert for a book', 'Not about a book release or book discount'),
  delivery: noul(`Does \`email\` give a date when a parcel or order will be delivered to ${n}?`, 'A courier or shop says when a parcel or order will arrive', 'No upcoming delivery; or it says the parcel was already delivered'),
  billDue: noul(`Does \`email\` say ${n} has a bill or payment due by a date?`, `A bill, invoice or payment ${n} must pay by a stated date`, 'Nothing to pay by a date; or it is a receipt for something already paid'),
  aboutProject: noul(`Is \`email\` about one of these projects: ${projectList}?`, 'It is about one of the listed projects', 'It is about none of them'),
  side: {
    type: 'choice', instructions: `Is \`email\` about ${n}'s work or his personal life?`,
    criteria: { work: 'business, clients, his products', life: 'personal, friends, shopping, books, health' },
  },
  project: {
    type: 'choice', instructions: 'Which project is `email` about?',
    criteria: { none: 'no project is set up', ...Object.fromEntries(Object.entries(MAIL_PROJECTS).map(([k, p]) => [k, p.description])) },
  },
} }

export interface Answers {
  p: Record<NoulName, number>
  side: Record<string, number>
  project: Record<string, number>
}

// Strict: a missing or out-of-range answer is an error, never a "no".
export function readAnswers(raw: any): Answers {
  const p = {} as Record<NoulName, number>
  for (const n of NOULS) {
    const v = raw?.[n]?.noul
    if (typeof v !== 'number' || !(v >= 0 && v <= 1)) throw new Error(`jev: bad answer for ${n}`)
    p[n] = v
  }
  const probs = (n: string) => {
    const o = raw?.[n]?.probabilities
    if (!o || typeof o !== 'object' || !Object.values(o).length || !Object.values(o).every((v) => typeof v === 'number')) throw new Error(`jev: bad answer for ${n}`)
    return o as Record<string, number>
  }
  return { p, side: probs('side'), project: probs('project') }
}

export interface Jev {
  ask(m: Mail): Promise<{ answers: Answers; raw: unknown; model: string; payload: string }>
}

export function createJev(key: string, doFetch: typeof fetch = fetch): Jev {
  return {
    async ask(m) {
      const payload = JSON.stringify({ state: buildState(m), model: JEV_MODEL, questions: buildQuestions() })
      const res = await doFetch(ENDPOINT, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: payload, signal: AbortSignal.timeout(8000) })
      if (!res.ok) throw new Error(`typesafe ${res.status}`)
      const j = (await res.json()) as { answers?: unknown; model?: unknown }
      return { answers: readAnswers(j.answers), raw: j.answers, model: String(j.model ?? JEV_MODEL), payload }
    },
  }
}
