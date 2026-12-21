import { describe, it, expect, vi, beforeEach } from 'vitest'

const hk = vi.hoisted(() => ({ slots: [] as unknown[], idx: 0 }))
vi.mock('preact/hooks', () => ({
  useState: (init: unknown) => {
    const i = hk.idx++
    if (!(i in hk.slots)) hk.slots[i] = init
    return [hk.slots[i], (v: unknown) => { hk.slots[i] = v }]
  },
  useRef: () => ({ current: null }),
  useEffect: () => {},
}))

import type { VNode } from 'preact'
import { Memories, MEMORIES_EMPTY } from '../src/game/Memories'

type Node = { type: unknown; props: Record<string, any> }
function walk(v: unknown, out: Node[] = []): Node[] {
  if (v == null || typeof v !== 'object') return out
  if (Array.isArray(v)) { v.forEach((x) => walk(x, out)); return out }
  const n = v as VNode<any>
  out.push(n as unknown as Node)
  if (typeof n.type === 'function') walk((n.type as (p: unknown) => unknown)(n.props), out)
  else walk((n.props as { children?: unknown })?.children, out)
  return out
}
const text = (v: unknown): string => v == null || typeof v === 'boolean' ? '' : Array.isArray(v) ? v.map(text).join('') : typeof v !== 'object' ? String(v) : typeof (v as VNode<any>).type === 'function' ? text(((v as VNode<any>).type as (p: unknown) => unknown)((v as VNode<any>).props)) : text((v as VNode<any>).props?.children)
const find = (v: unknown, f: (n: Node) => boolean) => walk(v).filter(f)
const render = (items: any[]) => { hk.idx = 0; return Memories({ items }) }
const mem = (id: number, status: string, over = {}) => ({ id, kind: 'level', label: `Level ${id}`, scene: `scene ${id}`, url: status === 'ready' ? `/api/game/memory/${id}.jpg` : null, status, ...over })
beforeEach(() => { hk.slots = []; hk.idx = 0 })

describe('Memories section', () => {
  it('empty: the first-memory line, no row', () => {
    const t = render([])
    expect(text(t)).toContain(MEMORIES_EMPTY); expect(find(t, (n) => n.props?.class === 'mem-row')).toHaveLength(0)
  })
  it('ready thumbnails are keys with an image; waiting shows the allowance line; skipped are hidden', () => {
    const t = render([mem(4, 'ready'), mem(3, 'waiting'), mem(2, 'skipped')])
    expect(find(t, (n) => n.type === 'img').map((n) => n.props.src)).toEqual(['/api/game/memory/4.jpg'])
    expect(find(t, (n) => n.type === 'button')).toHaveLength(1)
    expect(text(t)).toContain("Waiting for tomorrow's drawing allowance")
    expect(text(t)).toContain('Level 4'); expect(text(t)).toContain('Level 3'); expect(text(t)).not.toContain('Level 2')
  })
  it('tapping a ready one opens the full view with the scene line; Close puts it away', () => {
    expect(find(render([mem(4, 'ready')]), (n) => n.props?.class === 'mem-full')).toHaveLength(0)
    const tap = find(render([mem(4, 'ready')]), (n) => n.type === 'button')[0]
    tap.props.onClick()
    const t = render([mem(4, 'ready')])
    expect(find(t, (n) => n.props?.class === 'mem-full')[0].props.src).toBe('/api/game/memory/4.jpg')
    expect(text(t)).toContain('scene 4')
    const sheet = find(t, (n) => typeof n.type === 'function' && n.props?.title === 'Level 4')[0]
    sheet.props.onClose()
    expect(find(render([mem(4, 'ready')]), (n) => n.props?.class === 'mem-full')).toHaveLength(0)
  })
})
