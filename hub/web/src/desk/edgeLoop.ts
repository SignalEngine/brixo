// The one place on the face page that runs code every screen frame: Edge Spot counts its flash in frames. Runs only while a game is being played.
export function edgeLoop(onFrame: (t: number) => void): () => void {
  let id = 0, on = true
  const step = (t: number) => { if (!on) return; onFrame(t); id = requestAnimationFrame(step) }
  id = requestAnimationFrame(step)
  return () => { on = false; cancelAnimationFrame(id) }
}
