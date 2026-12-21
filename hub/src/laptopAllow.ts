// Not part of this copy: the laptop extra is left out. Same names, nothing happens.
import type { DatabaseSync } from 'node:sqlite'

export type Kind = 'routine' | 'button' | 'app'
export type Rule = { id: number; kind: Kind; routineId: number | null; app: string; word: string | null; createdAt: string; uses: number; lastUsed: string | null }
export type Ask = { id: number; routineId: number | null; app: string; word: string; element: string; at: string; grantable: boolean; browser: boolean; used: boolean }
export type Saved = { rule: Rule; dup: boolean }

export const GRANT_WORDS: string[] = []
export const KNOWN_APPS: string[] = []
export const EXPIRED = 'That is not available in this copy.'
export const grantable = (_word: string | null | undefined, _element: string, _window: string | null | undefined): boolean => false
export const appName = (app: string): string => app
export const wordName = (w: string): string => w
export const allowAll = (_db: DatabaseSync): boolean => false
export const setAllowAll = (_db: DatabaseSync, _on: boolean): void => {}
export const labelOf = (_rule: Rule | 'all', _routine: string | null): string => ''
export const allowedBy = (_db: DatabaseSync, _q: { routineId: number | null; app?: string | null; word?: string | null; element?: string | null; window?: string | null }): Rule | 'all' | null => null
export const logPress = (_db: DatabaseSync, _p: Rule | 'all', _q: { routineId: number | null; routine: string | null; app: string; element: string }, _at: string, _maybe = false): string => ''
export const recordAsk = (_db: DatabaseSync, _a: { routineId: number | null; app?: string | null; word?: string | null; element: string; window?: string | null; browser?: boolean | null; usable?: boolean }, _at: string): Ask | null => null
export const askById = (_db: DatabaseSync, _id: number): Ask | null => null
export const fresh = (_a: Ask | null, _nowMs: number): Ask | null => null
export const saveRule = (_db: DatabaseSync, _kind: Kind, _ask: Ask, _at: string): Saved | null => null
export const deleteRule = (_db: DatabaseSync, _id: number): boolean => false
export const listAllow = (_db: DatabaseSync) => ({ all: false, rules: [] as unknown[], recent: [] as unknown[] })
export const allowFromAsk = (_db: DatabaseSync, _kind: Kind, _askId: number, _now: () => number): string => EXPIRED
export const askScope = async (_db: DatabaseSync, _ask: Ask, _now: () => number, _confirm: (q: string) => Promise<boolean | 'allow'>, _alive: () => boolean = () => true): Promise<string> => EXPIRED
