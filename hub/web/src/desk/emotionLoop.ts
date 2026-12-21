// The emotion director's clock (brain decision 5): with edgeLoop.ts, the only code on the face page that runs every screen frame.
// step() draws one frame and says whether it wants the next one. When it does not (the face is not the director's), it looks again in 200 ms.
export function emotionLoop(step: () => boolean): () => void {
  if (typeof window.requestAnimationFrame !== 'function') return () => {}
  let frame = 0, timer: ReturnType<typeof setTimeout> | undefined
  const run = () => { if (step()) frame = window.requestAnimationFrame(run); else timer = setTimeout(run, 200) }
  timer = setTimeout(run, 0)
  return () => { clearTimeout(timer); window.cancelAnimationFrame?.(frame) }
}
