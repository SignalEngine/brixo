import { ApiError, api } from './api'
import type { Task } from './types'

interface Deps { load: () => Promise<void>; fail: (what: string) => void }

// The server's own one-liner when it has one ("Already 3 pinned today — unpin one first"), else the fallback.
const why = (e: unknown, fallback: string) => (e instanceof ApiError && e.detail ? e.detail : fallback)

export const pinTask = (t: Task, d: Deps) =>
  (t.pinned ? api.unpinTask(t.id) : api.pinTask(t.id)).then(d.load).catch((e) => d.fail(why(e, 'Could not pin that task')))

export const importantTask = (t: Task, d: Deps) =>
  api.setImportant(t.id, !t.important).then(d.load).catch((e) => d.fail(why(e, 'Could not flag that task')))

export const breakTask = (t: Task, d: Deps) =>
  api.breakdown(t.id).then(d.load).catch((e) => d.fail(why(e, "Couldn't break that down right now.")))
