// Whole-line fixes for Deepgram's repeat mishearings of Robin's commands (Teach Jarvis clips run 20261117-125327 + live talk, 2026-11-17).
// Whole line only: "I like that" stays; only a bare "Like that." becomes "lights out".
const FIX: [RegExp, string][] = [
  [/^like that$/, 'lights out'],
  [/^over the (kitchen|bedroom|bathroom|living room|lounge|hall|hallway|office)$/, 'hoover the $1'],
  [/^down stretching$/, 'done stretching'],
  [/^(?:quiet load|quad mode)$/, 'quiet mode'],
  [/^go ahead mode$/, 'talk mode'],
  [/^nick cancel that$/, 'no cancel that'],
  [/^how did i treat$/, 'how did i sleep'],
  // Confirmed by Robin 2026-11-29 from the 15-29 Nov talk turns (1224, 1252, 1157, 1176, 1207, 1831, 1864).
  [/^(?:lucknow|lighter)$/, 'lights out'],
  [/^(?:set time up|khanna sat|kana sat) for (\w+) minutes?$/, 'set a timer for $1 minutes'],
  [/^captain oppenheimer$/, 'set a timer'],
  [/^(?:mild|book mode)$/, 'quiet mode'],
]
export function fixHeard(text: string): string {
  const k = text.toLowerCase().replace(/[.,!?]/g, '').replace(/\s+/g, ' ').trim()
  for (const [re, to] of FIX) if (re.test(k)) return k.replace(re, to)
  return text
}
