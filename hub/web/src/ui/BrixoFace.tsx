import { useEffect, useState } from 'preact/hooks'
import type { Ref } from 'preact'
import { botName } from '../botName'

// Brixo's face as the talk key: a teal bezel round a black screen, two square eyes and a mouth (look B).
// The lively states are CSS only (app.css, `.brixo`); they run unless the class `still` is set (reduced motion).
export type FaceSize = 'home' | 'page' | 'talk'
export type FaceMood = 'idle' | 'grin' | 'doze' | 'listen'
export const DOZE_MS = 90_000 // no pointer or key input for this long: he dozes
export const GRIN_MS = 1200
const QUERY = '(prefers-reduced-motion: reduce)'

// Any task completion calls this; the face grins.
export const reactToTask = () => window.dispatchEvent(new CustomEvent('brixo:react', { detail: { mood: 'grin' } }))

// `listening`: eyes widen and stop blinking while he is being typed to. `cheer`: a counter; each change makes this face grin (the chat header's own face, not the bar's).
export function BrixoFace(p: { size: FaceSize; onTalk?: (ev?: MouseEvent) => void; isNew?: boolean; listening?: boolean; cheer?: number; btn?: Ref<HTMLButtonElement>; decor?: boolean }) {
  const [still, setStill] = useState(() => matchMedia(QUERY).matches)
  const [mood, setMood] = useState<FaceMood>('idle')
  useEffect(() => {
    const mq = matchMedia(QUERY)
    const onMq = () => setStill(mq.matches)
    mq.addEventListener?.('change', onMq)
    let doze = 0, grin = 0
    const rest = () => { clearTimeout(doze); doze = window.setTimeout(() => setMood('doze'), DOZE_MS) }
    const wake = () => { setMood((m) => (m === 'doze' ? 'idle' : m)); rest() }
    const react = (e: Event) => {
      if ((e as CustomEvent<{ mood?: string }>).detail?.mood !== 'grin') return
      clearTimeout(grin); setMood('grin'); grin = window.setTimeout(() => setMood('idle'), GRIN_MS); rest()
    }
    rest()
    window.addEventListener('pointerdown', wake); window.addEventListener('keydown', wake); window.addEventListener('brixo:react', react)
    return () => {
      clearTimeout(doze); clearTimeout(grin); mq.removeEventListener?.('change', onMq)
      window.removeEventListener('pointerdown', wake); window.removeEventListener('keydown', wake); window.removeEventListener('brixo:react', react)
    }
  }, [])
  useEffect(() => {
    if (!p.cheer) return
    const t = window.setTimeout(() => setMood('idle'), GRIN_MS)
    setMood('grin')
    return () => clearTimeout(t)
  }, [p.cheer])
  const shown: FaceMood = mood === 'grin' ? 'grin' : p.listening ? 'listen' : mood
  const label = p.isNew ? `Talk to ${botName()}, new messages` : `Talk to ${botName()}`
  const cls = `brixo brixo-${p.size} is-${shown}${still ? ' still' : ''}`
  const screen = (
    <span class="bx-screen" aria-hidden="true">
      <span class="bx-eyes"><i class="bx-eye" /><i class="bx-eye" /></span>
      <i class="bx-mouth" />
    </span>
  )
  if (p.decor) return <span class={cls} aria-hidden="true">{screen}</span> // a picture of him, not the talk key
  return (
    <button class={cls} type="button" aria-label={label} onClick={p.onTalk} ref={p.btn}>
      {screen}
      {p.isNew && <span class="led brixo-led" aria-hidden="true" />}
    </button>
  )
}
