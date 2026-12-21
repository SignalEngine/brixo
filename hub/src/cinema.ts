// Not part of this copy: the cinema extra is left out. Same names, nothing happens.
export interface Cinema { checkedAt: string; ok: boolean; slots: Record<string, string[]>; askedAt: string | null }
export const CINEMA_WATCH_PATH = ''
export function askCinemaCheck(_nowIso: string): void { /* left out of this copy */ }
export function readCinema(): Cinema | null { return null }
