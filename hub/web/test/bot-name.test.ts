import { afterEach, describe, it, expect } from 'vitest'
import { botName, setBotName } from '../src/botName'

describe('botName', () => {
  afterEach(() => setBotName('Brixo'))
  it('defaults to Brixo and follows a change', () => {
    expect(botName()).toBe('Brixo')
    setBotName('Sam')
    expect(botName()).toBe('Sam')
  })
})
