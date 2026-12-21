// Where the owner lives, for the weather, the heat extra of the water goal and the food order.
// HOME_LAT + HOME_LON (and optional HOME_NAME) win; with neither set the default place is used.
// Only one of the pair, a non-number or a number out of range = no place (null), never the default.
export type Place = { name: string | null; lat: number; lon: number }
type Env = Record<string, string | undefined>

export const DEFAULT_HOME: Place | null = null
export const DEFAULT_ORDER_PLACE: { lat: string; lng: string } | null = null

const coord = (v: string | undefined, max: number): number | null => {
  const s = v?.trim()
  if (!s || !/^-?\d+(\.\d+)?$/.test(s)) return null
  const n = Number(s)
  return Math.abs(n) <= max ? n : null
}
const set = (v: string | undefined): boolean => !!v?.trim()

/** Names the keys that are wrong or half set, or null when the place settings are fine (or not set at all). */
export function placeProblems(env: Env = process.env): { pair: 'HOME' | 'UBER'; problem: string }[] {
  const out: { pair: 'HOME' | 'UBER'; problem: string }[] = []
  for (const [pair, a, b] of [['HOME', 'HOME_LAT', 'HOME_LON'], ['UBER', 'UBER_LAT', 'UBER_LNG']] as const) {
    if (!set(env[a]) && !set(env[b])) continue
    for (const [k, max] of [[a, 90], [b, 180]] as const) {
      const problem = !set(env[k]) ? `${k} is missing: set ${a} and ${b} together` : coord(env[k], max) === null ? `${k} is not a valid ${k.endsWith('LAT') ? 'latitude (-90 to 90)' : 'longitude (-180 to 180)'}` : null
      if (problem) { out.push({ pair, problem }); break }
    }
  }
  return out
}
export const placeProblem = (env: Env = process.env): string | null => placeProblems(env)[0]?.problem ?? null

/** The key a cached forecast carries: it is only used again for the same coordinates. */
export const placeKey = (p: { lat: number; lon: number }): string => `${p.lat},${p.lon}`

export function homePlace(env: Env = process.env): Place | null {
  if (!set(env.HOME_LAT) && !set(env.HOME_LON)) return DEFAULT_HOME
  const lat = coord(env.HOME_LAT, 90), lon = coord(env.HOME_LON, 180)
  if (lat === null || lon === null) return null
  return { name: env.HOME_NAME?.trim() || null, lat, lon }
}

/** The place a food order is for: UBER_LAT + UBER_LNG, then the home place, then the default order place. */
export function orderPlace(env: Env = process.env): { lat: string; lng: string } | null {
  if (set(env.UBER_LAT) || set(env.UBER_LNG)) {
    const lat = coord(env.UBER_LAT, 90), lng = coord(env.UBER_LNG, 180)
    return lat === null || lng === null ? null : { lat: env.UBER_LAT!.trim(), lng: env.UBER_LNG!.trim() }
  }
  if (set(env.HOME_LAT) || set(env.HOME_LON)) {
    const h = homePlace(env)
    return h ? { lat: String(h.lat), lng: String(h.lon) } : null
  }
  return DEFAULT_ORDER_PLACE
}

export const NO_PLACE_WEATHER = "I don't know where you live yet. Ask your setup AI to add your place."
export const NO_PLACE_ORDER = 'I need your address first. Ask your setup AI to add your place.'
