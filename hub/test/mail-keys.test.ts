import { describe, it, expect } from 'vitest'
import { InlineKeyboard } from 'grammy'
import { addKey } from '../src/bot.js'

describe('addKey', () => {
  it('an https key becomes a url button, any other key a callback button', () => {
    const kb = new InlineKeyboard()
    addKey(kb, 'Open: Ann', 'https://mail.google.com/mail/u/0/#inbox/aa0001')
    kb.row()
    addKey(kb, 'Draft: Ann', 'md:7')
    expect(kb.inline_keyboard).toEqual([[{ text: 'Open: Ann', url: 'https://mail.google.com/mail/u/0/#inbox/aa0001' }], [{ text: 'Draft: Ann', callback_data: 'md:7' }]])
  })
})
