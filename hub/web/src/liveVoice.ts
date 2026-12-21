// Folds Deepgram live-transcription messages into what the sheet's text box shows.
export interface Live { finals: string[]; interim: string }
export const emptyLive = (): Live => ({ finals: [], interim: '' })

// Results with is_final append their segment; other Results replace the interim line.
// speech_final only marks an utterance end (it arrives on an is_final message), so it adds nothing.
// Metadata / UtteranceEnd / SpeechStarted / anything unparseable leaves the state as it was.
export function foldDeepgram(s: Live, raw: string): Live {
  let m: { type?: string; is_final?: boolean; channel?: { alternatives?: { transcript?: unknown }[] } }
  try { m = JSON.parse(raw) } catch { return s }
  if (!m || m.type !== 'Results') return s
  const t = m.channel?.alternatives?.[0]?.transcript
  const text = typeof t === 'string' ? t.trim() : ''
  if (m.is_final === true) return { finals: text ? [...s.finals, text] : s.finals, interim: '' }
  return { finals: s.finals, interim: text }
}

// base = whatever was typed before tapping Tap to talk.
export const liveText = (s: Live, base = ''): string => [base.trim(), ...s.finals, s.interim].filter(Boolean).join(' ')
// What gets submitted: spoken words only count, so a typed prefix alone is not a transcript.
export const spoken = (s: Live): boolean => s.finals.length > 0 || s.interim !== ''
