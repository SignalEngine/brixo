// Not part of this copy: the spa and cinema extras are left out. Same names, nothing to show.
import type { Cinema, Spa } from './types'

export interface CinemaView { big: string; small: string; note: string | null; fresh: boolean; checking: boolean; days: { day: string; times: string[] }[] }
export const cinemaView = (_c: Cinema | null | undefined, _now: number): CinemaView => ({ big: '–', small: 'not in this copy', note: null, fresh: false, checking: false, days: [] })
export const spaTile = (_s: Spa | null | undefined, _now: number): { big: string; small: string } => ({ big: '–', small: 'not in this copy' })
export const spaTemp = (s: string): { label: string; value: string } => ({ label: s, value: '' })
export const spaWindow = (_s: string): { kind: 'best' | 'avoid'; time: string; note: string } | null => null
