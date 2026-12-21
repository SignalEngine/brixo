import { APP_FIXTURES } from './appFixtures'
import { CARD_KINDS, isCardApp, MENU_CARD_MS, type Card, type CardKind } from './faceState'

// ?desk=1&card=<kind>&cardState=<loading|empty|error|long>: a card to look at in a plain browser (the design gate has no app and no Hub turn).
// App cards: ?desk=1&card=app&app=<app>&cardState=<ok|empty|long|loading|error> (loading and error: the hoover only).
// Fixtures only, no network: the picture is an inline drawing. With the app present it is ignored.
const PICTURE = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="#2a2420"/><circle cx="160" cy="105" r="62" fill="#c8562a"/><circle cx="118" cy="52" r="22" fill="#c8562a"/><circle cx="202" cy="52" r="22" fill="#c8562a"/><ellipse cx="160" cy="124" rx="34" ry="26" fill="#f4ece2"/><circle cx="138" cy="94" r="7" fill="#111"/><circle cx="182" cy="94" r="7" fill="#111"/><ellipse cx="160" cy="114" rx="7" ry="5" fill="#111"/></svg>')}`
const OK: Record<CardKind, Card> = {
  calendar: { kind: 'calendar', state: 'ok', heading: 'Today', lines: ['14:30 Dentist', '16:00 Call with Sam', '19:00 Gym'] },
  meal: { kind: 'meal', state: 'ok', heading: 'Protein shake', lines: ['220 kcal · 30 g protein', '1093 kcal left today', '74 g protein to go'] },
  tasks: { kind: 'tasks', state: 'ok', heading: 'Tasks', lines: ['Book the car service', 'Reply to the school', 'Order printer filament', 'Renew the passport', 'Plan Saturday'] },
  timer: { kind: 'timer', state: 'ok', heading: 'Timer', lines: [], seconds: 600 },
  reminder: { kind: 'reminder', state: 'ok', heading: 'Reminder', lines: ['Fri 13 Nov 15:00', 'Call the dentist'] },
  weather: { kind: 'weather', state: 'ok', heading: 'Weather', lines: ['Now 9°C, light rain', 'Rain chance next 6 h: 70%'], rows: [['13:00', '10°C', '40%'], ['15:00', '10°C', '40%'], ['17:00', '9°C', '10%']] },
  picture: { kind: 'picture', state: 'ok', heading: 'Red panda', lines: ['Species of mammal in Asia'], image: PICTURE },
  camera: { kind: 'camera', state: 'error', heading: 'Camera is off', lines: ['Settings > Apps > Brixo', 'Permissions > Camera > Allow'] },
  reply: { kind: 'reply', state: 'ok', heading: '', lines: ['It is 9 degrees with light rain. It clears by lunchtime, so you will not need an umbrella this afternoon.'], holdMs: 12_000 },
  app: APP_FIXTURES.spa.ok,
  menu: { kind: 'menu', state: 'loading', heading: 'Opening Spa…', lines: [] },
}
const NOTE: Record<CardKind, { empty: string; error: string }> = {
  calendar: { empty: 'Nothing else today', error: 'Calendar not connected' }, meal: { empty: 'No meal found', error: 'Not available' },
  tasks: { empty: 'No open tasks', error: 'Not available' }, timer: { empty: 'No timer', error: 'Not available' },
  reminder: { empty: 'No reminder found', error: 'Not available' }, weather: { empty: 'Weather not available', error: 'Weather not available' },
  picture: { empty: 'No picture found', error: "Picture didn't load" },
  camera: { empty: 'Camera is off', error: 'Camera is off' },
  reply: { empty: 'No reply', error: 'Not available' },
  app: { empty: 'Not available', error: 'Not available' },
  menu: { empty: "Couldn't open Spa. Cross your arms to try again.", error: "Couldn't open Spa. Cross your arms to try again." },
}
const LONG = 'Quarterly planning with the whole team and the guests from '.padEnd(60, 'x')

// &menu=1: as a menu tile shows it (the line under the card, the 5-minute hold).
export function previewCard(search: string, hasApp: boolean): Card | null {
  const c = oneCard(search, hasApp)
  return c && c.kind !== 'menu' && new URLSearchParams(search).get('menu') === '1' ? { ...c, holdMs: MENU_CARD_MS } : c
}
function oneCard(search: string, hasApp: boolean): Card | null {
  const q = new URLSearchParams(search), kind = q.get('card') as CardKind | null, state = q.get('cardState')
  if (hasApp || !kind || !CARD_KINDS.includes(kind)) return null
  if (kind === 'app') {
    const app = q.get('app') ?? 'spa'
    if (!isCardApp(app)) return null
    const f = APP_FIXTURES[app]
    if (app === 'hoover' && (state === 'loading' || state === 'error')) return { ...f.empty, state }
    return state === 'empty' ? f.empty : state === 'long' ? f.long : f.ok
  }
  const ok = OK[kind]
  if (state === 'loading') return { kind, state, heading: ok.heading, lines: [] }
  if (kind === 'camera') return ok // it has one state: the Settings path
  if (state === 'empty' || state === 'error') return { kind, state, heading: kind === 'menu' ? '' : ok.heading, lines: [NOTE[kind][state]] }
  if (state === 'long') return { ...ok, heading: 'A heading that is far too long to fit on one line', lines: Array.from({ length: 5 }, () => LONG) }
  return ok
}
