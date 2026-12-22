import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { VNode } from 'preact'
import { api } from '../src/api'
import { ChatScreen } from '../src/chat/ChatScreen'
import { HOLD_HINT, HoldTalk } from '../src/chat/HoldTalk'
import type { TalkClientOpts } from '../src/talk/talkClient'

const runtime = vi.hoisted(() => ({ slots: [] as { value: any }[], index: 0 }))
const dictation = vi.hoisted(() => ({
  hook: vi.fn((_options: { onWords: (words: string) => void; onAudio?: unknown }) => ({
    recording: false, stopping: false, toggle: vi.fn(), cancel: vi.fn(),
  })),
}))
vi.mock('../src/voice/useDictation', () => ({ useDictation: dictation.hook }))
vi.mock('../src/api', () => ({ api: { chatSend: vi.fn(), capture: vi.fn(), captureVoice: vi.fn() }, ApiError: Error }))
vi.mock('preact/hooks', () => ({
  useEffect: () => {},
  useLayoutEffect: () => {},
  useRef: (value: unknown) => {
    const slot = runtime.slots[runtime.index++] ??= { value: { current: value } }
    return slot.value
  },
  useState: (value: unknown) => {
    const slot = runtime.slots[runtime.index++] ??= { value }
    return [slot.value, (next: unknown) => { slot.value = next }]
  },
}))

const nodes = (tree: unknown): VNode<any>[] => {
  if (Array.isArray(tree)) return tree.flatMap(nodes)
  if (typeof tree !== 'object' || tree === null || !('type' in tree)) return []
  const v = tree as VNode<any>
  return [v, ...nodes(v.props.children)]
}

function renderChat(onUndock?: () => void) {
  runtime.index = 0
  return nodes(ChatScreen({ onClose: () => {}, onTalk: () => {}, talking: false, onUndock }))
}

function holdKey() {
  const pointer = { button: 0, isPrimary: true, pointerId: 7, currentTarget: { setPointerCapture: vi.fn() } }
  const client = {
    start: vi.fn(async () => {}), end: vi.fn(), hold: vi.fn(), release: vi.fn(),
    cutIn: vi.fn(), answer: vi.fn(),
  }
  let options!: TalkClientOpts
  const onHint = vi.fn()
  const key = HoldTalk({
    disabled: false, onActive: vi.fn(), onView: vi.fn(), onHint,
    make: (o) => { options = o; return client },
  }) as VNode<any>
  return {
    client, onHint, pointer, key,
    press: () => key.props.onPointerDown(pointer),
    release: () => key.props.onPointerUp(),
    message: (message: Parameters<TalkClientOpts['onMessage']>[0]) => options.onMessage(message),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  runtime.slots = []
  runtime.index = 0
})
afterEach(() => vi.useRealTimers())

describe('chat voice and camera', () => {
  it('shows Undock before Close only when it is given', () => {
    const keys = (n: ReturnType<typeof renderChat>) => n.filter((v) => v.props.class === 'textbtn').map((v) => v.props.children)
    const undock = vi.fn(), on = renderChat(undock)
    expect(keys(on)).toEqual(['Undock', 'Close'])
    on.find((v) => v.props.children === 'Undock')!.props.onClick(); expect(undock).toHaveBeenCalledTimes(1)
    expect(keys(renderChat())).toEqual(['Close'])
  })
  it('renders the two voice keys and gives Camera the Attach handler', () => {
    const tree = renderChat()
    const hold = tree.find((v) => v.type === HoldTalk)
    expect(hold).toBeDefined()
    expect((HoldTalk(hold!.props) as VNode<any>).props.children).toBe('Hold to talk')
    expect(tree.some((v) => v.type === 'button' && v.props.children === 'Talk to type')).toBe(true)
    expect(tree.some((v) => v.type === 'button' && v.props.children === 'Talk')).toBe(false)
    const inputs = tree.filter((v) => v.type === 'input' && v.props.type === 'file')
    expect(inputs).toHaveLength(2)
    const camera = inputs.find((v) => v.props.capture === 'environment')!
    expect(camera.props.accept).toBe('image/*')
    expect(camera.props.onChange).toBe(inputs.find((v) => v.props.multiple)!.props.onChange)
  })

  it('leaves completed dictation in the box without sending or capturing', () => {
    renderChat()
    const options = dictation.hook.mock.calls[0][0]
    expect(options.onAudio).toBeUndefined()
    options.onWords('Keep these words')
    expect(renderChat().find((v) => v.type === 'textarea')?.props.value).toBe('Keep these words')
    expect(api.chatSend).not.toHaveBeenCalled()
    expect(api.capture).not.toHaveBeenCalled()
    expect(api.captureVoice).not.toHaveBeenCalled()
  })

  it('starts on press, holds once ready, then releases and ends after the reply', () => {
    vi.useFakeTimers()
    const hold = holdKey()
    hold.press()
    expect(hold.pointer.currentTarget.setPointerCapture).toHaveBeenCalledWith(7)
    expect(hold.client.start).toHaveBeenCalledOnce()
    expect(hold.client.hold).not.toHaveBeenCalled()
    hold.message({ type: 'ready' })
    expect(hold.client.hold).toHaveBeenCalledOnce()
    hold.release()
    expect(hold.client.release).toHaveBeenCalledOnce()
    hold.message({ type: 'state', state: 'speaking' })
    hold.message({ type: 'state', state: 'listening' })
    expect(hold.client.end).toHaveBeenCalledOnce()
  })

  it('a yes/no question keeps the session open until it is answered and the reply ends', () => {
    vi.useFakeTimers()
    const hold = holdKey()
    hold.press(); hold.message({ type: 'ready' }); hold.release()
    hold.message({ type: 'state', state: 'speaking' })
    hold.message({ type: 'ask', id: 3, text: 'Delete it?' })
    hold.message({ type: 'state', state: 'listening' })
    expect(hold.client.end).not.toHaveBeenCalled()
    hold.message({ type: 'asked', id: 3 } as any)
    hold.message({ type: 'state', state: 'speaking' })
    hold.message({ type: 'state', state: 'listening' })
    expect(hold.client.end).toHaveBeenCalledOnce()
  })
  it('any client error is shown as a hint', () => {
    const hold = holdKey()
    hold.press(); hold.message({ type: 'error', message: 'Could not reach Hub' } as any)
    expect(hold.onHint).toHaveBeenCalledWith(expect.stringContaining('reach'))
  })
  it('ends a quick release and ignores a late ready message', () => {
    const hold = holdKey()
    hold.press()
    hold.release()
    hold.message({ type: 'ready' })
    expect(hold.client.end).toHaveBeenCalledOnce()
    expect(hold.client.hold).not.toHaveBeenCalled()
    expect(hold.client.release).not.toHaveBeenCalled()
    expect(hold.onHint).toHaveBeenLastCalledWith(HOLD_HINT)
  })

  it('ends after 30 seconds without a message following release', () => {
    vi.useFakeTimers()
    const hold = holdKey()
    hold.press()
    hold.message({ type: 'ready' })
    hold.release()
    vi.advanceTimersByTime(29_000)
    hold.message({ type: 'you', text: 'Hello' })
    vi.advanceTimersByTime(29_999)
    expect(hold.client.end).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(hold.client.end).toHaveBeenCalledOnce()
  })
})
