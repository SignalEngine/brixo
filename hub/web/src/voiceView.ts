import type { Settings, VoiceOption } from './types.js'

export const optionLabel = (v: VoiceOption) => (v.about ? `${v.name}, ${v.about}` : v.name)

export const playLabel = (v: VoiceOption | undefined, playing: boolean) => (playing ? `Stop sample of ${v?.name ?? 'voice'}` : `Play sample of ${v?.name ?? 'voice'}`)

// voice_id goes up only when he picked a different voice; the settings GET returns it blank by default, which the server would reject.
// loadedMood: the mood the sheet loaded. Unchanged → not sent, so an open sheet can't undo a mood set by voice meanwhile.
// loaded: the settings the sheet loaded. Only keys he changed go up, so a key he never touched keeps following its default (water_nudge follows health).
export const settingsPayload = (s: Settings, voicePick: string, loadedMood?: string, loaded?: Settings): Partial<Settings> => {
  const { voice_id: _drop, owner_name: _owner, accent: _accent, body: _body, features: _features, brixo_mood, ...rest } = s // features is read only (set with `hub features`); the sheet does not edit owner_name; look.ts alone writes accent and body
  const all = { ...rest, assistant_name: s.assistant_name.trim(), ...(brixo_mood !== undefined && brixo_mood !== loadedMood ? { brixo_mood } : {}) }
  const was = loaded as unknown as Record<string, unknown> | undefined
  const clean = was ? Object.fromEntries(Object.entries(all).filter(([k, v]) => k === 'brixo_mood' || v !== was[k])) as Partial<Settings> : all
  return voicePick ? { ...clean, voice_id: voicePick } : clean
}
