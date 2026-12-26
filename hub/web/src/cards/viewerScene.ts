// Everything that touches three.js. Viewer3D loads this file on first use, so the first page load carries none of it.
import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import type { Controls } from './Viewer3D'

// The model comes from the design AI, and a glTF file can name other addresses to load. Only the file itself is ever fetched.
export function ownFileOnly(url: string): THREE.LoadingManager {
  return new THREE.LoadingManager().setURLModifier((u) => u === url || /^(?:data|blob):/i.test(u) ? u : 'data:,')
}

export async function mount(canvas: HTMLCanvasElement, url: string, gone: () => boolean): Promise<{ controls: Controls; size: { x: number; y: number; z: number } } | null> {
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
  return {
    size,
    controls: {
      turn: (dx, dy) => move(dx, dy, 1),
      zoom: (k) => move(0, 0, k),
      reset: () => { orbit.reset(); draw() },
      dispose: () => { watch.disconnect(); orbit.dispose(); for (const o of old) o.dispose(); renderer.dispose(); renderer.forceContextLoss() },
    },
  }
}
