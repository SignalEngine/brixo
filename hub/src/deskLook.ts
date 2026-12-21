import type { Ai } from './ai.js'
import type { Result } from './ingest.js'

// "What's this?" at the desk: a photo note is always saved, so react unless something more was (a meal, a task) or a yes/no is open (Robin 12-06).
// Every field ingest reports a side effect in is read (review r2: kitchen rows, a grocery yes/no, Kindle, book pages ride in entryKeys/keys only).
export const lookReacts = (r: Pick<Result, 'saved' | 'entryKeys' | 'keys' | 'proposals' | 'choices'>): boolean =>
  r.saved.every((e) => 'kind' in e && e.kind === 'note') && r.entryKeys.every((k) => /^log_\d+$/.test(k)) && !r.keys?.length && !r.proposals?.length && !r.choices?.length

export function speakDeskLook(input: { ai: Pick<Ai, 'speak'>; words: string; result: Pick<Result, 'reply' | 'saved' | 'entryKeys' | 'keys' | 'proposals' | 'choices'>; now: string; mood?: string }): Promise<string> {
  return input.ai.speak({
    heard: input.words,
    reply: input.result.reply,
    now: input.now,
    ...(input.mood ? { mood: input.mood } : {}),
    ...(lookReacts(input.result) ? { react: true } : {}),
  })
}
