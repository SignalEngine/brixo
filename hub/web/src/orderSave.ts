// One order save in flight at a time; moves made meanwhile coalesce into the next save with the latest order.
// A failed save drops the queued one and calls onFail, which reloads the last order the server confirmed.
let busy = false
let next: { send: (ids: number[]) => Promise<unknown>; ids: number[]; onFail: () => void } | null = null

export function queueOrderSave(send: (ids: number[]) => Promise<unknown>, ids: number[], onFail: () => void): void {
  next = { send, ids, onFail }
  if (busy) return
  busy = true
  void (async () => {
    while (next) {
      const cur = next
      next = null
      try { await cur.send(cur.ids) } catch { next = null; cur.onFail() }
    }
    busy = false
  })()
}
