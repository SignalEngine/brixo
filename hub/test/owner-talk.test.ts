// Path C 2a, ruling 33: a saved new owner name drops the warm Talk process, so the next turn uses the new name.
import { EventEmitter } from 'node:events'
import { expect, it } from 'vitest'
import { ownerSetting, setOwner } from '../src/ai.js'
import { createApi } from '../src/api.js'
import { claudeModel } from '../src/conversation.js'
import { openDb } from '../src/db.js'

it('warm as Sam, save Dana: the next turn runs on a prompt that says Dana', async () => {
  const db = openDb(':memory:')
  setOwner(() => ownerSetting(db))
  const children: { prompt: string; stdin: string; killed: boolean }[] = []
  const spawn = (_cmd: string, a: string[]) => {
    const seen = { prompt: a[a.indexOf('--system-prompt') + 1]!, stdin: '', killed: false }
    children.push(seen)
    return Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stdin: Object.assign(new EventEmitter(), { end: (s: string) => { seen.stdin = s } }), kill: () => { seen.killed = true } })
  }
  const model = claudeModel('haiku', spawn as never)
  const app = createApi(db, { onOwnerChange: () => model.drop?.() })
  const put = async (b: unknown) => (await app.request('/api/settings', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) })).status

  expect(await put({ owner_name: 'Sam' })).toBe(200)
  model.warm!()
  expect(children[0]!.prompt).toContain('Sam')

  expect(await put({ owner_name: ' Sam ', focus_min: '25' })).toBe(200)
  expect(children[0]!.killed).toBe(false) // same name: the warm process stays

  expect(await put({ owner_name: 'Dana' })).toBe(200)
  expect(children[0]!.killed).toBe(true)
  model.start('hello', { text: () => {}, end: () => {} }).kill()
  const used = children.find((c) => c.stdin)!
  expect(used.prompt).toContain('Dana')
  expect(used.prompt).not.toContain('Sam')
  expect(children.at(-1)!.prompt).toContain('Dana') // the call is still warmed: the next spare is pre-started
  expect(children.length).toBe(3)
})
