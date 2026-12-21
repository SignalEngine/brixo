import { describe, it, expect } from 'vitest'
import { LaneBars } from '../src/cards/LaneBars'
import { workDone } from '../src/Work'
import type { Today } from '../src/types'

const lanes = { client: 0, own: 30, life: 0 } as Today['lanes']
const bars = (targets: Today['targets']) => LaneBars({ lanes, targets }) as unknown as { props: { children: unknown[] } } | null

describe('off lane (target 0)', () => {
  it('LaneBars drops the off lane, and renders nothing when both are 0', () => {
    expect(bars({ client: 240, own: 120 })!.props.children).toHaveLength(2)
    expect(bars({ client: 0, own: 120 })!.props.children).toHaveLength(1)
    expect(bars({ client: 0, own: 0 })).toBeNull()
  })
  it('workDone treats an off lane as done', () => {
    const t = (targets: Today['targets']) => ({ lanes, targets }) as unknown as Parameters<typeof workDone>[0]
    expect(workDone(t({ client: 240, own: 30 }))).toBe(false)
    expect(workDone(t({ client: 0, own: 30 }))).toBe(true)
  })
})
