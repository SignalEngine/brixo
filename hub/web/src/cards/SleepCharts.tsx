import type { ComponentChildren } from 'preact'
import { useEffect, useRef, useState } from 'preact/hooks'
import { HISTORY_ONE, STAGE_NAME, hm, STAGE_ORDER, axisTicks, historyBars, historyLabel, hrLabel, hrPath, timelineLabel, timelinePath, scrubAt } from '../sleepView'
import type { Scrub } from '../sleepView'
import { STAGES_NOTE } from '../recoveryView'
import type { StageRow } from '../sleepView'
import type { NightDetail } from '../types'

// All charts share one time axis: the plot starts PAD_L in from the left of a 320-wide viewBox.
const W = 320
const PAD_L = 44
const PW = W - PAD_L - 8

const calm = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

// True once the element has been on screen (plays the animation once per mount). Reduced motion or no IntersectionObserver: true at once.
function useSeen(): [{ current: HTMLElement | null }, boolean] {
  const ref = useRef<HTMLElement | null>(null)
  const [seen, setSeen] = useState(() => typeof IntersectionObserver === 'undefined' || calm())
  useEffect(() => {
    if (seen || !ref.current) return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { setSeen(true); io.disconnect() } }, { threshold: 0.3 })
    io.observe(ref.current)
    return () => io.disconnect()
  }, [seen])
  return [ref, seen]
}

export interface ScrubProps { scrub: Scrub | null; onScrub: (s: Scrub | null) => void }

// Pointer or touch on a chart -> scrub; pan-y keeps vertical scroll working. Clears on release.
function scrubHandlers(d: NightDetail, onScrub: ScrubProps['onScrub']) {
  const at = (e: PointerEvent) => {
    const r = (e.currentTarget as Element).getBoundingClientRect()
    onScrub(scrubAt(d, ((e.clientX - r.left) / r.width) * W - PAD_L, PW))
  }
  return {
    onPointerDown: (e: PointerEvent) => { (e.currentTarget as Element).setPointerCapture?.(e.pointerId); at(e) },
    onPointerMove: (e: PointerEvent) => { if ((e.currentTarget as Element).hasPointerCapture?.(e.pointerId)) at(e) },
    onPointerUp: () => onScrub(null),
    onPointerCancel: () => onScrub(null),
  }
}

const ScrubLine = (p: { scrub: Scrub | null; h: number }) =>
  p.scrub ? <line class="scrubline" x1={PAD_L + p.scrub.frac * PW} x2={PAD_L + p.scrub.frac * PW} y1={0} y2={p.h} /> : null

function Axis(p: { d: NightDetail; y: number }) {
  return <>{axisTicks(p.d, PW).map((t) => (
    <text key={t.label + t.x} class="axis" x={PAD_L + t.x} y={p.y} text-anchor={t.edge ? (t.x === 0 ? 'start' : 'end') : 'middle'}>{t.label}</text>
  ))}</>
}

export function SleepTimeline(p: { d: NightDetail } & ScrubProps) {
  const [ref, seen] = useSeen()
  const H = 96
  const t = timelinePath(p.d, PW, H)
  return (
    <div class={`chart tl ${seen ? 'in' : ''}`} ref={ref as never}>
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={timelineLabel(p.d)} {...scrubHandlers(p.d, p.onScrub)}>
        {STAGE_ORDER.map((k) => <text key={k} class="axis" x={PAD_L - 6} y={t.rowY[k] + 3} text-anchor="end">{STAGE_NAME[k]}</text>)}
        <g class="wipe" transform={`translate(${PAD_L} 0)`}>
          <path class="step" d={t.path} />
          {t.segments.map((s, i) => <rect key={i} class={`seg ${s.stage}`} x={s.x} y={s.y - 5} width={Math.max(s.w, 3)} height={10} rx={3} />)}
        </g>
        <Axis d={p.d} y={H + 12} />
        <ScrubLine scrub={p.scrub} h={H} />
      </svg>
    </div>
  )
}

export function HeartLine(p: { d: NightDetail } & ScrubProps) {
  const [ref, seen] = useSeen()
  const H = 72
  const hr = hrPath(p.d, PW, H)
  if (!hr) return null
  const lowX = PAD_L + hr.low.x
  return (
    <div class={`chart hr ${seen ? 'in' : ''}`} ref={ref as never}>
      <p class="hrlow">{hr.low.label}</p>
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={hrLabel(hr, p.d)} {...scrubHandlers(p.d, p.onScrub)}>
        <text class="axis" x={PAD_L - 6} y={12} text-anchor="end">{Math.round(hr.hi)}</text>
        <text class="axis" x={PAD_L - 6} y={H - 2} text-anchor="end">{Math.round(hr.lo)}</text>
        <g transform={`translate(${PAD_L} 0)`}><path class="hrline" d={hr.path} pathLength={1} /></g>
        <circle class="lowdot" cx={lowX} cy={hr.low.y} r={3.5} />
        <Axis d={p.d} y={H + 12} />
        <ScrubLine scrub={p.scrub} h={H} />
      </svg>
    </div>
  )
}

export function NightBars(p: { d: NightDetail }) {
  const [ref, seen] = useSeen()
  const b = historyBars(p.d)
  if (!b.enough) return <p class="notice">{HISTORY_ONE}</p>
  const H = 64
  const slot = (W - 28) / 14
  return (
    <div class={`chart nights ${seen ? 'in' : ''}`} ref={ref as never}>
      <svg viewBox={`0 0 ${W} ${H + 16}`} role="img" aria-label={historyLabel(b)}>
        <line class="goal" x1={0} x2={W - 24} y1={H - b.goalFrac * H} y2={H - b.goalFrac * H} />
        <text class="axis" x={W} y={H - b.goalFrac * H + 3} text-anchor="end">7h</text>
        {b.bars.map((n, i) => {
          const x = (14 - b.bars.length + i) * slot + slot * 0.2
          return (
            <g key={n.day}>
              <rect class="nbar" x={x} y={H - n.frac * H} width={slot * 0.6} height={Math.max(n.frac * H, 1)} rx={2} style={{ transitionDelay: `${i * 30}ms` }} />
              <text class="axis" x={x + slot * 0.3} y={H + 12} text-anchor="middle">{n.label.slice(0, 1)}</text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

// A tappable row that opens a plain-English explanation. The parent keeps `open` so only one is open at a time.
export function ExplainRow(p: { id: string; open: boolean; onToggle: () => void; head: ComponentChildren; text: string; below?: ComponentChildren; still?: boolean }) {
  if (p.still) return <div class="xrow"><div class="xhead">{p.head}</div>{p.below}</div> // the desk: the figures, nothing to open
  return (
    <div class={`xrow ${p.open ? 'open' : ''}`}>
      <button type="button" class="xhead" aria-expanded={p.open} aria-controls={`x-${p.id}`} onClick={p.onToggle}>
        {p.head}
        <span class="chev" aria-hidden="true" />
      </button>
      {p.below}
      <div class="xbody" id={`x-${p.id}`}><div><p class="notice">{p.text}</p></div></div>
    </div>
  )
}

// Stage rows: swatch, name, minutes and share on a thin bar that grows from 0 the first time it is seen.
export function StageRows(p: { rows: StageRow[]; open: string | null; onToggle: (id: string) => void; still?: boolean }) {
  const [ref, seen] = useSeen()
  return (
    <div class="xrows" ref={ref as never}>
      {p.rows.map((r, i) => (
        <ExplainRow still={p.still} key={r.key} id={r.key} open={p.open === r.key} onToggle={() => p.onToggle(r.key)} text={r.text}
          head={<span class="xline"><i class={`swatch ${r.key}`} aria-hidden="true" /><span class="xname">{r.name}<small class="xhint">{r.hint}</small></span><span class="xval">{`${hm(r.min)} · ${r.share}%`}</span></span>}
          below={<div class="sbar" aria-hidden="true"><i class={`fill ${r.key}`} style={{ width: seen ? `${r.share}%` : '0%', transitionDelay: `${i * 60}ms` }} /></div>} />
      ))}
      <p class="notice">{STAGES_NOTE}</p>
    </div>
  )
}
