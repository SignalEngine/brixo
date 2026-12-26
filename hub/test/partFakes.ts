import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, vi } from 'vitest'
import { openDb } from '../src/db.js'
import { createPartJobs, type PartJobsDeps } from '../src/partJobs.js'
import type { FinishResult, Step, Turn } from '../src/partRunner.js'
import { createStore } from '../src/store.js'

// Shared by the four part-*.test.ts files: a job engine with a fake AI, a fake picture draw and a fake print check. Nothing real runs.
export const AT = '2026-12-24T10:00:00.000Z'
export const SHAPE = { ask: 'What shape?', options: ['Star', 'Ball', 'Snowflake'] }
export const SIZE = { ask: 'How big?', options: ['Small', 'Big'] }
export const ASK: Turn = { status: 'question', say: '', questions: [SHAPE, SIZE], files: [], title: 'Christmas ornament' }
export const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.alloc(16)])
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }) })
export const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'brixo-part-')); dirs.push(d); return d }

export function setup(over: Partial<PartJobsDeps> & { scripts?: Partial<Record<Step, Turn[]>> } = {}) {
  const root = tmp()
  const store = createStore(openDb(':memory:'))
  const notes: { text: string; file?: string }[] = []
  const sent: { text: string; job?: number; alert?: string; quiet?: boolean }[] = []
  const steps: Step[] = []
  const briefs: string[] = []
  const scripts: Partial<Record<Step, Turn[]>> = { ...over.scripts }
  let clock = Date.parse(AT)
  const now = () => new Date((clock += 1000)).toISOString()
  const run = vi.fn(async (dir: string, step: Step, _signal?: AbortSignal): Promise<Turn> => {
    steps.push(step)
    const next = scripts[step]?.shift()
    if (next) return next
    if (step === 'ask') return ASK
    writeFileSync(join(dir, 'view.glb'), GLB)
    writeFileSync(join(dir, 'look.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    return { status: 'design', say: 'Here it is.', questions: [], files: ['view.glb', 'look.png'] }
  })
  const draw = vi.fn(async (_p: string, _r: string[], out: string) => { writeFileSync(out, Buffer.from([0x89, 0x50, 0x4e, 0x47])); return 'ok' as const })
  const finish = vi.fn(async (dir: string): Promise<FinishResult> => { mkdirSync(join(dir, 'print-projects'), { recursive: true }); writeFileSync(join(dir, 'print-projects/a.3mf'), 'PK'); return { ok: true, files: ['print-projects/a.3mf'], fails: [] } })
  const deps: PartJobsDeps = {
    store, run, draw, finish, now, root, notify: async (text, file, job, o) => { notes.push({ text, ...(file ? { file } : {}) }); sent.push({ text, job, alert: o?.alert, quiet: o?.quiet }) },
    designsDir: join(root, 'designs'), lookMs: 0, slicer: async () => true, lock: async () => true, hasLaptopFolder: () => true,
    ready: () => ({ ai: true, printEngineer: true }), waitMs: 50, ...over,
  }
  delete (deps as { scripts?: unknown }).scripts
  const jobs = createPartJobs(deps)
  const row = (id: number) => store.db.prepare('SELECT * FROM part_jobs WHERE id = ?').get(id) as Record<string, any>
  return { jobs, store, root, notes, sent, steps, briefs, run, draw, finish, row, scripts, now }
}
