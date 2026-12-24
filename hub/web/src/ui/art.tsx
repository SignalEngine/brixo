import type { ComponentChildren } from 'preact'

// One small drawing per page. The markup is the settled drawing; app.css plays the entrance from it once (art-* keyframes).
// `d` = a path drawn with pathLength 1. Motion is transform/opacity (and dashoffset for the drawn lines).
export type ArtKind = 'spa' | 'cinema' | 'food' | 'sleep' | 'water' | 'today' | 'reminders' | 'mail' | 'read' | 'engineer' | 'focus' | 'tasks' | 'hours' | 'sessions' | 'chat' | 'talk'

const D = { class: 'd', pathLength: 1 }

const DRAWING: Record<ArtKind, ComponentChildren> = {
  spa: <><path {...D} d="M6 36c3-3 6-3 9 0s6 3 9 0 6-3 9 0 6 3 9 0" /><path class="a-wisp w1" d="M18 28c-3-4 3-6 0-10s3-5 1-8" /><path class="a-wisp w2" d="M30 28c-3-4 3-6 0-10s3-5 1-8" /></>,
  cinema: <><path class="a-beam" d="M30 26L45 17V37Z" /><rect x="5" y="20" width="25" height="14" rx="3" /><path d="M11 34v4M24 34v4" /><g class="a-reel"><circle cx="14" cy="13" r="5" /><path d="M14 8v10M9 13h10" /></g></>,
  food: <><path class="a-fork" d="M12 8v9a4 4 0 0 0 8 0V8M16 8v32" /><path class="a-knife" d="M33 40V8c-4 3-6 8-6 14h6" /></>,
  sleep: <><path class="a-moon" d="M35 29A14 14 0 1 1 19 11a11 11 0 0 0 16 18z" /><path class="a-star s1" d="M37 8v6M34 11h6" /><path class="a-star s2" d="M41 22v4M39 24h4" /><path class="a-star s3" d="M30 4v4M28 6h4" /></>,
  water: <><path class="a-drop" d="M24 5c6 8 10 13 10 19a10 10 0 0 1-20 0c0-6 4-11 10-19z" /><ellipse class="a-ripple" cx="24" cy="42" rx="13" ry="3" /></>,
  today: <><circle {...D} cx="24" cy="24" r="17" /><path {...D} class="d a-tick" d="M15 25l7 7 12-14" /></>,
  reminders: <><g class="a-bell"><path d="M12 33V22a12 12 0 0 1 24 0v11l3 3H9z" /><path d="M20 41h8" /></g></>,
  mail: <><rect x="6" y="14" width="36" height="24" rx="2" /><path class="a-flap" d="M6 15l18 13 18-13" /><circle class="a-dot" cx="40" cy="12" r="3.5" fill="currentColor" stroke="none" /></>,
  read: <><path d="M24 12v28" /><path class="a-page pl" d="M24 12c-4-3-10-3-16-2v26c6-1 12-1 16 2" /><path class="a-page pr" d="M24 12c4-3 10-3 16-2v26c-6-1-12-1-16 2" /></>,
  focus: <><circle cx="24" cy="27" r="15" /><path class="a-hand" d="M24 27V17" /><path class="a-btn" d="M20 6h8M24 6v6" /></>,
  tasks: <><path class="a-row r1" d="M8 12l3 3 5-6M22 12h18" /><path class="a-row r2" d="M8 24h8M22 24h18" /><path class="a-row r3" d="M8 36h8M22 36h18" /></>,
  hours: <><rect class="a-bar b1" x="8" y="26" width="8" height="14" rx="2" /><rect class="a-bar b2" x="20" y="10" width="8" height="30" rx="2" /><rect class="a-bar b3" x="32" y="19" width="8" height="21" rx="2" /></>,
  sessions: <><rect x="5" y="9" width="38" height="30" rx="4" /><path class="a-chev" d="M13 19l6 5-6 5" /><path class="a-cursor" d="M24 30h8" /></>,
  engineer: <><path d="M24 6l16 9v18l-16 9-16-9V15z" /><path d="M8 15l16 9 16-9M24 24v18" /></>,
  chat: <><rect {...D} x="5" y="8" width="38" height="26" rx="8" /><path class="a-tail" d="M15 34v8l9-8" /><path class="a-say s1" d="M15 21h.01" /><path class="a-say s2" d="M24 21h.01" /><path class="a-say s3" d="M33 21h.01" /></>,
  talk: <><path class="a-wave v1" d="M8 19v10" /><path class="a-wave v2" d="M18 10v28" /><path class="a-wave v3" d="M28 15v18" /><path class="a-wave v4" d="M38 20v8" /></>,
}

export function Art(p: { kind: ArtKind }) {
  return (
    <span class={`art art-${p.kind}`} aria-hidden="true">
      <span class="art-glow" />
      <svg viewBox="0 0 48 48" focusable="false">{DRAWING[p.kind]}</svg>
    </span>
  )
}
