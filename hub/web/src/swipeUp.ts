export type Swipe = { x0: number; y0: number; x1: number; y1: number; ms: number; w: number; h: number }
const SWIPE_MS = 600, UP_VMIN = 0.12, HOME_STRIP_PX = 24

// A swipe up that opens the chat typing box. 'quarter': it starts in the bottom quarter of the screen (the face). 'bar': it starts on the bottom bar (Life Hub pages), since a swipe up from the lower page is a scroll there.
export function typingSwipe(s: Swipe, zone: 'quarter' | 'bar', barTop?: number): boolean {
  const up = s.y0 - s.y1
  if (s.ms > SWIPE_MS || up < UP_VMIN * Math.min(s.w, s.h) || up <= Math.abs(s.x1 - s.x0)) return false
  if (s.y0 > s.h - HOME_STRIP_PX) return false // the phone's own home-gesture strip
  return zone === 'quarter' ? s.y0 >= 0.75 * s.h : barTop !== undefined && s.y0 >= barTop
}

// The dock element a swipe may start on, or null: a target outside .dock, or inside a .scrim sheet (even one nested in the dock), starts no swipe.
export function dockSwipeStart(target: EventTarget | null): Element | null {
  if (!(target instanceof Element) || target.closest('.scrim')) return null
  return target.closest('.dock')
}
