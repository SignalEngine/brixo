// Not part of this copy: the PC logger is left out. Same names, nothing to show.
export interface PcData { lastSync: string | null; error: 'afk' | null; stale: boolean; unknown: { key: string; display: string; minutes: number }[] }
export type PcChoice = 'northwind' | 'client' | 'own' | 'skip'
export interface PcRow { key: string; display: string; minutes: string }
export interface PcLines { setup: boolean; status: { text: string; err: boolean } | null; rows: PcRow[] }
export const PC_CHOICES: [PcChoice, string][] = []
export const pcDone = (_c: PcChoice): string => ''
export const pcView = (_d: PcData, _nowIso: string): PcLines => ({ setup: false, status: null, rows: [] })
