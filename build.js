// Clips play by themselves while on screen, unless you paused one. With reduced motion on they wait for Play. Without this file they keep normal controls.
if ('IntersectionObserver' in window) {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const seen = new IntersectionObserver((es) => es.forEach(({ target: v, isIntersecting: on }) => {
    if (on && !v.held) v.play().catch(() => { v.controls = true; v.button.hidden = true }); else v.pause()
  }), { threshold: .4 })
  document.querySelectorAll('.clip').forEach((c) => {
    const v = c.querySelector('video'), b = v.button = c.querySelector('button'), name = b.getAttribute('aria-label').split(': ')[1]
    const say = () => { b.textContent = v.held ? 'Play' : 'Pause'; b.setAttribute('aria-label', `${b.textContent} the animation: ${name}`) }
    v.held = still; say()
    if (!still) v.poster = v.poster.replace('.webp', '-start.webp') // the still in the page is the finished step, so autoplay would jump back from it
    v.controls = false; b.hidden = false
    b.addEventListener('click', () => { v.held = !v.held; v.held ? v.pause() : v.play(); say() })
    seen.observe(v)
  })
}
