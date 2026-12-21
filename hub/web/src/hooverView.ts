import type { HooverState } from './types'

const STATUS: Record<string, string> = {
  charging: 'Charging', charge_done: 'Charged', select_room: 'Cleaning', smart: 'Cleaning', cleaning: 'Cleaning',
  goto_charge: 'Going home', standby: 'Idle', sleep: 'Idle', paused: 'Paused',
}

// "Charging · 96%": the robot's own status word where we know it, else the raw value.
export const hooverText = (s: Pick<HooverState, 'status' | 'battery'>): string => `${STATUS[s.status] ?? s.status} · ${s.battery}%`

export type HooverMode = 'clean' | 'home' | 'charge' | 'pause' | 'idle'
export const hooverWord = (status: string): string => STATUS[status] ?? status
export const hooverMode = (status: string): HooverMode =>
  ['select_room', 'smart', 'cleaning'].includes(status) ? 'clean' : status === 'goto_charge' ? 'home' : status === 'charging' ? 'charge' : status === 'paused' ? 'pause' : 'idle'

export type RoomIcon = 'bed' | 'bath' | 'sofa' | 'kitchen' | 'room'
export function roomIcon(name: string): RoomIcon {
  const n = name.toLowerCase()
  return n.includes('bed') ? 'bed' : /bath|shower|toilet/.test(n) ? 'bath' : /living|lounge|sofa/.test(n) ? 'sofa' : n.includes('kitchen') ? 'kitchen' : 'room'
}

// The display strip's last line: which rooms, or where the robot is headed.
export function hooverLine(s: HooverState): string {
  const mode = hooverMode(s.status)
  if (mode === 'clean') {
    const names = s.rooms.filter((r) => s.active.includes(r.id)).map((r) => r.name)
    // select_room without a 0x15 frame: rooms were picked but we can't see which.
    return names.length ? names.join(' and ') : s.status === 'select_room' ? 'Cleaning chosen rooms' : 'Cleaning the house'
  }
  return mode === 'home' ? 'Heading back to the dock' : mode === 'charge' ? 'On the dock' : mode === 'pause' ? 'Stopped where it is' : s.status === 'charge_done' ? 'On the dock' : ['standby', 'sleep'].includes(s.status) ? 'Ready' : ''
}
