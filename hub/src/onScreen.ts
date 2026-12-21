// What the desk face is showing from a menu pick, kept outside the talk session (as desk quiet mode is) so the next "Hey Jarvis" knows it.
// It also says whether a menu card still being built is still wanted: one generation for every session, moved on by anything that takes the face.
export type OnScreen = { app: string; at: number; text: string } // at: the talk clock when the card was sent
export type ScreenHolder = {
  get(): OnScreen | null
  set(v: OnScreen | null): void
  take(): number // something else has the face (any other card, a newer pick, a new menu): what was on it is forgotten. The new generation.
  gen(): number
  menu(): void   // a new menu is up: take(), and nothing is closed any more
  close(): void  // he closed the loading card on the face
  closed(): boolean
}
export function createOnScreen(): ScreenHolder {
  let cur: OnScreen | null = null, gen = 0, closed = false
  const take = () => { cur = null; return ++gen }
  return { get: () => cur, set: (v) => { cur = v }, take, gen: () => gen, menu: () => { take(); closed = false }, close: () => { closed = true }, closed: () => closed }
}
