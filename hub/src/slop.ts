import { fetchPage as realFetchPage } from './fetchPage.js'
import { JEV_MODEL } from './mail/questions.js'

// "Is this slop?" for anything Robin shares: a link or pasted text. Jev answers the signals, code decides the verdict.
const ENDPOINT = 'https://api.typesafe.ai/v1/systemone'
export const SLOP_MAX_INPUT = 20_000
const MIN_TEXT = 40
const SEND_TEXT = 3000

const noul = (instructions: string, t: string, f: string) => ({ type: 'noul', instructions, criteria: { true: t, false: f } })

// slop keeps the feed's wording, so the check and the feed filter agree; the rest are the reasons.
export const SLOP_QUESTIONS = {
  slop: noul('Does `item` read as AI-generated filler?', 'Generic, padded or auto-generated content with nothing specific to say', 'Written with a point of view or real specifics'),
  noSpecifics: noul('Does `item` lack concrete specifics?', 'No names, numbers, real examples or first-hand detail; it could be about anyone or anything', 'It names real things: people, numbers, examples or something the author did'),
  padded: noul('Is `item` padded out?', 'The same point is restated, or sentences add nothing', 'Every part adds something new'),
  stockPhrasing: noul('Does `item` use stock AI phrasing?', 'Phrases like "in today\'s fast-paced world", "delve", "it\'s not X, it\'s Y", "game-changer", or a tidy moral at the end', 'It reads in a person\'s own voice'),
  ad: noul("Is `item` itself an advert, made to sell another company's product?", "The post exists to sell someone else's product: a paid ad, or a sponsored showcase of that product", 'A normal post, even with a sponsor mention or affiliate link; or the author showing their own work'),
} as const
type SlopNoul = keyof typeof SLOP_QUESTIONS
const NOULS = Object.keys(SLOP_QUESTIONS) as SlopNoul[]
const REASON: Record<Exclude<SlopNoul, 'slop'>, string> = { noSpecifics: 'no concrete specifics', padded: 'padded with repeats', stockPhrasing: 'stock AI phrasing', ad: "it's an advert" }

export const YES = 0.7
export const NO = 0.3

export type SlopVerdict = 'slop' | 'unclear' | 'not slop'
export interface SlopResult { verdict: SlopVerdict; slop: number; reasons: string[]; checked: string }

export class SlopInputError extends Error {}

// Strict: a missing or out-of-range answer is an error, never a "no".
export function readSlop(raw: any): Record<SlopNoul, number> {
  const p = {} as Record<SlopNoul, number>
  for (const n of NOULS) {
    const v = raw?.[n]?.noul
    if (typeof v !== 'number' || !(v >= 0 && v <= 1)) throw new Error(`jev: bad answer for ${n}`)
    p[n] = v
  }
  return p
}

export function decideSlop(p: Record<SlopNoul, number>, checked: string): SlopResult {
  const verdict: SlopVerdict = p.slop > YES ? 'slop' : p.slop < NO ? 'not slop' : 'unclear'
  // A 'not slop' verdict carries no reasons, so the Why never contradicts it.
  const reasons = verdict === 'not slop' ? [] : (Object.keys(REASON) as (keyof typeof REASON)[]).filter((k) => p[k] > YES).map((k) => REASON[k])
  return { verdict, slop: p.slop, reasons, checked }
}

export function slopReply(r: SlopResult): string {
  const pct = `${Math.round(r.slop * 100)}%`
  const head = r.verdict === 'slop' ? `Slop (${pct}).` : r.verdict === 'not slop' ? `Not slop (${pct}).` : `Unclear (${pct}): could go either way.`
  const why = r.reasons.length ? ` Why: ${r.reasons.join(', ')}.` : ''
  return `${head}${why}\nChecked: ${r.checked}`
}

const URL_ONLY = /^https?:\/\/\S+$/i

export interface SlopCheck { check(input: string): Promise<SlopResult> }

export function createSlopCheck(key: string, d: { fetch?: typeof fetch; fetchPage?: (url: string) => Promise<{ title: string; text: string }> } = {}): SlopCheck {
  const doFetch = d.fetch ?? fetch
  const fetchPage = d.fetchPage ?? realFetchPage
  return {
    async check(input) {
      const s = input.trim()
      if (!s) throw new SlopInputError('Send a link or paste the text to check.')
      if (s.length > SLOP_MAX_INPUT) throw new SlopInputError('Too long: paste up to 20,000 characters.')
      let item: { title: string; text: string; source: string }
      if (URL_ONLY.test(s)) {
        let page: { title: string; text: string }
        try { page = await fetchPage(s) } catch { throw new SlopInputError("Couldn't read that page. Paste the text instead.") }
        item = { ...page, source: new URL(s).host }
      } else item = { title: '', text: s, source: 'pasted text' }
      // shortcut: script-only pages (YouTube, LinkedIn) fetch as almost no text; pasting the post works, a per-site reader would fix links.
      if (item.text.trim().length < MIN_TEXT) throw new SlopInputError('Not enough text to judge. Paste the post itself.')
      const state = { item: { title: item.title, text: item.text.slice(0, SEND_TEXT), source: item.source } }
      const res = await doFetch(ENDPOINT, {
        method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
        body: JSON.stringify({ state, model: JEV_MODEL, questions: SLOP_QUESTIONS }), signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`typesafe ${res.status}`)
      const j = (await res.json()) as { answers?: unknown }
      const label = item.title || item.text
      return decideSlop(readSlop(j.answers), label.length > 80 ? `${label.slice(0, 79)}…` : label)
    },
  }
}
