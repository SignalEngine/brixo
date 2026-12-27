// The face: it starts big, moves into the bar as you scroll, and takes a look for each part of the page.
const root = document.documentElement, still = matchMedia('(prefers-reduced-motion: reduce)')
const live = document.querySelector('.live'), slot = document.querySelector('.slot'), dock = document.querySelector('.dock')
const to = (frame, fn, ...a) => { const w = frame.contentWindow; if (w && w[fn]) w[fn](...a); else frame.addEventListener('load', () => frame.contentWindow[fn]?.(...a), { once: true }) }

root.classList.add('live-on')
const bar = document.querySelector('.bar')
let size = 0
// The heading coming up squeezes him smaller under the bar; only at dock size does he rise into it, so he never covers a word.
const place = () => {
  const s = slot.getBoundingClientRect(), d = dock.getBoundingClientRect(), floor = bar.offsetHeight
  if (size !== s.width) { size = s.width; live.style.width = s.width + 'px'; live.style.height = s.height + 'px' }
  const small = d.width / s.width, room = s.bottom - floor, h = s.height * small, dockTop = d.top + (d.height - h) / 2
  let k = Math.min(1, Math.max(small, room / s.height)), rise = Math.min(1, Math.max(0, (h - room) / h)), y = Math.max(s.top, floor)
  if (still.matches) { rise = room > 0 ? 0 : 1; k = rise ? small : 1; y = s.top } // no travel: he scrolls away, then shows in the bar
  const t = (1 - k) / (1 - small), x = s.left + (s.width - s.width * k) / 2
  live.style.transform = `translate(${x + (d.left - x) * t * t}px, ${y + (dockTop - y) * rise}px) scale(${k})`
  live.style.zIndex = rise ? 20 : 9
  root.classList.toggle('docked', rise > 0)
  root.style.setProperty('--home', rise ? 0 : Math.min(1, Math.max(0, (k - small) / (1 - small) * 3))) // his name moves over before he rises
}
let queued = 0
const later = () => { queued ||= requestAnimationFrame(() => { queued = 0; place() }) }
addEventListener('scroll', later, { passive: true }); addEventListener('resize', later); new ResizeObserver(later).observe(document.body); place()

const parts = [...document.querySelectorAll('[data-face]')]
const seen = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) to(live, 'brixo', { face: e.target.dataset.face, mood: e.target.dataset.mood || '' }) }), { rootMargin: '-45% 0px -54% 0px' })
parts.forEach((x) => seen.observe(x))
const end = new IntersectionObserver((es) => { if (es[0].isIntersecting) to(live, 'brixo', { face: 'idle', mood: 'happy' }) }, { threshold: .6 })
end.observe(document.querySelector('footer'))

addEventListener('pointermove', (e) => { if (e.pointerType === 'mouse') { const r = live.getBoundingClientRect(); const c = (v) => Math.max(-1, Math.min(1, v)); to(live, 'brixoGaze', c((e.clientX - r.left - r.width / 2) / innerWidth * 2), c((e.clientY - r.top - r.height / 2) / innerHeight * 2)) } }, { passive: true })

const waves = document.querySelector('.waves')
let t
new IntersectionObserver((es) => { clearInterval(t); if (es[0].isIntersecting) { const go = () => to(waves, 'brixoWave'); setTimeout(go, 400); if (!still.matches) t = setInterval(go, 4500) } }, { threshold: .5 }).observe(waves)

const mood = document.querySelector('.mood'), picks = [...document.querySelectorAll('[data-pick]')]
picks.forEach((b) => b.addEventListener('click', () => { picks.forEach((x) => x.setAttribute('aria-pressed', x === b)); to(mood, 'brixo', { mood: b.dataset.pick }) }))
