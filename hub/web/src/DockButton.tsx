import { botName } from './botName'

// Life Hub's top row, in the Hub Desk app only (it has the dock bridge): hands the phone back to the robot face.
export function DockButton() {
  const dock = typeof window !== 'undefined' ? window.HubDesk?.dock : undefined
  return dock ? <button class="level dock-chip" type="button" onClick={() => window.HubDesk!.dock!(true)}>{`Dock ${botName()}`}</button> : null
}
