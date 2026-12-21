import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { openDb } from '../src/db.js'
import { createTts, DEFAULT_DAILY_CHARS } from '../src/tts.js'
import { loadForms } from './russian-deck.js'
import { stripStress } from '../src/russian.js'

// Voice gate: 30 stress-trap phrases, three text forms, rated blind by a Russian speaker.
// Run: cd hub && npx tsx --env-file=.env scripts/russian-voice-gate.ts check|render|result
export type Trap = { n: number; acute: string; trap: string; meaning: string; ipa: string }
export const loadTraps = (p = 'russian/stress-traps.tsv'): Trap[] =>
  readFileSync(p, 'utf8').split('\n').filter(Boolean).map((l) => { const [n, acute, trap, meaning, ipa] = l.split('\t'); return { n: Number(n), acute, trap, meaning, ipa } })

const VARIANTS = ['A', 'B', 'C'] as const
export type V = (typeof VARIANTS)[number]
export const PERMS: V[][] = [['A', 'B', 'C'], ['A', 'C', 'B'], ['B', 'A', 'C'], ['B', 'C', 'A'], ['C', 'A', 'B'], ['C', 'B', 'A']]
const permFor = (n: number, have: V[]): V[] => PERMS[(n - 1) % 6].filter((v) => have.includes(v))

export function variantText(t: Trap, v: V): string {
  const plain = stripStress(t.acute)
  if (v === 'A') return plain
  if (v === 'B') return t.acute
  const w = stripStress(t.trap)
  const i = plain.toLowerCase().indexOf(w.toLowerCase())
  return plain.slice(0, i) + `<phoneme alphabet="ipa" ph="${t.ipa}">${plain.slice(i, i + w.length)}</phoneme>` + plain.slice(i + w.length)
}

/** Code: RU1- plus 90 characters (1 right, 0 not right, x no clip): phrase by phrase, clip 1 to 3. */
export function scoreCode(code: string, traps: Trap[]): Record<V, number> & { c: boolean } {
  const body = code.trim().replace(/^RU1-/, '')
  if (body.length !== traps.length * 3 || /[^10x]/.test(body)) throw new Error('bad code')
  const haveC = traps.some((_, i) => body[i * 3 + 2] !== 'x')
  const have: V[] = haveC ? ['A', 'B', 'C'] : ['A', 'B']
  const s: Record<V, number> = { A: 0, B: 0, C: 0 }
  traps.forEach((t, i) => permFor(t.n, have).forEach((v, k) => { if (body[i * 3 + k] === '1') s[v]++ }))
  return { ...s, c: haveC }
}

export function decide(s: Record<V, number>): { pass: boolean; form?: 'plain' | 'acute'; onlyC?: boolean } {
  const ab = Math.max(s.A, s.B)
  if (ab >= 29) return { pass: true, form: s.B > s.A ? 'acute' : 'plain' }
  return { pass: false, onlyC: s.C >= 29 }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
function markTrap(t: Trap): string {
  const plain = stripStress(t.acute), w = stripStress(t.trap)
  const i = plain.toLowerCase().indexOf(w.toLowerCase())
  const stressed = [...t.trap.toLowerCase()].map((c, k, a) => (a[k + 1] === '\u0301' ? c.toUpperCase() : c)).filter((c) => c !== '\u0301').join('')
  return esc(plain.slice(0, i)) + `<b><u>${esc(stressed)}</u></b>` + esc(plain.slice(i + w.length))
}

export function rateHtml(traps: Trap[], clips: Map<string, Buffer>, have: V[]): string {
  const rows = traps.map((t) => {
    const perm = permFor(t.n, have)
    const items = perm.map((v, k) => `<div class="clip"><span>Clip ${k + 1}</span><audio controls preload="none" src="data:audio/mpeg;base64,${clips.get(`${t.n}-${v}`)!.toString('base64')}"></audio><label><input type="checkbox" data-n="${t.n}" data-k="${k}"> Stress is right</label></div>`).join('')
    return `<section><h2>${t.n}. ${markTrap(t)}</h2><p class="m">${esc(t.meaning)}</p>${items}</section>`
  }).join('\n')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Russian stress check</title>
<style>body{font:16px/1.4 system-ui,sans-serif;max-width:40rem;margin:0 auto;padding:12px}section{border-top:1px solid #8884;padding:8px 0}h2{font-size:1.2rem;margin:.2rem 0}.m{margin:0 0 6px;opacity:.7}.clip{display:flex;flex-wrap:wrap;gap:8px;align-items:center;min-height:44px}.clip audio{height:44px;flex:1 1 200px}button{min-height:44px;font-size:1rem}textarea{width:100%;min-height:80px}</style>
<h1>Russian stress check</h1>
<p>30 short phrases, about 15 minutes. Play each clip. Tick it only if the marked word is stressed where the capital letter is. Robin is learning Russian, and this checks the computer voice says words right.</p>
${rows}
<button id="go">Make result code</button><textarea id="out" readonly></textarea>
<p>Copy this code and reply with it to the message that sent you this link.</p>
<script>document.getElementById('go').onclick=function(){var s='RU1-';for(var n=1;n<=${traps.length};n++)for(var k=0;k<3;k++){var e=document.querySelector('input[data-n="'+n+'"][data-k="'+k+'"]');s+=e?(e.checked?'1':'0'):'x'}document.getElementById('out').value=s}</script></html>`
}

const NOW = () => new Date().toISOString()
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }

async function check() {
  const forms = loadForms('data/russian/src')
  const traps = loadTraps()
  let found = 0, mismatch = 0
  for (const t of traps) {
    const ok = forms.get(stripStress(t.trap).toLowerCase())?.has(t.trap.toLowerCase()) ?? false
    if (ok) found++
    console.log(t.n, ok ? 'FOUND' : 'NOT FOUND', t.trap)
    for (const raw of t.acute.toLowerCase().match(/[а-яё\u0301-]+/g) ?? []) {
      if (raw === t.trap.toLowerCase() || [...stripStress(raw)].filter((c) => 'аеёиоуыэюя'.includes(c)).length < 2) continue
      const f = forms.get(stripStress(raw))
      if (f && f.size === 1 && !f.has(raw)) { mismatch++; console.log(t.n, 'MISMATCH', raw, 'map has', [...f][0]) }
    }
  }
  console.log(`${traps.length} rows, ${found} FOUND, ${mismatch} MISMATCH`)
  if (found < 24) console.log(`only ${found} FOUND, need at least 24`)
  process.exit(mismatch || found < 24 ? 1 : 0)
}

async function render() {
  const db = openDb('data/hub.db')
  const settingVoice = (db.prepare("SELECT value FROM settings WHERE key = 'voice_id'").get() as { value: string } | undefined)?.value
  const voice = arg('--voice') ?? settingVoice ?? process.env.ELEVENLABS_VOICE_ID
  const key = process.env.ELEVENLABS_API_KEY
  if (!voice || !key) { console.error('need a voice id and ELEVENLABS_API_KEY'); process.exit(1) }
  const model = process.env.ELEVENLABS_MODEL ?? 'eleven_v4_turbo'
  const tts = createTts({ key, voiceId: () => voice, model, dailyChars: Number(process.env.VOICE_DAILY_CHARS ?? DEFAULT_DAILY_CHARS), db })
  const dir = join('data/russian/gate', voice)
  mkdirSync(dir, { recursive: true })
  const traps = loadTraps()
  const clips = new Map<string, Buffer>()
  const one = async (t: Trap, v: V): Promise<boolean> => {
    const p = join(dir, `${String(t.n).padStart(2, '0')}-${v}.mp3`)
    if (!existsSync(p)) {
      const text = variantText(t, v)
      if (!tts.reserve(text, NOW())) { console.error('daily voice cap'); process.exit(1) }
      const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voice}?output_format=mp3_44100_128`, {
        method: 'POST', headers: { 'xi-api-key': key, 'content-type': 'application/json' }, body: JSON.stringify({ text, model_id: model }), signal: AbortSignal.timeout(30_000),
      })
      if (res.status !== 200) {
        tts.release(text, NOW())
        if (v === 'C') { writeFileSync(join(dir, 'C-unsupported.txt'), `C: not supported (status ${res.status})\n`); console.log(`C: not supported (status ${res.status})`); return false }
        throw new Error(`tts ${res.status}`)
      }
      writeFileSync(p, Buffer.from(await res.arrayBuffer()))
    }
    clips.set(`${t.n}-${v}`, readFileSync(p))
    return true
  }
  const haveC = existsSync(join(dir, 'C-unsupported.txt')) ? false : await one(traps[0], 'C')
  for (const t of traps) for (const v of VARIANTS) { if (v === 'C' && (!haveC || t.n === 1)) continue; await one(t, v) }
  const have: V[] = haveC ? ['A', 'B', 'C'] : ['A', 'B']
  writeFileSync(join(dir, 'rate.html'), rateHtml(traps, clips, have))
  console.log('wrote', join(dir, 'rate.html'))
}

function result() {
  const traps = loadTraps()
  const s = scoreCode(process.argv[3] ?? '', traps)
  console.log(`A ${s.A}/30  B ${s.B}/30  C ${s.C}/30`)
  const d = decide(s)
  if (!d.pass) { console.log('FAIL'); if (d.onlyC) console.log('only IPA passed: stop and tell the brain'); process.exit(1) }
  const db = openDb('data/hub.db')
  const set = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
  const settingVoice = (db.prepare("SELECT value FROM settings WHERE key = 'voice_id'").get() as { value: string } | undefined)?.value
  set.run('ru_voice_gate', 'pass'); set.run('ru_say_form', d.form!); set.run('ru_voice_id', arg('--voice') ?? settingVoice ?? process.env.ELEVENLABS_VOICE_ID ?? '')
  console.log(`PASS form=${d.form}`)
  try { execFileSync('hub', ['say', 'Russian voice check passed. Your cards are being set up.', '--app-only'], { stdio: 'inherit' }) } catch (e) { console.log('hub say failed:', (e as Error).message) }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2]
  if (cmd === 'check') await check()
  else if (cmd === 'render') await render()
  else if (cmd === 'result') result()
  else { console.error('usage: russian-voice-gate.ts check|render|result <code>'); process.exit(2) }
}
