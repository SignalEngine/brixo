// The desk robot's moods. No imports: the web face tests read this file too.
export const MOODS = ['happy', 'proud', 'excited', 'calm', 'thinking', 'curious', 'surprised', 'sorry', 'worried', 'sleepy', 'dead'] as const
export type Mood = typeof MOODS[number]

// Lily's voice tags (LILY_TAGS in ai.ts) and the mood each one stands for when the model wrote no mood tag.
const VOICE_MOOD: Record<string, Mood> = { warm: 'happy', dry: 'happy', playfully: 'happy', laughs: 'happy', excited: 'excited', curious: 'curious', gently: 'sorry', concerned: 'worried', calm: 'calm', whispers: 'calm' }
const isMood = (s: string): s is Mood => (MOODS as readonly string[]).includes(s)

// The tags the model wrote before its lane word: a leading mood tag is taken out, the rest stay for the voice.
export function splitMood(preLaneTags: string): { mood: Mood | null; rest: string } {
  const m = /^\s*\[([a-z]+)\]\s*/i.exec(preLaneTags)
  const tag = m?.[1].toLowerCase()
  return m && tag && isMood(tag) ? { mood: tag, rest: preLaneTags.slice(m[0].length) } : { mood: null, rest: preLaneTags }
}

export function moodOfVoice(text: string): Mood {
  const m = /\[([a-z]+)\]/i.exec(text)
  return (m && VOICE_MOOD[m[1].toLowerCase()]) || 'calm'
}

// A mood tag written in the wrong place must never be read to the voice as a voice tag. excited, curious and calm are real voice tags and stay.
const MOOD_ONLY = new RegExp(`\\[(?:${MOODS.filter((m) => !(m in VOICE_MOOD)).join('|')})\\]\\s*`, 'gi')
export const stripMoodTags = (voice: string): string => voice.replace(MOOD_ONLY, '')
