// Not part of this copy: the PC logger is left out. Same names, nothing happens.
import { Hono } from 'hono'
import type { DatabaseSync } from 'node:sqlite'
export const pcKey = (_app: string, _title: string): string => 'other'
export const pcDisplay = (key: string): string => key
export function createPcIngest(_db: DatabaseSync, _key: string | undefined) { return new Hono() }
export const pcSetupScript = (_key: string, _hub: string): string => ''
