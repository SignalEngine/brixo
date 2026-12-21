import { useEffect, useRef, useState } from 'preact/hooks'
import type { Block } from '../types'
import { mmss, remaining } from '../time'
import { reducedMotion, useNow } from '../useNow'
import { glowFlash, sparkRim, sparkTick } from '../ui/sparks'
import { Key } from '../ui/Key'
import { swipeLane } from '../swipe'

// 12 hour-style ticks over the wedge so a full disc reads as a clock, not a blob.
const TICKS = Array.from({ length: 12 }, (_, i) => {
  const a = (i / 12) * 2 * Math.PI
  return { x1: 90 + 72 * Math.sin(a), y1: 90 - 72 * Math.cos(a), x2: 90 + 84 * Math.sin(a), y2: 90 - 84 * Math.cos(a) }
})

// Wedge = time left, drawn clockwise from 12. frac 1 is a full disc.
export function wedgePath(frac: number): string {
  if (frac <= 0.0005) return ''
  if (frac >= 0.999) return 'M90 6 A84 84 0 1 1 89.99 6 Z'
  const a = frac * 2 * Math.PI
  return `M90 90 L90 6 A84 84 0 ${frac > 0.5 ? 1 : 0} 1 ${(90 + 84 * Math.sin(a)).toFixed(2)} ${(90 - 84 * Math.cos(a)).toFixed(2)} Z`
}

export function Face(p: { frac: number; color: string }) {
  return (
    <svg viewBox="0 0 180 180" aria-hidden="true">
      <circle cx="90" cy="90" r="84" fill="var(--face)" />
      <path d={wedgePath(p.frac)} fill={p.color} />
      {TICKS.map((t, i) => <line key={i} {...t} stroke="var(--card)" stroke-width="3" />)}
      <circle cx="90" cy="90" r="5" fill="var(--fg)" />
    </svg>
  )
}

const laneColor = (lane: string | null) => (lane === 'client' ? 'var(--work)' : 'var(--own)')

interface Props {
  running: Block | null
  popping: boolean
  title: string
  firstStep: string | null
  focusMin: number
  idleLane: 'client' | 'own'
  onLane: (lane: 'client' | 'own') => void
  stopOpen: boolean
  onToggleStop: () => void
  onStart: () => void
  onStop: (completed: boolean) => void
  desk?: boolean // read only: the face, the time and the title
}

export function ClockCard(p: Props) {
  const now = useNow(!!p.running)
  const card = useRef<HTMLDivElement>(null)
  const poppedFor = useRef<number | null>(null)
  const down = useRef<{ x: number; y: number } | null>(null)
  const swiped = useRef(false)
  const [slide, setSlide] = useState<'client' | 'own' | null>(null) // lane that just slid in
  const lane = p.running ? p.running.lane : p.idleLane
  const total = (p.running?.plannedMin ?? p.focusMin) * 60
  const secs = p.running ? remaining(p.running.startedAt, p.running.plannedMin, now) : total
  // Reduced motion: the wedge steps once a minute.
  const wedgeSecs = reducedMotion() ? Math.ceil(secs / 60) * 60 : (p.running ? Math.max(0, p.running.plannedMin * 60 - (now - Date.parse(p.running.startedAt)) / 1000) : secs)

  useEffect(() => {
    if (!p.popping || !p.running || poppedFor.current === p.running.id) return
    poppedFor.current = p.running.id
    glowFlash(card.current!)
    sparkRim(card.current!.querySelector('svg')!)
  }, [p.popping, p.running])

  const label = p.running
    ? `Block running, ${mmss(secs)} left on ${p.title}. ${p.stopOpen ? 'Hide' : 'Show'} stop options`
    : `Start a ${p.focusMin} minute ${p.idleLane} block on ${p.title}`

  const pickLane = (l: 'client' | 'own') => {
    if (l === p.idleLane) return
    setSlide(l)
    p.onLane(l)
  }
  // Swipe on the idle face: left -> own, right -> client. A swipe must not also count as a tap on START.
  const onUp = (e: PointerEvent) => {
    const d = down.current
    down.current = null
    const to = p.running || !d ? null : swipeLane({ dx: e.clientX - d.x, dy: e.clientY - d.y })
    swiped.current = !!to && to !== p.idleLane
    if (to) pickLane(to)
  }

  // Ignition: glow + sparks off the key the moment it is pressed, before the server answers.
  const start = (el?: Element | null) => {
    glowFlash(card.current!)
    if (el) sparkTick(el)
    p.onStart()
  }

  const face = (
    <>
      <Face frac={Math.min(1, wedgeSecs / total)} color={laneColor(lane)} />
      <span class="digits">{mmss(secs)}</span>
      <span class="ctitle">{p.title}</span>
      {p.running && p.firstStep && <span class="cstep">First step: {p.firstStep}</span>}
    </>
  )
  if (p.desk && p.running && !secs) return null // block over: the desk has no break view, only the hour bars stay
  if (p.desk) return (
    <div class="card clock" data-body="black" ref={card}>
      <div class="faceclip"><div class="face-btn">{face}</div></div>
      {p.running && <span class={`led ${lane === 'client' ? 'work' : ''} blink`} aria-hidden="true" />}
    </div>
  )

  return (
    <div class={`card clock ${p.running ? '' : `peek-${p.idleLane}`}`} data-body="black" ref={card}>
      {!p.running && (
        <div class="lanetabs" role="tablist" aria-label="Count this block towards">
          {(['client', 'own'] as const).map((l) => (
            <button key={l} type="button" role="tab" class={`lanetab ${l}`} aria-selected={p.idleLane === l} onClick={() => pickLane(l)}>
              {l === 'client' ? 'Client' : 'Own projects'}
            </button>
          ))}
        </div>
      )}
      <div class="faceclip">
      <button
        key={p.running ? 'run' : p.idleLane} class={`face-btn ${!p.running && slide === p.idleLane ? `slide-${p.idleLane}` : ''}`} type="button" aria-label={label}
        onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; swiped.current = false }}
        onPointerUp={onUp} onPointerCancel={() => { down.current = null }}
        onClick={() => { if (swiped.current) { swiped.current = false; return } if (p.running) p.onToggleStop(); else start(card.current!.querySelector('.go')) }}
      >
        {face}
        {p.running && !p.stopOpen && <span class="cstep">Tap the clock to stop early</span>}
      </button>
      </div>
      {!p.running && (
        <button class="key go" type="button" onClick={(e) => start(e.currentTarget)}>
          <span class={`led ${lane === 'client' ? 'work' : ''}`} aria-hidden="true" />Start {p.focusMin} min
        </button>
      )}
      {!p.running && <span class="hint">{p.idleLane === 'own' ? '← swipe for Client' : 'Swipe for Own projects →'}</span>}
      {p.running && <span class={`led ${lane === 'client' ? 'work' : ''} blink`} aria-hidden="true" />}
      {p.running && p.stopOpen && (
        <div class="clock-actions">
          <Key onClick={() => p.onStop(false)}>Stop</Key>
          <Key onClick={() => p.onStop(true)}>Done early</Key>
        </div>
      )}
      {p.popping && <div class="pop" aria-live="polite"><span>Block done · +5 XP</span></div>}
    </div>
  )
}

