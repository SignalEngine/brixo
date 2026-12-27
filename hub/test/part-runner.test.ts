import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { once } from 'node:events'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cleanText, dropOldTmp, finishPart, haveCommand, haveLock, haveSlicer, insideFile, killLeftovers, lockSettings, missingTools, NO_LOCK, onlyNeeded, parseTurn, plainOnly, runTurn, TOO_LONG } from '../src/partRunner.js'
import { GLB, tmp } from './partFakes.js'

// A fake `claude` and a fake `print-engineer` on PATH: no real AI, no real slicer. The fakes read what to do from files next to them.
let bin = '', job = ''
const script = (name: string, body: string) => { const p = join(bin, name); writeFileSync(p, `#!/bin/bash\n${body}\n`); chmodSync(p, 0o755) }
const PASS = 'while [ "$1" != -- ]; do shift; done; shift; exec "$@"' // a lock that holds nothing back: the fakes write next to themselves
const BWRAP = '/usr/bin/bwrap' // the real one
const envelope = (o: unknown) => JSON.stringify({ type: 'result', is_error: false, structured_output: o })
const fakeClaude = (reply: string, code = 0) => {
  writeFileSync(join(bin, 'reply.txt'), reply)
  script('claude', `[ "$1" = --version ] && exit 0\nB="$(dirname "$0")"\nprintf '%s\\n' "$@" > "$B/argv.txt"\nenv > "$B/env.txt"\npwd > "$B/cwd.txt"\n${'[ -f "$B/make.sh" ] && . "$B/make.sh"'}\ncat "$B/reply.txt"\nexit ${code}`)
}
const fakePe = (finish: string, doctor = 'ok everything') => {
  writeFileSync(join(bin, 'doctor.txt'), doctor)
  script('print-engineer', `B="$(dirname "$0")"\nif [ "$1" = doctor ]; then cat "$B/doctor.txt"; exit 0; fi\n${finish}`)
}
beforeEach(() => {
  bin = tmp(); job = tmp()
  vi.stubEnv('PATH', `${bin}:${process.env.PATH}`)
  script('bwrap', PASS); script('socat', 'exit 0')
  vi.stubEnv('HUB_ANTHROPIC_KEY', 'sk-hub-secret'); vi.stubEnv('TELEGRAM_BOT_TOKEN', 'tg-secret'); vi.stubEnv('OPENAI_API_KEY', 'oa-secret')
})
afterEach(() => vi.unstubAllEnvs())
const makePreview = () => writeFileSync(join(bin, 'make.sh'), `printf glTF0000000000000000 > view.glb; printf '\\x89PNG' > look.png`)
const ASKING = { status: 'question', say: 'Hmm.', title: 'Star ornament', questions: [{ ask: 'What shape?', options: ['Star', 'Ball'] }] }

describe('runTurn', () => {
  it('runs claude with the exact arguments, in the job folder, with a small environment', async () => {
    fakeClaude(envelope(ASKING))
    const t = await runTurn(job, 'ask')
    expect(t).toMatchObject({ status: 'question', title: 'Star ornament', questions: [{ ask: 'What shape?', options: ['Star', 'Ball'] }] })
    const argv = readFileSync(join(bin, 'argv.txt'), 'utf8').split('\n')
    expect(argv.slice(0, 1)).toEqual(['-p'])
    for (const [flag, value] of [['--model', 'sonnet'], ['--effort', 'medium'], ['--output-format', 'json'], ['--setting-sources', '']]) expect(argv[argv.indexOf(flag) + 1]).toBe(value)
    expect(argv[argv.indexOf('--allowedTools') + 1]).toMatch(/^Read\(\.\/\*\*\)(,Read\(\/\/[^,]+\/\*\*\))?$/) // this folder and Print Engineer, never a bare Read
    expect(argv[argv.indexOf('--tools') + 1]).toBe('Read') // --allowedTools alone leaves the other tools in
    expect(argv).not.toContain('--settings')
    for (const flag of ['--strict-mcp-config', '--no-session-persistence', '--json-schema', '--append-system-prompt']) expect(argv).toContain(flag)
    expect(argv).not.toContain('--resume'); expect(argv).not.toContain('--continue')
    expect(readFileSync(join(bin, 'cwd.txt'), 'utf8').trim()).toContain(job.split('/').pop()!)
    const env = readFileSync(join(bin, 'env.txt'), 'utf8')
    expect(env).toContain('PATH=')
    for (const secret of ['HUB_ANTHROPIC_KEY', 'TELEGRAM_BOT_TOKEN', 'OPENAI_API_KEY', 'sk-hub-secret']) expect(env).not.toContain(secret)
  })
  it('design steps may use tools; the ask step may only read', async () => {
    fakeClaude(envelope({ status: 'design', say: 'Done.' })); makePreview()
    await runTurn(job, 'design')
    const argv = readFileSync(join(bin, 'argv.txt'), 'utf8').split('\n')
    const tools = argv[argv.indexOf('--allowedTools') + 1]!.split(',')
    for (const t of ['Bash', 'Read(./**)', 'Edit(./**)']) expect(tools).toContain(t)
    for (const t of ['Read', 'Write', 'Edit', 'Glob', 'Grep']) expect(tools).not.toContain(t) // bare, they reach any file on the computer
    expect(argv[argv.indexOf('--tools') + 1]).toBe('Bash,Read,Edit,Write')
    expect(argv.join('\n')).toContain('view.glb and look.png go directly in it') // a real run put them in eng/, so its good design was refused
  })
  it('a design runs behind both walls', async () => {
    fakeClaude(envelope({ status: 'design', say: 'Done.' })); makePreview()
    expect((await runTurn(job, 'design')).status).toBe('design')
    const argv = readFileSync(join(bin, 'argv.txt'), 'utf8').split('\n')
    expect(JSON.parse(argv[argv.indexOf('--settings') + 1]!)).toMatchObject({ sandbox: { enabled: true, failIfUnavailable: true, allowUnsandboxedCommands: false } })
    expect(await haveLock()).toBe(true)
  })
  it.each(['ask', 'talk', 'design', 'change', 'repair'] as const)('a computer that refuses the lock never starts the AI: %s', async (step) => {
    script('bwrap', 'exit 1')
    fakeClaude(envelope({ status: 'design', say: 'Done.' })); makePreview()
    expect(await runTurn(job, step)).toMatchObject({ status: 'failed', problem: NO_LOCK })
    expect(existsSync(join(bin, 'argv.txt'))).toBe(false)
    expect(await haveLock()).toBe(false)
  })
  // The real bubblewrap, where the computer has it: what a command inside the outer wall can reach.
  const walled = (sh: string, home: string) => spawnSync(BWRAP, [...onlyNeeded(job, bin, null, { PATH: '/usr/bin:/bin', HOME: home }), 'bash', '-c', sh], { encoding: 'utf8' })
  it.runIf(spawnSync(BWRAP, ['--dev-bind', '/', '/', 'true']).status === 0)('the outer wall holds only what is listed', async () => {
    const home = tmp(), hub = join(import.meta.dirname, '..')
    writeFileSync(join(home, 'key'), 'decoy'); mkdirSync(join(home, '.claude'))
    const socket = createServer().listen(join(home, 's.sock')); await once(socket, 'listening')
    try {
      expect(walled('echo in > made; cat made', home).stdout).toBe('in\n') // the wall works at all, and the job folder is the real one
      expect(readFileSync(join(job, 'made'), 'utf8')).toBe('in\n')
      expect(walled(`cat ${home}/key ${hub}/package.json; ls -A /var /run/docker.sock; find / -type s -not -path '/proc/*'`, home).stdout).toBe('')
      expect(walled('touch /usr/x-brixo || echo refused', home).stdout).toBe('refused\n')
    } finally { socket.close() }
  }, 60_000) // it searches the whole disk: slow on a busy computer
  it.runIf(spawnSync(BWRAP, ['--dev-bind', '/', '/', 'true']).status === 0)('the outer wall keeps what a design needs: a linked Claude folder, the slicer behind its link, the measured fits', () => {
    const h = tmp(), far = tmp()
    writeFileSync(join(far, 'login'), 'L'); symlinkSync(far, join(h, '.claude'))
    for (const d of ['.local/bin', '.local/share/orca', '.config/print-engineer']) mkdirSync(join(h, d), { recursive: true })
    writeFileSync(join(h, '.local/share/orca/AppRun'), 'O'); symlinkSync(join(h, '.local/share/orca/AppRun'), join(h, '.local/bin/orca-slicer')); writeFileSync(join(h, '.config/print-engineer/fits.json'), 'F')
    const env = { PATH: `/usr/bin:/bin:${h}/.local/bin`, HOME: h }
    expect(spawnSync(BWRAP, [...onlyNeeded(job, bin, null, env), 'cat', `${h}/.claude/login`, `${h}/.local/bin/orca-slicer`, `${h}/.config/print-engineer/fits.json`], { encoding: 'utf8' }).stdout).toBe('LOF')
    expect((lockSettings(env) as any).sandbox.filesystem.denyRead).toEqual([join(h, '.claude'), far])
  })
  it.runIf(spawnSync(BWRAP, ['--dev-bind', '/', '/', 'true']).status === 0)('the wall of the print check has no Claude folder and no internet', () => {
    const h = tmp(); mkdirSync(join(h, '.claude')); writeFileSync(join(h, '.claude/login'), 'L')
    const sh = `cat ${h}/.claude/login; grep -c : /proc/net/dev; echo in > made; cat made`
    const run = (ai: boolean) => spawnSync(BWRAP, [...onlyNeeded(job, bin, null, { PATH: '/usr/bin:/bin', HOME: h }, ai), 'bash', '-c', sh], { encoding: 'utf8' }).stdout
    expect(run(false)).toBe('1\nin\n') // only its own loopback
    expect(run(true)).toMatch(/^L/)
  })
  it.runIf(spawnSync(BWRAP, ['--dev-bind', '/', '/', 'true']).status === 0)('the AI finds its own commands in /proc (when it does not, Claude waits for ever)', () => {
    for (const ai of [true, false]) {
      const r = spawnSync(BWRAP, [...onlyNeeded(job, bin, null, { PATH: '/usr/bin:/bin', HOME: tmp() }, ai), 'bash', '-c', 'cat /proc/$$/comm; true'], { encoding: 'utf8' })
      expect(r.stdout).toBe('bash\n')
    }
    const has = (root: boolean) => onlyNeeded(job, bin, null, {}, true, root).includes('--unshare-pid')
    expect([has(true), has(false)]).toEqual([false, true])
  })
  it('the wall holds the folder of a Print Engineer that came from pipx', () => {
    const h = tmp(), venv = join(h, '.local/share/pipx/venvs/print-engineer'); mkdirSync(join(venv, 'bin'), { recursive: true }); mkdirSync(join(h, '.local/bin'), { recursive: true })
    writeFileSync(join(venv, 'bin/print-engineer'), ''); symlinkSync(join(venv, 'bin/print-engineer'), join(h, '.local/bin/print-engineer'))
    expect(onlyNeeded(job, bin, null, { PATH: `${h}/.local/bin`, HOME: h })).toContain(venv)
  })
  it('a plain Print Engineer in ~/.local/bin does not open all of ~/.local', () => {
    const h = tmp(); mkdirSync(join(h, '.local/bin'), { recursive: true }); writeFileSync(join(h, '.local/bin/print-engineer'), '')
    const wall = onlyNeeded(job, bin, null, { PATH: `${h}/.local/bin`, HOME: h })
    expect(wall).toContain(join(h, '.local/bin')); expect(wall).not.toContain(join(h, '.local'))
    const own = join(h, 'orca/bin'); mkdirSync(own, { recursive: true }); writeFileSync(join(own, 'orca-slicer'), '')
    expect(onlyNeeded(job, bin, null, { PATH: own, HOME: h })).toContain(join(h, 'orca')) // its libraries lie beside bin
  })
  it.runIf(spawnSync(BWRAP, ['--dev-bind', '/', '/', 'true']).status === 0)('what a run leaves behind ends with its wall, also without the mark', async () => {
    const left = `env -i setsid /usr/bin/bash -c 'sleep 1; echo x > ${job}/late' >/dev/null 2>&1 & sleep 0.3`
    spawnSync(BWRAP, [...onlyNeeded(job, bin, null, { PATH: '/usr/bin:/bin', HOME: tmp() }, false), 'bash', '-c', left])
    await new Promise((r) => setTimeout(r, 1500))
    expect(existsSync(join(job, 'late'))).toBe(false)
  })
  it('the inner wall hides the Claude login and history, and opens no internet', () => {
    const { sandbox: s } = lockSettings({ HOME: '/home/x' }) as any
    expect(s.filesystem.denyRead).toEqual(['/home/x/.claude'])
    expect(s.network.allowedDomains).toBeUndefined()
  })
  it('plainOnly leaves files and folders, and takes links and pipes out at any depth', () => {
    const out = tmp(); writeFileSync(join(out, 'keep'), 'x'); mkdirSync(join(job, 'a')); writeFileSync(join(job, 'a/f'), 'x')
    symlinkSync(join(out, 'keep'), join(job, 'brief.md')); symlinkSync(out, join(job, 'a/sent')); symlinkSync('/nowhere', join(job, 'dead')); execFileSync('mkfifo', [join(job, 'pipe')])
    plainOnly(job)
    expect(readdirSync(job)).toEqual(['a']); expect(readdirSync(join(job, 'a'))).toEqual(['f']); expect(readFileSync(join(out, 'keep'), 'utf8')).toBe('x')
  })
  it('dropOldTmp removes only old folders of its own', () => {
    const base = tmp(); for (const n of ['brixo-part-old', 'brixo-part-new', 'other']) mkdirSync(join(base, n))
    utimesSync(join(base, 'brixo-part-old'), 1, 1); utimesSync(join(base, 'other'), 1, 1)
    dropOldTmp(Date.now(), base)
    expect(readdirSync(base).sort()).toEqual(['brixo-part-new', 'other'])
    dropOldTmp(Date.now(), join(base, 'missing')) // must not stop the Hub from starting
  })
  it('a letter split over two pieces of output stays whole', async () => {
    const reply = envelope({ status: 'question', say: 'Größe?', title: 't', questions: [{ ask: 'A?', options: ['a', 'b'] }] })
    fakeClaude(''); const at = Buffer.from(reply).indexOf(Buffer.from('ö')) + 1
    writeFileSync(join(bin, 'a'), Buffer.from(reply).subarray(0, at)); writeFileSync(join(bin, 'b'), Buffer.from(reply).subarray(at))
    script('claude', `cat "${bin}/a"; sleep 0.3; cat "${bin}/b"`)
    expect((await runTurn(job, 'ask')).say).toBe('Größe?')
  })
  it.runIf(existsSync('/proc/self/environ'))('killLeftovers stops only what this job left', async () => {
    const start = (dir: string) => spawn('sleep', ['60'], { env: { ...process.env, BRIXO_PART_RUN: `${dir}#x` }, stdio: 'ignore' })
    const mine = start(job), other = start(`${job}2`)
    await vi.waitFor(() => { for (const c of [mine, other]) expect(readFileSync(`/proc/${c.pid}/environ`, 'utf8')).toContain('BRIXO_PART_RUN') })
    const gone = new Promise((r) => mine.once('exit', (_c, sig) => r(sig)))
    killLeftovers(job)
    expect(await gone).toBe('SIGKILL'); expect(other.exitCode).toBeNull(); expect(other.signalCode).toBeNull()
    other.kill('SIGKILL')
  })
  it('a doctor that crashed is "could not check", not "nothing missing"', async () => {
    script('print-engineer', 'echo boom >&2; exit 1'); expect(await haveSlicer()).toBeNull()
    script('print-engineer', 'echo "missing OrcaSlicer: x"; exit 1'); expect(await haveSlicer()).toBe(false)
    script('print-engineer', 'echo ok'); expect(await haveSlicer()).toBe(true)
  })
  it('a link or path in "say" never reaches the owner', async () => {
    fakeClaude(envelope({ status: 'question', say: 'See https://viewer.example/s/abc123 and /root/secret/file.txt now', title: 't', questions: [{ ask: 'Open https://x.example/a — which shape?', options: ['Star', 'Ball'] }] }))
    const t = await runTurn(job, 'ask')
    expect(t.say).toBe('See and now')
    expect(t.questions[0]!.ask).not.toContain('http')
  })
  it('a design counts only with view.glb (starting glTF) and look.png made inside the folder', async () => {
    fakeClaude(envelope({ status: 'design', say: 'Done.' })) // says done, makes nothing
    expect(await runTurn(job, 'design')).toMatchObject({ status: 'failed', problem: "I couldn't make the preview of the design." })
    makePreview()
    expect(await runTurn(job, 'design')).toMatchObject({ status: 'design', files: ['view.glb', 'look.png'] })
    writeFileSync(join(bin, 'make.sh'), `printf 'not a glb at all' > view.glb; printf '\\x89PNG' > look.png`)
    expect((await runTurn(job, 'change')).status).toBe('failed')
  })
  it('a preview that is only a link inside the folder is refused, not accepted and then deleted', async () => {
    writeFileSync(join(bin, 'make.sh'), `printf glTF0000000000000000 > a.glb; printf x > a.png; ln -sf a.glb view.glb; ln -sf a.png look.png`)
    fakeClaude(envelope({ status: 'design', say: 'Done.' }))
    expect((await runTurn(job, 'design')).status).toBe('failed')
  })
  it('a symlink that points out of the folder is refused', async () => {
    const outside = tmp()
    writeFileSync(join(outside, 'real.glb'), GLB); writeFileSync(join(outside, 'real.png'), 'x')
    writeFileSync(join(bin, 'make.sh'), `ln -s ${outside}/real.glb view.glb; ln -s ${outside}/real.png look.png`)
    fakeClaude(envelope({ status: 'design', say: 'Done.' }))
    expect((await runTurn(job, 'design')).status).toBe('failed')
    expect(insideFile(job, 'view.glb')).toBeNull()
  })
  it.each([
    ['exit 1', '', 1, 'The AI did not finish.'],
    ['junk output', 'not json', 0, 'The AI gave an answer I could not read.'],
    ['an error result', JSON.stringify({ type: 'result', is_error: true }), 0, 'The AI gave no answer.'],
    ['an unusable status', envelope({ status: 'maybe' }), 0, 'The AI gave an answer I could not use.'],
    ['4 questions', envelope({ status: 'question', say: '', questions: Array(4).fill({ ask: 'Q?', options: ['a', 'b'] }) }), 0, 'The AI gave questions I could not use.'],
    ['a question with one option', envelope({ status: 'question', say: '', questions: [{ ask: 'Q?', options: ['a'] }] }), 0, 'The AI gave questions I could not use.'],
  ])('%s is a failed turn with a plain problem', async (_n, out, code, problem) => {
    fakeClaude(out, code)
    expect(await runTurn(job, 'ask')).toMatchObject({ status: 'failed', problem })
  })
  it('the last result line wins when the output has several JSON lines', async () => {
    fakeClaude([JSON.stringify({ type: 'system' }), envelope(ASKING)].join('\n'))
    expect((await runTurn(job, 'ask')).status).toBe('question')
  })
  it('stop kills the turn', async () => {
    script('claude', '[ "$1" = --version ] || sleep 30')
    const ac = new AbortController()
    const p = runTurn(job, 'ask', ac.signal)
    setTimeout(() => ac.abort(), 100)
    expect(await p).toMatchObject({ status: 'failed', problem: 'Stopped.' })
  })
})

describe('cleanText and parseTurn', () => {
  it('removes links and absolute paths, joins lines, caps the length', () => {
    expect(cleanText('Go to http://a.b/c and ~/x/y or C:\\Users\\me\\f.txt\nthen   stop')).toBe('Go to and or then stop')
    expect(cleanText('x'.repeat(400))).toHaveLength(300)
    expect(cleanText(7)).toBe('')
    expect(cleanText('half/half is fine')).toBe('half/half is fine')
  })
  it('a design status carries no questions', () => expect(parseTurn({ status: 'design', say: 'ok', questions: [{ ask: 'x', options: ['a', 'b'] }] })).toMatchObject({ status: 'design', questions: [] }))
  it('a design with no questions before it keeps its name', () => expect(parseTurn({ status: 'design', say: 'x', questions: [], title: 'Desk hook' }).title).toBe('Desk hook'))
})

describe('finishPart', () => {
  const make3mf = (content: string) => `mkdir -p "$1/print-projects/p" 2>/dev/null; mkdir -p "$2/print-projects/p"; printf '${content}' > "$2/print-projects/p/a.3mf"`
  it('passes only with exit 0 and a new .3mf that starts with PK', async () => {
    fakePe(`${make3mf('PK\\x03\\x04zip')}\necho "viewer link https://private.example/s/zzz"\nexit 0`)
    const r = await finishPart(job)
    expect(r).toEqual({ ok: true, files: ['print-projects/p/a.3mf'], fails: [] })
    expect(JSON.stringify(r)).not.toContain('private.example')
  })
  it('exit 1 is a fail, with the FAIL lines cleaned and no link in them', async () => {
    fakePe(`${make3mf('PK12')}\necho "FAIL wall too thin see https://private.example/s/zzz"\necho "FAIL overhang at /root/x/y.stl"\nexit 1`)
    const r = await finishPart(job)
    expect(r).toMatchObject({ ok: false, files: [], problem: 'FAIL wall too thin see' })
    expect(r.fails).toEqual(['FAIL wall too thin see', 'FAIL overhang at'])
  })
  it('its own slicer limit is a slow computer, a real fault beside it is not', async () => {
    const slow = 'echo "FAIL vase.stl support_blocks=None bed_contact=None mm2 timeout after 300 s"\necho "FAIL: 0/1 parts printable"'
    fakePe(`${slow}\nexit 1`)
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: TOO_LONG })
    fakePe('echo "TIMEOUT vase.stl slicer stopped after 300 s"\nexit 3') // 0.7.4: exit 3 = only the time limit
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: TOO_LONG })
    fakePe('echo "RuntimeError: vase.stl: OrcaSlicer timed out after 300 seconds" >&2\nexit 1')
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: TOO_LONG })
    fakePe(`${slow}\necho "FAIL wall vase.stl thin=9 min=0.2"\nexit 1`)
    expect((await finishPart(job)).problem).not.toBe(TOO_LONG)
    fakePe('echo "FAIL vase.stl support_blocks=None bed_contact=1 mm2 bed contact 1 mm2 < 25; timeout after 300 s"\nexit 1')
    expect((await finishPart(job)).problem).not.toBe(TOO_LONG)
  })
  it('no row passed: the reasons are in sweep.json, and one run cut off there is a slow computer', async () => {
    const sweep = (why: string) => fakePe(`echo '{"rows": [{"status": "FAIL", "reason": "${why}"}, {"status": "FAIL", "reason": "bridge 38 mm > 10"}]}' > "$2/sweep.json"\necho "FAIL vase.stl: no row passed"\nexit 1`)
    sweep('timeout after 300 s'); expect((await finishPart(job)).problem).toBe(TOO_LONG)
    fakePe(`echo '{"rows": [{"status": "TIMEOUT", "reason": "timeout after 300 s"}, {"status": "FAIL", "reason": "bridge 38 mm > 10"}]}' > "$2/sweep.json"\necho "FAIL a.stl: no row passed"\nexit 1`)
    expect((await finishPart(job)).problem).toBe('FAIL a.stl: no row passed') // 0.7.4: one part ran out of time, another is really wrong
    sweep('bridge 20 mm > 10'); expect((await finishPart(job)).problem).toBe('FAIL vase.stl: no row passed')
  })
  it('the optional 3D viewer is missing: finish stops at its last step, the file counts', async () => {
    fakePe(`${make3mf('PK12')}\necho "finish: view"\necho "finish: view stopped (exit 2)" >&2\nexit 2`)
    expect(await finishPart(job)).toEqual({ ok: true, files: ['print-projects/p/a.3mf'], fails: [] })
  })
  it('a stop at any other step is still a fail, even with a new file', async () => {
    fakePe(`${make3mf('PK12')}\necho "finish: guide stopped (exit 2)" >&2\nexit 2`)
    expect((await finishPart(job)).ok).toBe(false)
    fakePe(`${make3mf('PK12')}\necho "finish: view stopped (exit 1)" >&2\nexit 1`)
    expect((await finishPart(job)).ok).toBe(false)
  })
  it('exit 0 with no 3MF is not done', async () => {
    fakePe('echo fine\nexit 0')
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: 'The print check made no print file.' })
  })
  it('exit 0 with a file that is not a zip is not done', async () => {
    fakePe(`${make3mf('NOPE')}\nexit 0`)
    expect((await finishPart(job)).ok).toBe(false)
  })
  it('an old .3mf that was not rewritten does not count', async () => {
    mkdirSync(join(job, 'print-projects'), { recursive: true })
    writeFileSync(join(job, 'print-projects/old.3mf'), 'PK-old')
    fakePe('exit 0')
    expect((await finishPart(job)).ok).toBe(false)
  })
  it('no lock: the print check does not run', async () => {
    script('bwrap', 'exit 1'); fakePe(`${make3mf('PK12')}\nexit 0`)
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: NO_LOCK })
    expect(existsSync(join(job, 'print-projects'))).toBe(false)
  })
  it('OrcaSlicer missing in the doctor output gives the plain line', async () => {
    fakePe('echo "FAIL no slicer"\nexit 1', 'ok python\nmissing OrcaSlicer: printable and orient exit 2; check still works')
    expect(await finishPart(job)).toMatchObject({ ok: false, problem: 'This computer needs OrcaSlicer and its helpers to make the print file.' })
  })
})

describe('haveCommand and insideFile', () => {
  it('finds a command on PATH only', () => {
    script('print-engineer', 'exit 0')
    expect(haveCommand('print-engineer')).toBe(true)
    expect(haveCommand('no-such-command-xyz')).toBe(false)
    expect(haveCommand('print-engineer', { PATH: '/nonexistent' })).toBe(false)
  })
  it('refuses empty files, folders and ../ names', () => {
    writeFileSync(join(job, 'empty.png'), ''); mkdirSync(join(job, 'dir')); writeFileSync(join(job, 'ok.png'), 'x')
    expect(insideFile(job, 'empty.png')).toBeNull()
    expect(insideFile(job, 'dir')).toBeNull()
    expect(insideFile(job, '../' + job.split('/').pop() + '/ok.png')).not.toBeNull() // resolves inside: allowed
    expect(insideFile(job, '../../etc/passwd')).toBeNull()
    expect(insideFile(job, 'ok.png')).not.toBeNull()
    symlinkSync('/etc/passwd', join(job, 'link.png'))
    expect(insideFile(job, 'link.png')).toBeNull()
    expect(existsSync(join(job, 'ok.png'))).toBe(true)
  })
})

describe('review round 1: the runner', () => {
  it('an old preview is not the new design', async () => {
    fakeClaude(envelope({ status: 'design', say: 'Done.' })); makePreview()
    expect((await runTurn(job, 'design')).status).toBe('design')
    writeFileSync(join(bin, 'make.sh'), '') // the next turn makes nothing
    expect(await runTurn(job, 'change')).toMatchObject({ status: 'failed', problem: "I couldn't make the preview of the design." })
    writeFileSync(join(bin, 'make.sh'), `printf glTF1111111111111111 > view.glb`) // a new model with the old picture
    expect((await runTurn(job, 'repair')).status).toBe('failed')
  })
  it('a warning on stderr does not spoil a good answer', async () => {
    fakeClaude(envelope(ASKING)); writeFileSync(join(bin, 'make.sh'), `echo 'Warning: something harmless' >&2`)
    expect((await runTurn(job, 'ask')).status).toBe('question')
  })
  it.each(['sleep 20 &', 'setsid sleep 20 &'])('a leftover "%s" does not hold the job', async (left) => {
    fakeClaude(envelope(ASKING)); writeFileSync(join(bin, 'make.sh'), left)
    const t0 = Date.now()
    expect((await runTurn(job, 'ask')).status).toBe('question')
    expect(Date.now() - t0).toBeLessThan(6000)
  })
  it.each(['finished', 'stopped'])('a command in a session of its own does not write after the turn is %s', async (how) => {
    fakeClaude(envelope(ASKING))
    writeFileSync(join(bin, 'make.sh'), `setsid sh -c 'touch started; sleep 2; touch late' &\n${how === 'stopped' ? 'sleep 20' : 'while [ ! -e started ]; do sleep 0.05; done'}`)
    const stop = new AbortController()
    const turn = runTurn(job, 'ask', stop.signal)
    await vi.waitFor(() => expect(existsSync(join(job, 'started'))).toBe(true), 5000)
    if (how === 'stopped') stop.abort()
    expect((await turn).status).toBe(how === 'stopped' ? 'failed' : 'question')
    await new Promise((r) => setTimeout(r, 2500))
    expect(existsSync(join(job, 'late'))).toBe(false)
  }, 15_000)
  it('a job never starts the shared 3D viewer', async () => {
    fakeClaude(envelope(ASKING))
    await runTurn(job, 'ask')
    expect(readFileSync(join(bin, 'env.txt'), 'utf8')).toContain('CAD_BIN=brixo-needs-no-viewer')
  })
  it('a job turn never goes on the API key after a usage limit', async () => {
    vi.stubEnv('ANTHROPIC_API_KEY', 'sk-ant-x'); vi.stubEnv('HUB_CLAUDE_API_UNTIL', '2099-01-01T00:00:00Z'); vi.stubEnv('HUB_AI_DRIVER', '')
    fakeClaude(envelope(ASKING))
    await runTurn(job, 'ask')
    expect(readFileSync(join(bin, 'env.txt'), 'utf8')).not.toContain('ANTHROPIC_API_KEY')
  })
})

describe('missingTools', () => {
  it('names each of the four tools a print file needs', () => {
    for (const n of ['OrcaSlicer', 'xvfb-run', 'f3d', 'ffmpeg']) expect(missingTools(`found   embreex: 1\nmissing ${n}: it stops\n`)).toEqual([n])
    expect(missingTools('missing OrcaSlicer: a\nmissing ffmpeg: b')).toEqual(['OrcaSlicer', 'ffmpeg'])
  })
  it('does not count other missing rows or found ones', () => {
    expect(missingTools('missing cad viewer: x\nmissing OpenSCAD: y\nmissing Python 3.12 and packages: z\nfound   f3d: 2')).toEqual([])
  })
})
