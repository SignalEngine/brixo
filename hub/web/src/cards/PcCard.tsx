// Not part of this copy: the PC logger and the laptop are left out. Same names, nothing drawn.
import type { AllowData } from '../api'
import type { PcChoice, PcLines } from '../pcView'

type Done = Record<string, { display: string; minutes: string; choice: PcChoice }>
export function PcView(_p: { view: PcLines; done: Done; busy: boolean; failed: boolean; onAnswer: (key: string, c: PcChoice) => void; onUndo: (key: string) => void; origin?: string }) { return null }
export function PermissionsView(_p: { data: AllowData; busy: boolean; failed: boolean; onAll: (on: boolean) => void; onDelete: (id: number) => void }) { return null }
export const afterAll = (d: AllowData, on: boolean): AllowData => ({ ...d, all: on })
export const afterDelete = (d: AllowData, id: number): AllowData => ({ ...d, rules: d.rules.filter((r) => r.id !== id) })
export const newest = () => { let n = 0; return () => { const mine = ++n; return () => mine === n } }
export function allowGate() {
  const reads = newest(); let writes = 0
  return {
    read: () => { const current = reads(), at = writes; return () => current() && at === writes },
    write: () => { writes++; return () => { writes++ } },
  }
}
export function PcCard(_p: { onSaved: () => void }) { return null }
