// setup/engineer.sh run for real, on a throwaway copy: fake HOME, and every outside command is a stub that logs its call. Nothing here touches this machine.
import { execFileSync, spawnSync } from 'node:child_process'
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

const SCRIPT = new URL('../setup/engineer.sh', import.meta.url)
const TOOLS = ['bash', 'sh', 'mkdir', 'mktemp', 'chmod', 'cat', 'dirname', 'grep', 'sed', 'rm', 'mv', 'ln', 'readlink', 'cp', 'cmp', 'tee', 'install']
const TREE = 'a44e3608a6256733287861689ff72312254170cc'
const SHA = 'd12fb8c8eac1aecd2dfb6377acd48f994f8fa439ed5292fa532dd82880f029fd'
const START = 'This installs the designer: the free programs Brixo needs to design 3D prints. It downloads about 800 MB and takes 5 to 20 minutes. A lot of text will scroll. That is normal. Keep this window open.'
const WAIT = 'Wait 5 minutes, then type this again: hub install engineer'

let t = '', root = '', home = '', bin = '', log = '', box = ''
const sh = (file: string, body: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `#!/bin/sh\n${body}\n`); chmodSync(file, 0o755) }
const stub = (name: string, body = '') => sh(join(bin, name), `echo "${name} $*" >>"${log}"\n${body}`)
const state = (name: string, text: string) => writeFileSync(join(box, name), text)

beforeEach(() => {
  t = realpathSync(mkdtempSync(join(tmpdir(), 'brixo-engineer-')))
  root = join(t, 'brixo', 'hub'); home = join(t, 'home'); bin = join(t, 'bin'); log = join(t, 'calls'); box = join(t, 'box')
  for (const d of [join(root, 'setup'), home, bin, box]) mkdirSync(d, { recursive: true })
  writeFileSync(log, '')
  // The two places outside the home folder move into the throwaway one, and the owner stays this user.
  writeFileSync(join(root, 'setup/engineer.sh'), readFileSync(SCRIPT, 'utf8').replace('/usr/local/lib/brixo/bwrap', lockCopy()).replaceAll('/etc/apparmor.d', join(t, 'apparmor.d')).replace('-o root -g "$(id -gn)" ', ''))
  mkdirSync(join(t, 'apparmor.d'))
  for (const n of TOOLS) symlinkSync(execFileSync('sh', ['-c', `command -v ${n}`]).toString().trim(), join(bin, n))
  state('glibc', 'glibc 2.39'); state('arch', 'x86_64'); state('os', 'Linux'); state('free', '9000000'); state('head', TREE); state('missing', ''); state('doctor-missing', ''); state('uid', '1000')
  stub('uname', `[ "$1" = -m ] && cat "${box}/arch" || cat "${box}/os"`)
  stub('getconf', `cat "${box}/glibc"; echo`)
  stub('df', `printf 'Filesystem 1024-blocks Used Available Capacity Mounted\\n/dev/x 1 1 %s 1%% /\\n' "$(cat "${box}/free")"`)
  stub('id', `cat "${box}/uid"; echo`)
  stub('python', `[ -e "${box}/oldpython" ] && exit 1; exit 0`)
  stub('apt-get', `[ -e "${box}/aptfail" ] && exit 100; exit 0`)
  stub('dpkg-query', `for p; do :; done; grep -qxF "$p" "${box}/missing" && exit 1; printf 'install ok installed\\n'; [ -e "${box}/twoarch" ] && printf 'install ok installed\\n'; exit 0`)
  stub('sudo', `case "$1" in -n) [ -e "${box}/nopasswd" ] || exit 1; exit 0 ;; -v) [ -e "${box}/badpass" ] && exit 1; exit 0 ;; esac; "$@"`)
  // The fake print-engineer: its doctor lists what box/doctor-missing names, and OrcaSlicer while there is no orca-slicer.
  sh(join(box, 'pe'), `echo "print-engineer $*" >>"${log}"
[ "$1" = --version ] && { echo "print-engineer 0.7.2"; exit 0; }
for n in "Python 3.12 and packages" embreex OrcaSlicer xvfb-run f3d ffmpeg; do
  if grep -qxF "$n" "${box}/doctor-missing" || { [ "$n" = OrcaSlicer ] && ! [ -e "$HOME/.local/bin/orca-slicer" ]; }; then echo "missing $n: it stops"; else echo "found   $n: 1.0"; fi
done`)
  sh(join(box, 'install.sh'), `echo "install.sh PYTHON=$PYTHON" >>"${log}"
[ -e "${box}/pipfail" ] && exit 1
mkdir -p .venv/bin && cp "${box}/pe" .venv/bin/print-engineer`)
  stub('git', `if [ "$1" = -C ]; then d=$2; shift 2; else d=; fi
case "$1" in
  clone) [ -e "${box}/offline" ] && exit 128; for a; do :; done; mkdir -p "$a/.git" && cp "${box}/install.sh" "$a/install.sh" && echo https://github.com/SignalEngine/print-engineer.git >"$a/.git/origin" ;;
  remote) cat "$d/.git/origin" 2>/dev/null || exit 128 ;;
  rev-parse) [ "$2" = 'HEAD^{tree}' ] && [ -d "$d/.git" ] || exit 128; cat "${box}/head"; echo ;;
  fetch) [ -e "${box}/offline" ] && exit 128; exit 0 ;;
esac`)
  stub('curl', `[ -e "${box}/offline" ] && exit 6
while [ $# -gt 0 ]; do [ "$1" = -o ] && out=$2; shift; done
printf '#!/bin/sh\\nmkdir -p squashfs-root/resources/profiles\\necho run >squashfs-root/AppRun\\nchmod +x squashfs-root/AppRun\\n' >"$out"`)
  // box/nolock: this computer refuses the lock, except to the allowed copy.
  stub('bwrap', `case "$0" in "${lockCopy()}") [ -e "${box}/allowed" ] ;; *) ! [ -e "${box}/nolock" ] ;; esac`)
  stub('apparmor_parser', `[ -e "${box}/badrule" ] && exit 1; : >"${box}/allowed"`)
  stub('sha256sum', `read -r sum file; echo "sha256 $sum" >>"${log}"; [ -e "${box}/badsum" ] && exit 1; exit 0`)
})
afterEach(() => rmSync(t, { recursive: true, force: true }))

const install = (args: string[] = [], path = [bin]) => {
  const r = spawnSync(join(bin, 'bash'), [join(root, 'setup/engineer.sh'), ...args], {
    env: { HOME: home, PATH: path.join(':'), PYTHON: join(bin, 'python') }, encoding: 'utf8', timeout: 60_000, input: '',
  })
  return { out: r.stdout + r.stderr, code: r.status }
}
const lockCopy = () => join(t, 'lock/bwrap')
const calls = () => readFileSync(log, 'utf8')
const peDir = () => join(home, '.local/share/print-engineer')
const orcaDir = () => join(home, '.local/share/orca-slicer')
const peLink = () => join(home, '.local/bin/print-engineer')
const orcaLink = () => join(home, '.local/bin/orca-slicer')
const ending = () => [WAIT, `Still stuck? Type: cd ${join(t, 'brixo')} && claude   Then type: the designer does not install`]

describe('engineer.sh: an unsupported computer is refused before anything', () => {
  const cases: [string, () => void][] = [
    ['old glibc', () => state('glibc', 'glibc 2.36')],
    ['python 3.11', () => state('oldpython', '')],
    ['not Linux', () => state('os', 'Darwin')],
    ['no apt-get', () => rmSync(join(bin, 'apt-get'))],
  ]
  for (const [name, arrange] of cases) it(name, () => {
    arrange()
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toMatch(/This computer has .+\. Brixo Engineer needs Ubuntu 24\.04 or newer, or Debian 13 or newer\. Nothing was downloaded or changed\./)
    expect(out).toContain('The rest of Brixo works without it.')
    expect(out).not.toContain('type this again')
    expect(calls()).not.toMatch(/^(git|curl|sudo|apt-get) /m)
    expect(readdirSync(home)).toEqual([])
    const dry = install(['--dry-run'])
    expect(dry.code).toBe(1)
    expect(dry.out).toContain('The rest of Brixo works without it.')
  })
  it('little disk: refused before any change, with no wait', () => {
    state('free', '2000000')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('This needs 3 GB of free space on this computer. Delete some files first.')
    expect(out).toContain('Type this again: hub install engineer')
    expect(out).not.toContain('Wait 5 minutes')
    expect(calls()).not.toMatch(/^(git clone|curl|sudo|apt-get) /m)
    expect(readdirSync(home)).toEqual([])
  })
})

describe('engineer.sh: system programs', () => {
  it('no terminal and no passwordless sudo: exit 3, one line to paste, nothing else', () => {
    state('missing', 'f3d\nxvfb\n')
    const { out, code } = install()
    expect(code, out).toBe(3)
    expect(out.split('\n').filter((l) => l.includes('sudo '))).toEqual(['sudo apt-get update && sudo apt-get install -y --no-install-recommends xvfb f3d'])
    expect(out).toContain('Run this line in a terminal, then run: hub install engineer')
    expect(out).not.toContain('Still stuck')
    expect(calls()).not.toMatch(/^(git|curl|apt-get) /m)
  })
  it('passwordless sudo: says why, updates, installs only what is missing', () => {
    state('missing', 'f3d\n'); state('nopasswd', '')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).toContain('It may ask for the password you use to log in to this computer. Nothing shows while you type it. That is normal. Type it and press Enter.')
    expect(calls()).toContain('apt-get update\n')
    expect(calls()).toContain('apt-get install -y --no-install-recommends f3d\n')
  })
  it('root calls apt-get with no sudo; a failed apt says so', () => {
    state('missing', 'f3d\n'); state('uid', '0'); state('aptfail', '')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('The free system programs did not install. The computer may be busy with updates.')
    for (const l of ending()) expect(out).toContain(l)
    expect(calls()).not.toMatch(/^sudo /m)
  })
  it('a package installed for two CPU types is not missing', () => {
    state('twoarch', '')
    expect(install().code).toBe(0)
    expect(calls()).not.toMatch(/^(sudo|apt-get) /m)
  })
  it('nothing missing: no sudo', () => {
    install()
    expect(calls()).not.toMatch(/^(sudo|apt-get) /m)
  })
})

describe('engineer.sh: a good run', () => {
  it('prints the fixed words, and both links are symlinks to the right targets', () => {
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out.startsWith(START)).toBe(true)
    for (const s of ['Step 1 of 4: free system programs', 'Step 2 of 4: Print Engineer, which draws the parts', 'Step 3 of 4: OrcaSlicer, which makes the print file', 'Step 4 of 4: a last check']) expect(out).toContain(s)
    expect(out.trimEnd().split('\n').slice(-2)).toEqual(['The designer is ready.', 'Go back to Brixo on your phone. The message there goes away within a minute. You can close this window.'])
    expect(lstatSync(peLink()).isSymbolicLink()).toBe(true)
    expect(readlinkSync(peLink())).toBe(join(peDir(), '.venv/bin/print-engineer'))
    expect(lstatSync(orcaLink()).isSymbolicLink()).toBe(true)
    expect(readlinkSync(orcaLink())).toBe(join(orcaDir(), 'AppRun'))
    expect(calls()).toContain('git clone --depth 1 --branch v0.7.2 https://github.com/SignalEngine/print-engineer.git')
    expect(calls()).toContain(`install.sh PYTHON=${join(bin, 'python')}`)
    expect(calls()).toContain(`sha256 ${SHA}`)
    expect(calls()).toContain('https://github.com/OrcaSlicer/OrcaSlicer/releases/download/v2.4.2/OrcaSlicer_Linux_AppImage_Ubuntu2404_V2.4.2.AppImage')
    expect(readdirSync(join(home, '.local/share')).sort()).toEqual(['orca-slicer', 'print-engineer'])
  })
  it.each([['0.6.4', 1], ['0.7.0', 0]])('another print-engineer, version %s: kept only when new enough', (v, code) => {
    mkdirSync(join(home, '.local/bin'), { recursive: true })
    sh(peLink(), `[ "$1" = --version ] && { echo "print-engineer ${v}"; exit 0; }; exec "${box}/pe" "$@"`)
    const r = install()
    expect(r.code, r.out).toBe(code)
    expect(r.out.includes('It is kept as it is.')).toBe(code === 0)
  })
  it('another processor is refused before anything', () => {
    state('arch', 'aarch64')
    const r = install()
    expect(r.code).toBe(1); expect(r.out).toContain('This computer has an aarch64 processor.'); expect(r.out).toContain('Nothing was downloaded or changed.')
    expect(calls()).not.toMatch(/apt-get|git|curl|sudo/)
  })
  it('a second run downloads nothing, needs no free space', () => {
    install()
    writeFileSync(log, ''); state('free', '1000')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(calls()).not.toMatch(/^(git clone|git -C \S+ fetch|curl|install\.sh)/m)
  })
  it('our folder at an older commit is fetched, not cloned', () => {
    install()
    writeFileSync(log, ''); state('head', 'old')
    const { out, code } = install()
    expect(calls()).toContain('fetch --force --depth 1 origin tag v0.7.2')
    expect(calls()).not.toContain('git clone')
    expect(code, out).toBe(1) // the stub checkout does not move HEAD
    expect(out).toContain('The download is not the expected file. Try again later: hub install engineer')
  })
})

describe('engineer.sh: failures end in plain words', () => {
  it('wrong commit', () => {
    state('head', 'deadbeef')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('The download is not the expected file. Try again later: hub install engineer')
    expect(out).not.toContain('Wait 5 minutes')
    expect(out).toContain('Still stuck?')
    expect(existsSync(peLink())).toBe(false)
  })
  it('wrong sha256: no orca-slicer link and no leftover folder', () => {
    state('badsum', '')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('The download is not the expected file. Try again later: hub install engineer')
    expect(existsSync(orcaLink())).toBe(false)
    expect(readdirSync(join(home, '.local/share'))).toEqual(['print-engineer'])
  })
  it('a failed download', () => {
    state('offline', '')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('Check your internet connection and the free disk space, then run it again: hub install engineer')
    expect(out).not.toContain('Wait 5 minutes')
  })
  it('a wrong password (on a terminal, from script(1))', () => {
    state('missing', 'f3d\n'); state('badpass', '')
    const r = spawnSync('/usr/bin/script', ['-qec', `'${join(bin, 'bash')}' '${join(root, 'setup/engineer.sh')}'`, '/dev/null'], {
      env: { HOME: home, PATH: bin, PYTHON: join(bin, 'python'), SHELL: join(bin, 'bash') }, encoding: 'utf8', timeout: 60_000,
    })
    expect(r.status, r.stdout).toBe(1)
    expect(r.stdout).toContain('The password was not accepted.')
    expect(r.stdout).toContain(WAIT)
    expect(calls()).not.toMatch(/^apt-get /m)
  })
  it('print-engineer setup fails', () => {
    state('pipfail', '')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('Print Engineer did not finish its setup.')
    for (const l of ending()) expect(out).toContain(l)
  })
  it('a tool still missing at the end', () => {
    state('doctor-missing', 'f3d\n')
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain('missing f3d: it stops')
    expect(out).toContain('Some free programs did not install: f3d.')
    for (const l of ending()) expect(out).toContain(l)
  })
  it('another argument: usage, exit 2', () => {
    const { out, code } = install(['--yes'])
    expect(code).toBe(2)
    expect(out).toContain('Usage: engineer.sh [--dry-run]')
    expect(calls()).not.toMatch(/^(git|curl|sudo|apt-get) /m)
  })
})

describe('engineer.sh: the safety lock', () => {
  it('works already: nothing is copied, no sudo', () => {
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(existsSync(lockCopy())).toBe(false); expect(calls()).not.toMatch(/^(sudo|apparmor_parser) /m)
  })
  it('refused: only our own copy gets the permission, the second run changes nothing, an updated bwrap is copied again', () => {
    state('nolock', ''); state('nopasswd', '')
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(out).toContain('a copy of the lock program goes to'); expect(out).toContain('The designer is ready.')
    expect(readFileSync(join(t, 'apparmor.d/brixo-bwrap'), 'utf8')).toContain(`profile brixo-bwrap ${lockCopy()} flags=(unconfined) {\n  userns,\n}`)
    expect(lstatSync(lockCopy()).mode & 0o777).toBe(0o750)
    writeFileSync(log, '')
    expect(install().code).toBe(0); expect(calls()).not.toMatch(/^apparmor_parser /m)
    writeFileSync(join(bin, 'bwrap'), `${readFileSync(join(bin, 'bwrap'), 'utf8')}# newer\n`); chmodSync(join(bin, 'bwrap'), 0o755)
    expect(install().code).toBe(0); expect(readFileSync(lockCopy(), 'utf8')).toContain('# newer')
  })
  it('refused, and nobody can type a password: exit 3 with the next step', () => {
    state('nolock', '')
    const { out, code } = install()
    expect(code, out).toBe(3)
    expect(out).toContain('Open a terminal on this computer and run: hub install engineer'); expect(out).not.toContain('The designer is ready.')
  })
  it.each([['the rule does not load', () => { state('nopasswd', ''); state('badrule', '') }, 'The safety lock could not be set up.'], ['no AppArmor here', () => rmSync(join(t, 'apparmor.d'), { recursive: true }), 'This computer refuses the safety lock']])('%s: plain words, never "ready"', (_n, arrange, words) => {
    state('nolock', ''); arrange()
    const { out, code } = install()
    expect(code, out).toBe(1); expect(out).toContain(words); expect(out).not.toContain('The designer is ready.')
  })
})

describe('engineer.sh: what is already there', () => {
  const foreign = (path: string, how: () => void, check: () => void) => {
    how()
    const { out, code } = install()
    expect(code, out).toBe(1)
    expect(out).toContain(`Move ${path} away, then run it again: hub install engineer`)
    check()
  }
  it('a foreign folder where Print Engineer goes', () => foreign(peDir(), () => { mkdirSync(peDir(), { recursive: true }); writeFileSync(join(peDir(), 'mine'), 'x') }, () => expect(readdirSync(peDir())).toEqual(['mine'])))
  it('a foreign folder where OrcaSlicer goes', () => foreign(orcaDir(), () => { mkdirSync(orcaDir(), { recursive: true }); writeFileSync(join(orcaDir(), 'mine'), 'x') }, () => expect(readdirSync(orcaDir())).toEqual(['mine'])))
  it('an OrcaSlicer someone unpacked there is never deleted', () => foreign(orcaDir(), () => sh(join(orcaDir(), 'AppRun'), 'mine'), () => expect(readFileSync(join(orcaDir(), 'AppRun'), 'utf8')).toBe('#!/bin/sh\nmine\n')))
  it('a broken real file at the print-engineer link', () => foreign(peLink(), () => sh(peLink(), 'exit 1'), () => expect(readFileSync(peLink(), 'utf8')).toBe('#!/bin/sh\nexit 1\n')))
  it('a broken real file at the orca-slicer link', () => {
    mkdirSync(dirname(orcaLink()), { recursive: true })
    state('doctor-missing', 'OrcaSlicer\n')
    foreign(orcaLink(), () => writeFileSync(orcaLink(), 'mine'), () => expect(readFileSync(orcaLink(), 'utf8')).toBe('mine'))
    expect(calls()).not.toMatch(/^curl /m)
  })
  it('a link into a folder that only starts like ours is foreign', () => foreign(peLink(), () => { mkdirSync(dirname(peLink()), { recursive: true }); symlinkSync(join(home, '.local/share/print-engineer-old/pe'), peLink()) }, () => expect(readlinkSync(peLink())).toBe(join(home, '.local/share/print-engineer-old/pe'))))
  it('a working print-engineer that is not ours is kept', () => {
    sh(peLink(), `exec "${box}/pe" "$@"`)
    const { out, code } = install()
    expect(code, out).toBe(0)
    expect(lstatSync(peLink()).isSymbolicLink()).toBe(false)
    expect(existsSync(peDir())).toBe(false)
  })
  it('a working print-engineer elsewhere on PATH is kept', () => {
    sh(join(t, 'other/print-engineer'), `exec "${box}/pe" "$@"`)
    const { out, code } = install([], [bin, join(t, 'other')])
    expect(code, out).toBe(0)
    expect(existsSync(peLink())).toBe(false)
    expect(calls()).not.toContain('git clone')
  })
})

describe('engineer.sh --dry-run', () => {
  it('prints every step, probes nothing and changes nothing', () => {
    state('missing', 'f3d\n'); state('free', '1000')
    const { out, code } = install(['--dry-run'])
    expect(code, out).toBe(0)
    for (const s of ['would', 'apt-get install', 'libwebkit2gtk-4.1-0', 'v0.7.2', SHA, 'orca-slicer', 'print-engineer doctor']) expect(out).toContain(s)
    expect(calls()).not.toMatch(/^(git|curl|sudo|apt-get|dpkg-query|df|print-engineer) /m)
    expect(readdirSync(home)).toEqual([])
  })
})
