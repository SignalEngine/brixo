// The page asks for a look: window.brixo({ face, mood }) and window.brixoGaze(x, y), each -1 to 1.
const d = document.querySelector('.desk'), calm = matchMedia('(prefers-reduced-motion: reduce)')
let talk
window.brixo = ({ face = 'idle', mood = '' }) => {
  if (d.dataset.face === face && (d.dataset.mood || '') === mood) return
  d.dataset.face = face
  if (mood) d.dataset.mood = mood; else delete d.dataset.mood
  clearInterval(talk); d.dataset.mouth = 'closed'
  const shapes = ['open', 'wide', 'closed', 'round', 'open', 'closed', 'wide', 'round', 'closed', 'closed']
  let i = 0
  if (face === 'talking') { d.dataset.mouth = 'open'; if (!calm.matches) talk = setInterval(() => { d.dataset.mouth = shapes[i++ % shapes.length] }, 130) }
  if (!calm.matches) { d.classList.remove('snap'); void d.offsetWidth; d.classList.add('snap') }
}
window.brixoGaze = (x, y) => { d.style.setProperty('--gx', (x * 3).toFixed(1)); d.style.setProperty('--gy', (y * 2).toFixed(1)) }
const blink = () => {
  if (!calm.matches && !document.hidden) { d.classList.add('blink'); setTimeout(() => d.classList.remove('blink'), 220) }
  setTimeout(blink, 3000 + Math.random() * 3000)
}
setTimeout(blink, 2000)
const [face, mood] = (location.hash.slice(1) || 'idle').split('-')
window.brixo({ face, mood })
window.brixoWave = () => { d.dataset.move = 'wave'; setTimeout(() => delete d.dataset.move, 1800) }
