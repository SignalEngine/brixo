import { render } from 'preact'
import './tokens.css'
import './app.css'
import { App } from './App'
import { DeskScreen } from './desk/DeskScreen'
import { lockDeskBody, syncDeskLook } from './look'

// /?desk=1 is the desk robot's face: App never mounts there, so none of its polling runs.
const desk = new URLSearchParams(location.search).get('desk') === '1'
// The dock shows the saved accent, never the body (it is always black), and never writes the look back.
if (desk) { lockDeskBody(); void syncDeskLook() }
render(desk ? <DeskScreen /> : <App />, document.getElementById('app')!)
// The desk face gets no service worker: its cached copy would hide that Hub is down.
if (!desk && 'serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {})
