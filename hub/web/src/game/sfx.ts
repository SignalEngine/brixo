import { zzfx } from './zzfx'

export type SfxName = 'gain' | 'stat' | 'gold' | 'level' | 'achievement' | 'rank' | 'quest' | 'shop' | 'rest' | 'season' | 'ru-right' | 'ru-miss' | 'ru-row' | 'ru-done'
export const SFX: SfxName[] = ['gain', 'stat', 'gold', 'level', 'achievement', 'rank', 'quest', 'shop', 'rest', 'season']

const KEY = 'hub_sfx_muted'
let mutedNow = false
try { mutedNow = localStorage.getItem(KEY) === '1' } catch { /* no storage: sound stays on */ }
export const muted = (): boolean => mutedNow
export function setMuted(v: boolean): void {
  mutedNow = v
  try { localStorage.setItem(KEY, v ? '1' : '0') } catch { /* private mode: the choice lasts this page only */ }
}

const londonMinutes = (now: Date): number => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now)
  return Number(p.find((x) => x.type === 'hour')!.value) * 60 + Number(p.find((x) => x.type === 'minute')!.value)
}

// Quiet 22:00-07:00 London, and from 30 min before a picked bed_by quest's deadline until 07:00.
export function soundAllowed(now: Date, isMuted: boolean, bedBy: string | null): boolean {
  if (isMuted) return false
  const m = londonMinutes(now)
  if (m >= 22 * 60 || m < 7 * 60) return false
  if (bedBy && /^\d\d:\d\d$/.test(bedBy)) {
    const d = Number(bedBy.slice(0, 2)) * 60 + Number(bedBy.slice(3))
    if (d >= 12 * 60 && m >= d - 30) return false // an evening deadline; a post-midnight one starts inside the quiet hours already
  }
  return true
}

// The picked bed_by quest's deadline, set by whoever loads the sheet.
let bedBy: string | null = null
export const setBedBy = (v: string | null): void => { bedBy = v }
const ok = (): boolean => soundAllowed(new Date(), mutedNow, bedBy)

const els = new Map<SfxName, HTMLAudioElement>()
export function play(name: SfxName): void {
  if (!ok() || typeof Audio === 'undefined') return
  let a = els.get(name)
  if (!a) { a = new Audio(`/sfx/${name}.mp3`); a.preload = 'auto'; els.set(name, a) }
  a.currentTime = 0
  a.play().catch(() => {})
}

export function buzz(pattern: number[]): void {
  if (!ok()) return
  try { navigator.vibrate?.(pattern) } catch { /* no vibration here */ }
}

export function comboBlip(combo: number): void {
  if (!ok()) return
  const n = Math.max(1, Math.min(10, combo))
  zzfx(0.4, 0.02, 440 * 1.12 ** (n - 1), 0.005, 0.03, 0.08)
}
