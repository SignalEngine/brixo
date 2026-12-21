import { describe, expect, it } from 'vitest'
import { promptPane, sawWorking } from '../src/stack.js'

const blocked = new Error('Command failed: herdr agent prompt w1:p hi\n{"error":{"code":"agent_blocked","message":"agent lily-18 is blocked and requires interactive input"}}')
const run = (explain: string, promptErr: Error | null = blocked) => {
  const calls: string[] = []
  const exec = async (_c: string, args: string[]) => {
    calls.push(args.slice(0, 2).join(' '))
    if (args[1] === 'prompt' && promptErr) throw promptErr
    return args[1] === 'explain' ? explain : ''
  }
  return { calls, go: () => promptPane(exec, 'w1:p', 'ready') }
}

describe('telling a session that ended BLOCKED', () => {
  it('types the answer in when only its status line reads as blocked', async () => {
    const r = run('agent: claude\nstate: blocked\nrule: status_line_blocked (region=bottom)\n')
    await r.go()
    expect(r.calls).toEqual(['agent prompt', 'agent explain', 'pane send-text', 'pane send-keys', 'agent wait'])
  })
  it('never types into a real form', async () => {
    const r = run('agent: claude\nstate: blocked\nrule: live_blocked_form (region=x)\n')
    await expect(r.go()).rejects.toBe(blocked)
    expect(r.calls).not.toContain('pane send-text')
  })
  it('other prompt errors are not retried', async () => {
    const down = new Error('agent_not_found')
    const r = run('rule: status_line_blocked', down)
    await expect(r.go()).rejects.toBe(down)
    expect(r.calls).toEqual(['agent prompt'])
  })
  it('a normal prompt is one call', async () => {
    const r = run('', null)
    await r.go()
    expect(r.calls).toEqual(['agent prompt'])
  })

  it('two quick tells to one pane go one at a time, the second re-checks after the first landed', async () => {
    const log: string[] = []
    let state = 'rule: status_line_blocked (x)'
    const exec = async (_c: string, args: string[]) => {
      log.push(`${args[1]}:${args[args.length - 1]}`)
      await new Promise((r) => setTimeout(r, 5))
      if (args[1] === 'prompt') throw blocked
      if (args[1] === 'wait') state = 'rule: live_blocked_form (x)' // herdr only sees the change once the session is working: the first answer led to a permission form
      return args[1] === 'explain' ? state : ''
    }
    const a = promptPane(exec, 'w9:p', 'ready'), b = promptPane(exec, 'w9:p', '1')
    await a
    await expect(b).rejects.toBe(blocked)
    expect(log).toEqual(['prompt:ready', 'explain:w9:p', 'send-text:ready', 'send-keys:Enter', 'wait:15000', 'prompt:1', 'explain:w9:p'])
  })

  it('after a typed answer herdr never saw land, nothing more is typed into that pane', async () => {
    const log: string[] = []
    const exec = async (_c: string, args: string[]) => {
      log.push(args[1])
      if (args[1] === 'prompt' || args[1] === 'wait') throw args[1] === 'prompt' ? blocked : new Error('timeout')
      return args[1] === 'explain' ? 'rule: status_line_blocked (x)' : ''
    }
    await promptPane(exec, 'w8:p', 'ready')
    await expect(promptPane(exec, 'w8:p', '1')).rejects.toBe(blocked)
    expect(log.filter((c) => c === 'send-text').length).toBe(1)
    await expect(promptPane(exec, 'w8:p', 'much later')).rejects.toBe(blocked) // no time limit: only seeing it work clears it
    sawWorking('w8:p') // a session refresh saw it working, so its BLOCKED line is fresh again
    await promptPane(exec, 'w8:p', 'later answer')
    expect(log.filter((c) => c === 'send-text').length).toBe(2)
  })
})
