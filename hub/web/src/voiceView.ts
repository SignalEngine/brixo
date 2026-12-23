import type { VoiceOption } from './types.js'

export const optionLabel = (v: VoiceOption) => (v.about ? `${v.name}, ${v.about}` : v.name)

export const playLabel = (v: VoiceOption | undefined, playing: boolean) => (playing ? `Stop sample of ${v?.name ?? 'voice'}` : `Play sample of ${v?.name ?? 'voice'}`)

