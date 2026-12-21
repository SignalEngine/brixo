// Horizontal swipe on the clock face: left -> Own projects, right -> Client. Vertical wins ties, so scrolling never switches lane.
export function swipeLane(d: { dx: number; dy: number }): 'client' | 'own' | null {
  if (Math.abs(d.dx) < 40 || Math.abs(d.dx) <= Math.abs(d.dy)) return null
  return d.dx < 0 ? 'own' : 'client'
}
