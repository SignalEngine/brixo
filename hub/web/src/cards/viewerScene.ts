// Everything that touches three.js. Viewer3D loads this file on first use, so the first page load carries none of it.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Controls } from './Viewer3D'

// The model comes from the design AI, and a glTF file can name other addresses to load. Only the file itself is ever fetched.
export function ownFileOnly(url: string): THREE.LoadingManager {
  return new THREE.LoadingManager().setURLModifier((u) => u === url || /^(?:data|blob):/i.test(u) ? u : 'data:,')
}

// The desk card's model turns by itself: one turn in 20 s, at most 30 draws a second, never with reduced motion.
export const TURN_MS = 20_000
export function spin(turn: (rad: number) => void): () => void {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return () => {}
  let last: number | null = null, id = 0
  const step = (t: number) => {
    id = requestAnimationFrame(step)
    if (document.hidden) { last = null; return }
    if (last === null) { last = t; return }
    if (t - last < 1000 / 30 - 0.5) return
    turn(Math.min(t - last, 100) / TURN_MS * 2 * Math.PI) // capped: no jump after a pause
    last = t
  }
  id = requestAnimationFrame(step)
  return () => cancelAnimationFrame(id)
}

// How much closer the turning model may come: the drum it sweeps (radius r, height h) just fits, seen from distance d at the camera's start angle.
export function spinZoom(size: { x: number; y: number; z: number }, d: number, sin: number, aspect: number, half: number): number {
  const r = Math.hypot(size.x, size.z) / 2, h = size.y / 2, cos = Math.sqrt(1 - sin * sin)
  const tall = (h * cos + r * sin) / (d - r * cos - h * sin), wide = r / Math.sqrt(d * d - r * r)
  return Math.max(1, 0.92 * half / Math.max(tall, wide / aspect))
}

export async function mount(canvas: HTMLCanvasElement, url: string, gone: () => boolean, spinning = false): Promise<{ controls: Controls; size: { x: number; y: number; z: number } } | null> {
  const gltf = await new GLTFLoader(ownFileOnly(url)).loadAsync(url)
  if (gone()) return null
  const css = getComputedStyle(canvas)
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2))
  renderer.setClearColor(css.getPropertyValue('--slab').trim())
  const scene = new THREE.Scene()
  const material = new THREE.MeshStandardMaterial({ color: css.getPropertyValue('--accent').trim(), roughness: 0.6 })
  const old: { dispose(): void }[] = [material]
  gltf.scene.traverse((o) => {
    const m = o as THREE.Mesh
    if (!m.isMesh) return
    old.push(m.geometry, ...[m.material].flat())
    m.material = material
  })
  const box = new THREE.Box3().setFromObject(gltf.scene)
  const size = box.getSize(new THREE.Vector3()), mid = box.getCenter(new THREE.Vector3())
  const far = Math.max(size.length(), 0.001)
  const camera = new THREE.PerspectiveCamera(35, 1, far / 100, far * 20)
  camera.position.set(mid.x + far, mid.y + far * 0.7, mid.z + far * 1.4)
  const sun = new THREE.DirectionalLight(undefined, 2)
  sun.position.set(1, 2, 3)
  scene.add(gltf.scene, new THREE.HemisphereLight(undefined, undefined, 1.2))
  camera.add(sun) // the light rides with the camera, so no side is left black
  scene.add(camera)
  const orbit = new OrbitControls(camera, canvas)
  orbit.enablePan = false
  orbit.target.copy(mid)
  orbit.update()
  orbit.saveState()
  const draw = () => renderer.render(scene, camera)
  const fit = () => {
    const w = canvas.clientWidth || 1, h = canvas.clientHeight || 1
    renderer.setSize(w, h, false)
    camera.aspect = w / h
    if (spinning) { const d = Math.sqrt(3.45) * far; camera.zoom = spinZoom(size, d, 0.7 / Math.sqrt(3.45), w / h, Math.tan((35 / 2) * Math.PI / 180)) }
    camera.updateProjectionMatrix()
    draw()
  }
  orbit.addEventListener('change', draw)
  const watch = new ResizeObserver(fit)
  watch.observe(canvas)
  fit()
  const move = (dx: number, dy: number, k: number) => {
    const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target))
    s.theta += dx
    s.phi += dy
    s.makeSafe()
    s.radius = Math.min(Math.max(s.radius * k, far * 0.6), far * 6)
    camera.position.setFromSpherical(s).add(orbit.target)
    orbit.update()
    draw()
  }
  orbit.minDistance = far * 0.6
  orbit.maxDistance = far * 6
  const still = spinning ? spin((rad) => move(rad, 0, 1)) : () => {}
  orbit.addEventListener('start', still) // a finger or the wheel: it stops for good
  return {
    size,
    controls: {
      turn: (dx, dy) => { still(); move(dx, dy, 1) },
      zoom: (k) => { still(); move(0, 0, k) },
      reset: () => { still(); orbit.reset(); draw() },
      dispose: () => { still(); watch.disconnect(); orbit.dispose(); for (const o of old) o.dispose(); renderer.dispose(); renderer.forceContextLoss() },
    },
  }
}
