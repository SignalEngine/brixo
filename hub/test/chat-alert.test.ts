import { describe, it, expect } from 'vitest'
import { createAppAlert } from '../src/ntfy.js'

describe('chatAlert', () => {
  it('pushes the text with a click that opens the chat', async () => {
    const pushes: unknown[] = []
    await createAppAlert({ push: async (p) => { pushes.push(p) } }, 'https://hub.example:8443/')('Break over')
    expect(pushes).toEqual([{ message: 'Break over', click: 'https://hub.example:8443/?lily=1' }])
  })
  it('a long message is clipped: the chat has the whole of it', async () => {
    const pushes: { message: string }[] = []
    await createAppAlert({ push: async (p) => { pushes.push(p as { message: string }) } }, 'https://h/')('x'.repeat(9000))
    expect(pushes[0].message).toHaveLength(300)
    expect(pushes[0].message.endsWith('…')).toBe(true)
  })
  it('the app alert sends the same push and throws when ntfy refuses', async () => {
    const pushes: unknown[] = []
    await createAppAlert({ push: async (p) => { pushes.push(p) } }, 'https://h/')('Slot open')
    expect(pushes).toEqual([{ message: 'Slot open', click: 'https://h/?lily=1' }])
    await expect(createAppAlert({ push: async () => { throw new Error('ntfy 500') } }, 'https://h/')('x')).rejects.toThrow('ntfy 500')
  })
})

it('an alert can open another page of the app', async () => {
  const pushed: { click?: string }[] = []
  await createAppAlert({ push: async (p) => void pushed.push(p) }, 'https://box.example:8443/')('Ready', '?tile=engineer&job=3')
  expect(pushed[0]!.click).toBe('https://box.example:8443/?tile=engineer&job=3')
})
