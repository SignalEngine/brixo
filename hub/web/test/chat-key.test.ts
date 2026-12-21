import { describe, it, expect } from 'vitest'
import { KeyBtn, keyKind } from '../src/chat/ChatScreen'

const press = () => { throw new Error('a link key must not call the key API') }

describe('KeyBtn', () => {
  it('a URL key is an <a> that opens in a new tab and has no click handler', () => {
    const a = KeyBtn({ k: { text: 'Open: Ann', data: 'https://mail.google.com/mail/u/0/#inbox/aa0001' }, busy: false, onPress: press }) as any
    expect(a.type).toBe('a')
    expect(a.props).toMatchObject({ href: 'https://mail.google.com/mail/u/0/#inbox/aa0001', target: '_blank', rel: 'noopener noreferrer', children: 'Open: Ann' })
    expect(a.props.onClick).toBeUndefined()
  })
  it('any other key stays a button that presses', () => {
    let n = 0
    const b = KeyBtn({ k: { text: 'Draft: Ann', data: 'md:7' }, busy: false, onPress: () => void n++ }) as any
    expect(b.type).toBe('button')
    b.props.onClick()
    expect(n).toBe(1)
  })
  it('keyKind: copy, a link and an API key', () => {
    expect(keyKind('copy')).toBe('copy'); expect(keyKind('https://mail.google.com/mail/u/0/#inbox/aa0001')).toBe('link'); expect(keyKind('md:7')).toBe('api')
  })
})
