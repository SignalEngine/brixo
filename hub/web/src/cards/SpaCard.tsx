// Not part of this copy: the spa extra is left out. Same names, nothing drawn.
import type { Spa } from '../types'

export function SpaCheck(_p: { reload: () => void | Promise<void> }) { return null }
export function SpaCard(_p: { spa: Spa; reload?: () => void | Promise<void>; readOnly?: boolean }) { return null }
