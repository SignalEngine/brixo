// Words and small rules of Learn languages (plan brixo-learn-languages). Pure: no hooks, no fetching.
import type { LearnState, PageLang } from './types'

export const RUSSIAN: PageLang = { code: 'ru', name: 'Russian', spoken: 'Russian' }
const KEY = 'page-lang'
/** The last language this device saw, so the title is right before the Hub answers. Never seen one: null, "Learn languages". */
export const savedLang = (): PageLang | null => { try { const l = JSON.parse(localStorage.getItem(KEY) ?? 'null') as PageLang | null; return typeof l?.spoken === 'string' && typeof l.code === 'string' ? l : null } catch { return null } }
let now: PageLang | null = savedLang()
/** The language on screen, set by whoever fetched it; null = none picked, or not known yet. */
export const pageLang = (): PageLang => now ?? { code: '', name: 'your language', spoken: 'your language' }
const watchers = new Set<() => void>()
/** For the parts that show the name but did not fetch it (the page title, the desk menu). */
export const watchPageLang = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn) } }
export const setPageLang = (l: PageLang | null | undefined) => {
  if (l === undefined) return
  const changed = l?.spoken !== now?.spoken
  now = l
  try { localStorage.setItem(KEY, JSON.stringify(l)) } catch { /* no storage: the name comes with the Hub's answer */ }
  if (changed) watchers.forEach((f) => f())
}
export const lessonName = (): string => (now ? now.spoken : 'Learn languages')

/** The Home tile's words while there is nothing to count. */
export const tileStatus = (s: LearnState): string | null =>
  !s.language ? 'pick one' : s.state === 'making' ? 'making…' : s.state === 'failed' ? 'needs you' : s.made > 0 && !s.started ? 'ready' : null
export const langOf = (s: LearnState): PageLang | null => {
  const l = s.languages.find((x) => x.code === s.language)
  return l ? { code: l.code, name: l.name, spoken: l.spoken } : null
}

export const MAKE_MIN = 1 // from the measured real run; shown as "about a minute"
export const HINTS: Record<string, string> = { 'es-ES': 'Spain', 'es-419': 'Mexico and South America', 'pt-BR': 'Brazil', 'pt-PT': 'Portugal' }
export const NOT_YET = "Arabic, Hebrew, Chinese, Japanese and Thai don't work yet."
export const WHICH_SUB = 'Up to three questions, then about a minute while your lessons are made. 3 new cards a day, about 5 minutes.'
export const REASONS: [string, string][] = [['travel', 'Travel'], ['family', 'Family and friends'], ['work', 'Work'], ['chat', 'Everyday chat']]
export const NOTE_LABEL = 'Anything that would make it fit you? (optional)'
export const nameOf = (s: LearnState, code: string): string => s.languages.find((l) => l.code === code)?.spoken ?? code

export const STEP_LINES = ['Step 1 of 3: Writing the first cards', 'Step 2 of 3: Checking them', 'Step 3 of 3: Testing the voice']
export const stepLine = (step: LearnState['step']) => STEP_LINES[step === 'voice' ? 2 : step === 'checking' ? 1 : 0]
export const AI_LINE = 'Your AI makes these lessons and a second AI check removes the ones it doubts. A mistake can still slip through.'

/** The lines above "Start", after the voice test. Empty = all works. */
export const voiceLines = (s: Pick<LearnState, 'sound' | 'mic' | 'note'>, spoken: string): string[] =>
  !s.sound ? [s.note ?? '', 'Read the sounds line under each word. Capitals are the loud part.'].filter(Boolean)
    : !s.mic ? [`I can say it, but I can't check your ${spoken} yet. Listen, say it out loud, then tap Next.`] : []

export const SIGNED_OUT = "Claude is not signed in on the Hub's computer."
export const LIMIT = "Claude's usage limit is reached. Try again later."
export const LIMIT_LINE = "Claude's usage limit is reached. It resets by itself, usually within a few hours. We try again by ourselves every hour, or tap Try again."
export const stillStuck = (computer: string) => `Still stuck? On ${computer}, open Claude and say: my Brixo lessons are paused, run hub learn status and fix it.`

/** Sign-in step 1 for each computer, one action a line; steps 2 to 4 are the same for both. */
export const STEP_ONE = {
  own: ['Go to that computer.', 'On Windows: open PowerShell.', 'On Mac or Linux: open Terminal.', 'It is the black window you used on setup day.'],
  rented: ['On your own computer open Terminal (on Windows: PowerShell).', 'Type ssh, a space, and the login your server company gave you, like name@1.2.3.4.', 'Press Enter.', 'If it asks yes or no, type yes.', 'If it asks for a password, type your server password: nothing shows while you type, that is normal. Press Enter.', 'Use the same login as on setup day, or Brixo will not see the sign-in.', "Lost the login? Sign in on the server company's website and look for a button that opens the server's screen (often \"Console\"): it opens the same black window."],
}
export const SIGN_STEPS = ['Type this and press Enter: claude', 'Type /login and press Enter.', "Pick 'Claude account with subscription'. Only if you pay for Claude by use, pick the one that says 'API usage billing'.", 'It takes about 2 minutes. A web page opens, or it shows a link to open. Sign in there.', 'If it shows a code, copy it back into the Terminal.', 'When it says the login worked, come back here and tap Try again.']
export const UNDER_STEPS = ["Can't get to it now? Nothing is lost. Do this when you can.", 'Stuck on a step? The Claude app on your phone still works. Ask it about that step.']
export const copyMessage = (computer: string, rented: boolean) => `Hi, my desk robot Brixo runs on ${computer} and its Claude login has run out. Please open a terminal there, run claude, type /login and then send me the sign-in link it shows. I sign in on my phone and send you the code it gives me. Paste the code into the terminal. ${rented ? 'It is a rented server. I will give you its login by phone, not in this message.' : 'You need to be at that computer.'} At /login pick 'Claude account with subscription'. Keep the window open until I send the code. It takes about 5 minutes. Tell me when it's done, then I tap Try again in the app.`
export const UNDER_COPY = ['They send you a link. Open it, sign in, then send them the code it shows.', "They need to be able to use that computer. You sign in yourself with the link they send, so your password stays with you. When they say it's done, tap Try again. If they can't get on, the person who set Brixo up, or the server company's help page, can."]

/** "It comes up today." or the weekday: today's new cards may be used up. */
export const comesUp = (newLeft: number, at: number) => `It comes up ${newLeft > 0 ? 'today' : new Date(at + 86_400_000).toLocaleDateString('en-GB', { weekday: 'long' })}.`
