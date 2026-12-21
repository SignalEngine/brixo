import { describe, expect, it } from 'vitest'
import { KeyBtn } from '../src/chat/ChatScreen'
import { KEY_STATE_LABEL, bubblePage } from '../src/chat/chatView'

const key = (text: string, state?: 'done' | 'no' | 'expired') => ({ text, data: 'p:7', ...(state ? { state } : {}) })
const btn = (k: ReturnType<typeof key>, onPress = () => {}) => KeyBtn({ k, busy: false, onPress }) as any

describe('a desk bubble button in the chat (fix 14)', () => {
  it('a live one is a normal button that presses', () => {
    let n = 0
    const b = btn(key('Log a glass'), () => void n++)
    expect(b.props.disabled).toBeFalsy(); expect(b.props.children).toBe('Log a glass')
    b.props.onClick(); expect(n).toBe(1)
  })
  it.each([['done', 'Done'], ['no', 'Not now'], ['expired', 'Expired']] as const)('state %s shows "%s", disabled, and never presses', (state, label) => {
    let n = 0
    const b = btn(key('Log a glass', state), () => void n++)
    expect(b.type).toBe('button'); expect(b.props.disabled).toBe(true); expect(b.props.children).toBe(label)
    expect(b.props.onClick).toBeUndefined(); expect(n).toBe(0)
    expect(KEY_STATE_LABEL[state]).toBe(label)
  })
  it('a button opens the page the server named, and nothing else opens one', () => {
    const k = (page?: 'life:spa' | 'life:food' | 'life:today' | 'work:tasks') => ({ ...key('Show tasks'), ...(page ? { page } : {}) })
    for (const p of ['life:spa', 'life:food', 'life:today', 'work:tasks'] as const) expect(bubblePage(k(p))).toBe(p)
    expect(bubblePage(k())).toBeNull()
  })
  it('no Jarvis or Lily in the labels', () => {
    expect(Object.values(KEY_STATE_LABEL).join(' ')).not.toMatch(/jarvis|lily/i)
  })
})
