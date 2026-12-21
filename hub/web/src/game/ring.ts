// How far through the current level: 0 at the start (50*(level-1)^2 xp), 1 at the next level's threshold.
export function ringFrac(xp: number, level: number, nextLevelXp: number): number {
  const start = 50 * (level - 1) ** 2, span = nextLevelXp - start
  return span > 0 ? Math.max(0, Math.min(1, (xp - start) / span)) : 0
}

// Progress inside a stat's current level: stat level L spans 20(L-1)^2 .. 20L^2 xp (hub/src/game/rules.ts).
export function statFrac(xp: number, level: number): number {
  const lo = 20 * (level - 1) ** 2, hi = 20 * level ** 2
  return Math.max(0, Math.min(1, (xp - lo) / (hi - lo)))
}
