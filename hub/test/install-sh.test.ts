// setup/install.sh run for real, on a throwaway copy: fake HOME, and every outside command is a stub. Nothing here touches this machine.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { manualStart, restartCommand, serviceExists } from '../src/configKeys.js'

const SCRIPT = new URL('../setup/install.sh', import.meta.url)
const TOOLS = ['bash', 'sh', 'env', 'uname', 'mkdir', 'chmod', 'cat', 'dirname', 'grep', 'sed', 'rm', 'id', 'timeout', 'sleep']

let t = '', root = '', home = '', bin = ''
const sh = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `#!/bin/sh\n${body}\n`); chmodSync(file, 0o755) }
const stub = (name: string, body = 'exit 0') => sh(join(bin, name), body)

beforeEach(() => {
  t = realpathSync(mkdtempSync(join(tmpdir(), 'brixo-install-')))
  root = join(t, 'brixo', 'hub'); home = join(t, 'home'); bin = join(t, 'bin')
  for (const d of [join(root, 'setup'), join(root, 'src'), home, bin]) mkdirSync(d, { recursive: true })
  copyFileSync(SCRIPT, join(root, 'setup/install.sh'))
  sh(join(root, 'node_modules/.bin/tsx'), 'echo "tsx $*"; pwd')
  for (const n of TOOLS) symlinkSync(execFileSync('sh', ['-c', `command -v ${n}`]).toString().trim(), join(bin, n))
  symlinkSync(process.execPath, join(bin, 'node'))
  stub('npm'); stub('curl'); stub('systemctl'); stub('tailscale'); stub('claude')
})
afterEach(() => rmSync(t, { recursive: true, force: true }))

const install = (o: { path?: string[]; env?: Record<string, string>; args?: string[] } = {}) => {
  const r = spawnSync(join(bin, 'bash'), [join(root, 'setup/install.sh'), ...(o.args ?? [])], {
    env: { HOME: home, SHELL: '/bin/bash', PATH: (o.path ?? [bin]).join(':'), ...o.env }, encoding: 'utf8', timeout: 60_000,
  })
  return { out: r.stdout + r.stderr, code: r.status }
}
const launcher = () => join(home, '.local/bin/hub')
const end = (out: string) => out.split('== Installed\n')[1] ?? ''

describe('install.sh: the hub command', () => {
  it('writes a launcher that runs this folder from any working folder, and never calls npm link', () => {
    stub('npm', 'echo "npm $*"')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).not.toContain('npm link')
    expect(lstatSync(launcher()).mode & 0o777).toBe(0o755)
    const r = spawnSync(launcher(), ['say', 'a b'], { cwd: home, env: { PATH: bin }, encoding: 'utf8' })
    expect(r.stdout).toBe(`tsx ${root}/src/cli.ts say a b\n${home}\n`)
  })
  it('adds the PATH line to ~/.bashrc once and says once to open a new Terminal', () => {
    const first = install(), second = install()
    expect(first.out.match(/open a new terminal/gi)).toHaveLength(1)
    expect(second.code).toBe(0)
    expect(readFileSync(join(home, '.bashrc'), 'utf8').match(/export PATH="\$HOME\/\.local\/bin:\$PATH"/g)).toHaveLength(1)
    expect(existsSync(join(home, '.profile'))).toBe(false)
  })
  it('zsh gets ~/.zshrc', () => {
    install({ env: { SHELL: '/usr/bin/zsh' } })
    expect(readFileSync(join(home, '.zshrc'), 'utf8')).toContain('.local/bin')
    expect(existsSync(join(home, '.bashrc'))).toBe(false)
  })
  it('~/.local/bin already in PATH: no profile line', () => {
    const { out } = install({ path: [join(home, '.local/bin'), bin] })
    expect(out).toContain('1. Close this window and open a new Terminal.')
    expect(existsSync(join(home, '.bashrc'))).toBe(false)
  })
  it('a different hub at ~/.local/bin/hub is left alone and the fallback is printed', () => {
    sh(launcher(), 'echo github')
    const { out } = install()
    expect(readFileSync(launcher(), 'utf8')).toBe('#!/bin/sh\necho github\n')
    expect(out).toContain(`cd ${root} && npx hub <command>`)
  })
  it('a different hub earlier in PATH: ours is written and its full path is printed', () => {
    sh(join(t, 'other/hub'), 'echo github')
    const { out } = install({ path: [join(t, 'other'), join(home, '.local/bin'), bin] })
    expect(readFileSync(launcher(), 'utf8')).toContain('# brixo-hub-launcher')
    expect(out).toContain('~/.local/bin/hub <command>')
  })
  it('an old npm link to this folder is replaced, and the file it pointed at is not written through', () => {
    mkdirSync(join(root, 'bin')); writeFileSync(join(root, 'bin/hub.mjs'), 'old\n')
    mkdirSync(dirname(launcher()), { recursive: true }); symlinkSync(join(root, 'bin/hub.mjs'), launcher())
    install()
    expect(lstatSync(launcher()).isSymbolicLink()).toBe(false)
    expect(readFileSync(join(root, 'bin/hub.mjs'), 'utf8')).toBe('old\n')
  })
})

describe('install.sh: the end says what is left', () => {
  const LAST = 'Your keys and extras: open this folder in your AI and say set up my Brixo'
  const ai = () => `To add keys or extras another day, open Claude the same way (cd ${join(t, 'brixo')} && claude) and type: continue setting up my Brixo.`
  it('everything in place: only the keys line, then the three steps', () => {
    const { out } = install()
    expect(end(out).split('\n').filter(Boolean).slice(0, 5)).toEqual([LAST, '1. Close this window and open a new Terminal.', `2. Paste: cd ${join(t, 'brixo')} && claude`, '3. Type: set up my Brixo', ai()])
    expect(out).not.toContain('Nothing is missing')
  })
  const serveSays = (text: string) => sh(join(root, 'node_modules/.bin/tsx'), `[ "$2" = serve ] && printf '${text}'; exit 0`)
  const NOT_SERVED = 'Tailscale: Tailscale is not signed in or not running.\\nFix: sudo tailscale up\\nThen run: hub serve\\n'
  it('names Claude and the service when they are not ready', () => {
    stub('claude', '[ "$1 $2" = "auth status" ] && exit 1; exit 0')
    stub('systemctl', '[ "$2" = is-active ] && exit 3; exit 0')
    const e = end(install().out)
    expect(e).toContain('Claude Code: not signed in. Run claude once and sign in.')
    expect(e).toContain('The Hub is not running. Run: systemctl --user restart brixo')
  })
  it('a phone that cannot reach the Hub: the closing list repeats what hub serve said, and nothing else checks Tailscale', () => {
    serveSays(NOT_SERVED)
    rmSync(join(bin, 'tailscale'))
    const { out } = install({ path: [join(home, '.local/bin'), bin] })
    expect(end(out)).toContain('Tailscale: Tailscale is not signed in or not running.\nFix: sudo tailscale up\nThen run: hub serve\n')
    expect(out.split('== Installed')[0]).toContain('Fix: sudo tailscale up') // the step still prints it
    expect(end(out)).not.toContain('not installed')
  })
  it('hub serve says the phone reaches the Hub: no Tailscale line at the end', () => {
    serveSays('Tailscale: your phone reaches the Hub at https://hub.example.ts.net\\n')
    stub('tailscale', 'exit 1')
    expect(end(install().out)).not.toContain('Tailscale')
  })
  it('~/.local/bin not in PATH yet: every run: line gives the full path', () => {
    serveSays(NOT_SERVED)
    const { out } = install()
    expect(out).toContain('Then run: ~/.local/bin/hub serve')
    expect(out).not.toMatch(/run: hub /)
    expect(end(out)).toContain('1. Close this window and open a new Terminal.')
  })
  it('claude auth status that fails another way: says to sign in if needed', () => {
    stub('claude', '[ "$1 $2" = "auth status" ] && exit 2; exit 0')
    expect(end(install().out)).toContain('Run claude once and sign in, if you have not.')
  })
  it('an API key in .env skips the Claude lines', () => {
    stub('claude', 'exit 1')
    writeFileSync(join(root, '.env'), 'ANTHROPIC_API_KEY=x\n')
    expect(end(install().out)).not.toMatch(/Claude Code:|sign in, if/)
  })
  it('an API key in .env does not hide that Claude Code is not installed', () => {
    rmSync(join(bin, 'claude'))
    writeFileSync(join(root, '.env'), 'ANTHROPIC_API_KEY=x\n')
    expect(end(install().out)).toContain('Claude Code: not installed.')
  })
  it('no systemctl: no error, and the start command is printed', () => {
    rmSync(join(bin, 'systemctl'))
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).not.toContain('systemctl: command not found')
    expect(end(out)).toContain(`Start the Hub by hand: ${manualStart(root)}`)
  })
  it('npm ci is quiet about audit and funding; a dry run says would run for Node and writes nothing', () => {
    stub('npm', 'echo "npm $*"')
    expect(install().out).toContain(`npm ci --no-audit --no-fund --prefix ${root}`)
    rmSync(home, { recursive: true }); mkdirSync(home)
    rmSync(join(bin, 'node'))
    const { out } = install({ args: ['--dry-run'] })
    expect(out).toContain('would run: ')
    expect(out).not.toContain('installing:')
    if (process.platform === 'linux') expect(out).toContain('sudo DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs')
    expect(existsSync(join(home, '.local'))).toBe(false)
  })
})

describe('install.sh: no user services', () => {
  const unit = () => join(home, '.config/systemd/user/brixo.service')
  const noServices = () => stub('systemctl', '[ "$2" = daemon-reload ] && exit 1; exit 0')
  it('writes no service file, so the Hub is started by hand', () => {
    noServices()
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(existsSync(unit())).toBe(false)
    expect(serviceExists('linux', home)).toBe(false)
    expect(restartCommand(root, 'linux', home)).toBe(manualStart(root))
  })
  it('a rerun from a shell that cannot reach the services keeps the working service file', () => {
    install()
    const before = readFileSync(unit(), 'utf8')
    noServices()
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(readFileSync(unit(), 'utf8')).toBe(before)
    expect(end(out)).toContain('This window cannot reach the Hub\'s service')
    expect(out).not.toMatch(/no user services|by hand/)
  })
  it('leaves a service file that runs another folder', () => {
    install()
    noServices()
    writeFileSync(unit(), 'WorkingDirectory=/srv/other\n')
    install()
    expect(readFileSync(unit(), 'utf8')).toBe('WorkingDirectory=/srv/other\n')
  })
})

describe('install.sh: files it cannot write do not stop the install', () => {
  it('a profile that cannot be written: prints the line and goes on', () => {
    mkdirSync(join(home, '.bashrc'))
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).toContain('Add this line to it yourself:\n  export PATH="$HOME/.local/bin:$PATH"')
    expect(end(out)).toContain('set up my Brixo')
  })
  it('a launcher that cannot be written: npx hub is used and the install goes on', () => {
    writeFileSync(join(home, '.local'), '')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).toContain(`cd ${root} && npx hub <command>`)
    expect(end(out)).toContain('set up my Brixo')
  })
})

describe('install.sh: the PATH line for other shells', () => {
  it('fish gets conf.d/brixo.fish, once', () => {
    install({ env: { SHELL: '/usr/bin/fish' } })
    install({ env: { SHELL: '/usr/bin/fish' } })
    expect(readFileSync(join(home, '.config/fish/conf.d/brixo.fish'), 'utf8').match(/fish_add_path "\$HOME\/\.local\/bin"/g)).toHaveLength(1)
    expect(existsSync(join(home, '.bashrc'))).toBe(false)
  })
  const mac = () => { rmSync(join(bin, 'uname')); stub('uname', 'echo Darwin'); stub('launchctl') }
  it.each([['.bash_login'], ['.profile']])('Mac bash uses %s when it is the one that exists', (name) => {
    mac()
    writeFileSync(join(home, name), 'mine\n')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(readFileSync(join(home, name), 'utf8')).toContain('.local/bin')
    expect(existsSync(join(home, '.bash_profile'))).toBe(false)
    expect(out).toContain('run: ~/.local/bin/hub pair')
  })
  it('Mac bash with no profile file: ~/.bash_profile', () => {
    mac()
    install()
    expect(readFileSync(join(home, '.bash_profile'), 'utf8')).toContain('.local/bin')
  })
})

describe('install.sh: a folder with a space', () => {
  it('the npx fallback is quoted', () => {
    const spaced = join(t, 'my brixo', 'hub')
    mkdirSync(join(spaced, 'setup'), { recursive: true })
    copyFileSync(SCRIPT, join(spaced, 'setup/install.sh'))
    sh(join(spaced, 'node_modules/.bin/tsx'), 'exit 0')
    sh(launcher(), 'echo github')
    root = spaced
    sh(join(spaced, 'node_modules/.bin/tsx'), `[ "$2" = serve ] && printf 'Tailscale: X.\\nFix: Y\\nThen run: hub serve\\n'; exit 0`)
    const { out } = install()
    expect(out).toContain(`Then run: cd ${spaced.replace(/ /g, '\\ ')} && npx hub serve`)
    expect(out).toContain(`cd ${spaced.replace(/ /g, '\\ ')} && npx hub <command>`)
  })
})
