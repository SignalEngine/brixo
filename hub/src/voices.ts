export type Voice = { id: string; name: string; about: string; preview: string | null }
export type Voices = { list(): Promise<Voice[]> }

const TTL_MS = 60 * 60_000

// ElevenLabs v4 voices for the Settings picker, plus the voice in use so the picker never shows the wrong one. Cached an hour; a failure throws and keeps the last good cache.
export function createVoices(o: { key?: string; current?: () => string; fetch?: typeof fetch; now?: () => number }): Voices {
  const doFetch = o.fetch ?? fetch
  const now = o.now ?? Date.now
  let cache: { at: number; voices: (Voice & { v4: boolean })[] } | null = null
  const shown = (l: (Voice & { v4: boolean })[]): Voice[] => l.filter((v) => v.v4 || v.id === o.current?.()).map(({ v4: _v4, ...v }) => v)
  return {
    async list() {
      if (!o.key) return []
      if (cache && now() - cache.at < TTL_MS) return shown(cache.voices)
      const res = await doFetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': o.key }, signal: AbortSignal.timeout(15_000) })
      if (!res.ok) throw new Error(`voices ${res.status}`)
      const j = (await res.json()) as { voices?: { voice_id: string; name: string; preview_url?: string | null; high_quality_base_model_ids?: string[] | null }[] }
      const voices = (j.voices ?? []).map((v) => {
        const i = v.name.indexOf(' - ')
        return { id: v.voice_id, name: i < 0 ? v.name : v.name.slice(0, i), about: i < 0 ? '' : v.name.slice(i + 3), preview: v.preview_url ?? null, v4: (v.high_quality_base_model_ids ?? []).some((m) => m.startsWith('eleven_v4')) }
      }).sort((a, b) => a.name.localeCompare(b.name))
      cache = { at: now(), voices }
      return shown(voices)
    },
  }
}
