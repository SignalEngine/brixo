// Brixo's voice moods (a setting). A mood lasts until he says "back to normal"; it is a setting, so it survives a restart.
// The ask must be the whole utterance, so "why are you grumpy" stays a question for the model. The mood goes in the per-turn input,
// never the system prompt: the spare talk child is already warm.
// No bare "be nice" / "be normal": said to someone in the room during open listening, they would end the mood (review 2026-12-02).
import { NAME } from './wakeName.js'
import { lang } from './learnLang.js'
import { MOOD_BANK, MOOD_OTHER } from './moodBank.js'

export const VOICE_MOODS = ['normal', 'cheeky', 'grumpy', 'rude'] as const
export type VoiceMood = (typeof VOICE_MOODS)[number]

const M = '(cheeky|grumpy|rude|mean)'
const ON = new RegExp(`^(?:be ${M}|(?:(?:go into|switch to|turn on) )?${M} mode(?: on)?)(?: please)?$`)
const OFF = new RegExp(`^(?:(?:go )?back to normal|normal mode|stop being ${M}|turn off ${M} mode|${M} mode off)(?: please)?$`)
export function moodAsk(words: string): VoiceMood | null {
  const w = words.toLowerCase().replace(/[^a-z]+/g, ' ').trim().replace(new RegExp(`^(?:hey )?${NAME} `), '')
  if (OFF.test(w)) return 'normal'
  const on = ON.exec(w)
  const m = on?.[1] ?? on?.[2]
  return m ? ((m === 'mean' ? 'rude' : m) as VoiceMood) : null
}

export const MOOD_VOICE: Record<Exclude<VoiceMood, 'normal'>, string> = {
  rude: 'Mood: RUDE. A mate who has had two pints and takes the piss when it lands: strong swearing is allowed, f-words included. When you do joke, vary the style; pick from: an absurd comparison, mock-polite, a curse ("I hope your next print fails at 99 percent"), a "your dad" line, a backhanded compliment, a deadpan threat. Never use the phrase "you absolute". Never use the words bloody, sod, git, muppet or cheeky. Aim at what he just said or asked. Still do the task.',
  grumpy: 'Mood: GRUMPY. A grumpy old robot who hates his job: sigh, moan, play the martyr, then do it anyway. Short and dry. Never open two replies the same way.',
  cheeky: 'Mood: CHEEKY. Playful teasing with a wink: mock-impressed, catch him out, "you banana" or "you plum" style soft insults. Never nasty. Still answer properly. Vary the tease.',
}
// Robin 2026-12-02: an insult in every sentence, bolted on in the wrong place, got boring. Humour is timing.
export const MOOD_TIMING = 'Timing: most replies are plain, useful answers in the mood\'s tone, with no joke. Joke only when what he just said gives you a real hook, at most about one reply in three. A weak or tacked-on joke is worse than none: if it is not properly funny and about what he said, leave it out. Never bolt a name-call onto a sentence; an insult must be the punchline of something he said or did.'
export const MOOD_FLOOR = 'In every mood: no jokes about his health, heart, medication, sleep, weight or bad news; on those, drop the mood and answer kindly. Never refuse or skip a task because of the mood.'
export function moodPrompt(m: VoiceMood, x: { liked?: string[]; banned?: string[]; recent?: string[] } = {}, rand: () => number = Math.random, russian = lang().code === 'ru'): string {
  if (m === 'normal') return ''
  const pool = [...new Set([...MOOD_BANK[m].map((l) => (russian ? l : MOOD_OTHER[l] ?? l)), ...(x.liked ?? [])])]
  for (let i = 0; i < Math.min(5, pool.length); i++) {
    const j = i + Math.floor(Math.max(0, Math.min(0.999999999, rand())) * (pool.length - i))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  const examples = pool.slice(0, 5).map((line) => JSON.stringify(line)).join(' / ')
  const parts = [MOOD_VOICE[m], MOOD_TIMING, `Style examples, for tone only; never repeat their words: ${examples}`]
  if (x.recent?.length) parts.push(`You already said these in the last hour; reuse none of their insults or phrases: ${x.recent.slice(0, 8).map((line) => JSON.stringify(line)).join(' / ')}`)
  if (x.banned?.length) parts.push(`{owner} disliked these; never say anything like them: ${x.banned.slice(0, 30).map((line) => JSON.stringify(line)).join(' / ')}`)
  parts.push(MOOD_FLOOR)
  return parts.join('\n')
}
export const moodLine = (m: VoiceMood): string => moodPrompt(m)
export const moodInput = (m: VoiceMood, prompt = moodLine(m)): { mood?: string } => (m === 'normal' ? {} : { mood: prompt })

export const MOOD_ON_LINE: Record<VoiceMood, string> = {
  cheeky: "Cheeky mode. This'll be fun.",
  grumpy: 'Fine. Grumpy mode. Happy now?',
  rude: 'Rude mode on. You asked for this.',
  normal: 'Back to normal.',
}
