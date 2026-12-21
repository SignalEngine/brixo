import { execFileSync } from 'node:child_process'
import { deepgramWords } from '../src/voice.js'
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { createApi } from '../src/api.js'
import { codexEngine, draw, openaiEngine, picturesLeft } from '../src/artDraw.js'
import { createClipStore } from '../src/clips.js'
import { localDay } from '../src/day.js'
import { openDb } from '../src/db.js'
import { ruStoryTargets, translit } from '../src/russian.js'
import { cardWav } from '../src/russianClips.js'
import { createPicChecker, createRuStories, createStoryWriter, RU_PIC_RESERVE, type RuStory, type StoryWriter } from '../src/russianStories.js'
import { createStore } from '../src/store.js'
import { peerUid } from '../src/stack.js'

// Russian memory stories: preview on a DB copy, 10 samples for Robin to rate, the 14-day report. Run: cd hub && npx tsx scripts/russian-stories.ts preview|samples|result|report
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined }
const NOW = () => new Date().toISOString()
const SAMPLES = 'data/russian/story-samples'

export type SampleRow = { key: string; kind: string; en: string; ru: string; keyword: string; story: string; img: string; wav: string | null; word?: string | null }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const kw = (s: string) => s.split(/(\b[A-Z][A-Z][A-Z'-]*(?: [A-Z][A-Z][A-Z'-]*)*)/).map((t, i) => (i % 2 ? `<b>${esc(t)}</b>` : esc(t))).join('')
const caps = (s: string) => s.split(/\[([^\]]+)\]/).map((t, j) => (j % 2 ? `<b class="mean">${esc(t.toUpperCase())}</b>` : kw(t))).join('') // [meaning] in CAPS, its own colour

/** One self-contained page: pictures and clips are data: URIs, no outside URL. */
export function samplesHtml(rows: SampleRow[]): string {
  const sections = rows.map((r, i) => `<section>
<img src="data:image/jpeg;base64,${r.img}" alt="">
<p class="ru">${esc(r.kind === 'letter' ? r.en : r.ru)}</p><p class="en">${esc(r.kind === 'letter' ? r.ru : r.en)}</p>
${r.wav ? `<button type="button" class="play" data-src="data:audio/wav;base64,${r.wav}">Play</button>` : ''}
<p class="snd">Sounds like: ${caps(translit(r.ru))}</p>
${r.word && r.kind !== 'word' && r.ru.trim().split(/\s+/).length > 1 ? `<p class="snd">${esc(r.word)} = ${caps(r.keyword)}</p>` : ''}
<p class="story">${caps(r.story)}</p>
<p class="q">Said in order, do the CAPS parts sound like that Russian word, and can you picture it?</p>
<div class="opts"><label><input type="radio" name="s${i}" value="1"> Yes</label><label><input type="radio" name="s${i}" value="0"> No</label></div>
</section>`).join('\n')
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Russian memory stories</title>
<style>body{background:#fbf3e4;color:#2a2118;font:18px/1.5 system-ui,sans-serif;max-width:34rem;margin:0 auto;padding:12px}b.mean{color:#1d6b66}section{border-top:2px solid #e3d6bd;padding:14px 0}img{width:100%;border-radius:16px;display:block}.ru{font-size:2rem;font-weight:700;margin:8px 0 0}.en,.snd{margin:0;color:#6b5d4d}.story{font-size:20px;line-height:1.6;margin:8px 0}.story b{color:#a9470f}.q{font-weight:600}.opts{display:flex;gap:12px}label{display:flex;align-items:center;gap:8px;min-height:44px;min-width:44px;padding:0 14px;border:2px solid #cbbd9f;border-radius:12px}button{min-height:44px;font-size:1rem;padding:0 16px}button:disabled{opacity:.5}textarea{flex:1;min-height:60px;font:14px monospace}.row{display:flex;gap:8px;align-items:center;margin:8px 0}</style>
<h1>Russian memory stories</h1>
<p>10 stories, about 3 minutes. For each card: play the clip, look at the picture and read the story. Then tap Yes or No.</p>
${sections}
<div class="row"><button id="go" type="button" disabled>Make result code</button><span id="left">10 left</span></div>
<div class="row"><textarea id="out" readonly></textarea><button id="copy" type="button">Copy</button></div>
<p>Paste it in the Telegram chat where this link came from.</p>
<script>
var N=${rows.length};
function marks(){var s='',n=0;for(var i=0;i<N;i++){var e=document.querySelector('input[name="s'+i+'"]:checked');if(e){s+=e.value;n++}else s+='x'}return {s:s,n:n}}
function upd(){var m=marks();document.getElementById('go').disabled=m.n<N;document.getElementById('left').textContent=(N-m.n)+' left'}
document.addEventListener('change',upd);
document.querySelectorAll('.play').forEach(function(b){b.onclick=function(){new Audio(b.getAttribute('data-src')).play()}});
document.getElementById('go').onclick=function(){document.getElementById('out').value='RS1-'+marks().s};
document.getElementById('copy').onclick=function(){var t=document.getElementById('out');t.select();if(navigator.clipboard)navigator.clipboard.writeText(t.value);else document.execCommand('copy')};
upd();
</script></html>`
}

export function scoreSamples(code: string): { good: number; marks: boolean[] } {
  const c = code.trim()
  if (!/^RS1-[01]{10}$/.test(c)) throw new Error('bad code')
  const marks = [...c.slice(4)].map((x) => x === '1')
  return { good: marks.filter(Boolean).length, marks }
}

type Group = { n: number; good: number }
export function storyReport(db: DatabaseSync, sinceDay: string): { story: Group; plain: Group; firstStory: Group; firstPlain: Group; rejects: number } {
  const rows = db.prepare(`SELECT r.first AS first, (c.mem_first_at IS NOT NULL AND r.at >= c.mem_first_at) AS story, COUNT(*) AS n, COALESCE(SUM(r.grade = 'good'), 0) AS good
    FROM ru_reviews r JOIN ru_cards c ON c.id = r.card_id WHERE r.retry = 0 AND r.surface = 'app' AND r.day >= ? GROUP BY 1, 2`).all(sinceDay) as { first: number; story: number; n: number; good: number }[]
  const g = (first: number, story: number): Group => { const r = rows.find((x) => x.first === first && x.story === story); return { n: Number(r?.n ?? 0), good: Number(r?.good ?? 0) } }
  const rejects = Number((db.prepare('SELECT COUNT(*) AS n FROM ru_story_rejects WHERE at >= ?').get(sinceDay) as { n: number }).n)
  return { story: g(0, 1), plain: g(0, 0), firstStory: g(1, 1), firstPlain: g(1, 0), rejects }
}

// A copy of the live DB (and its pictures) in a temp folder. `live` is used only to count and draw real pictures against the real daily cap.
function sandbox() {
  const box = mkdtempSync(join(tmpdir(), 'ru-preview-'))
  execFileSync('sqlite3', ['data/hub.db', `.backup '${join(box, 'hub.db')}'`])
  if (existsSync('data/russian/pics')) cpSync('data/russian/pics', join(box, 'pics'), { recursive: true })
  return { box, db: openDb(join(box, 'hub.db')), live: new DatabaseSync('data/hub.db') }
}

function realParts(live: DatabaseSync, cap: () => number, counter: { drawn: number }) {
  const engines = { codex: codexEngine(), api: openaiEngine(process.env.OPENAI_API_KEY) }
  return {
    write: createStoryWriter() as StoryWriter,
    draw: (p: string, out: string) => { counter.drawn++; return draw(live, engines, p, [], out, NOW()) },
    left: cap,
  }
}

async function preview() {
  const real = process.argv.includes('--real')
  const port = Number(arg('--port') ?? 8799)
  const { box, db, live } = sandbox()
  const counter = { drawn: 0 }
  let n = 0
  const parts = real
    ? realParts(live, () => Math.min(picturesLeft(live, NOW()), RU_PIC_RESERVE + 4 - counter.drawn), counter)
    : {
      write: async (): Promise<RuStory | null> => ({ keyword: 'cactus', word: '', story: `A CACTUS in hat number ${++n} waves at a sleepy cat and says hello.`, prompt: 'A green cactus in a small red hat waving at a sleepy grey cat on a sofa.', meaning: 'A green cactus in a small red hat nods at a sleepy grey cat.' }),
      draw: async (_p: string, out: string): Promise<'ok' | 'failed' | 'cap'> => { execFileSync('ffmpeg', ['-y', '-f', 'lavfi', '-i', 'color=c=0xf2b279:s=1024x1024', '-frames:v', '1', out], { stdio: 'ignore' }); return 'ok' },
      left: () => 40,
    }
  // Without a check no picture is ever shown. Fake pictures pass; real ones get the real check.
  const check = real ? createPicChecker() : async () => ({ pass: true, reason: 'preview stub' })
  const stories = createRuStories({ db, ...parts, check, dir: join(box, 'pics') })
  const store = createStore(db)
  const voiceId = () => store.getSetting('ru_voice_id', '') || store.getSetting('voice_id', process.env.ELEVENLABS_VOICE_ID ?? 'pFZP5JQG7iQjIQuC4Bku')
  const clips = createClipStore('data/clips-ru', voiceId)
  // The owner gate stays on: only a root process on this box (the brain, design-gate) can read the copied data.
  const app = createApi(db, { russian: { has: (s) => clips.has(s), wav: (s) => { const pcm = clips.pcm(s); return pcm ? cardWav(pcm) : null }, topUp: () => void stories.topUp(), listen: process.env.DEEPGRAM_API_KEY ? (audio, mime) => deepgramWords(audio, mime, process.env.DEEPGRAM_API_KEY!, fetch) : undefined, stories: { picFile: (f) => stories.picFile(f), busy: (id) => stories.busy(id), renew: (id) => stories.renew(id), repicture: (id) => stories.repicture(id), capped: () => parts.left() <= 0 } }, rootPeer: (c: any) => peerUid(c.env?.incoming?.socket?.remotePort, port) === 0 })
  app.use('/*', serveStatic({ root: 'web/dist' }))
  serve({ fetch: app.fetch, port, hostname: '127.0.0.1' })
  void stories.topUp()
  console.log(`preview http://127.0.0.1:${port}/?tile=russian`)
  console.log(`db copy ${box}`)
}

async function samples(reuse?: string) {
  // reuse = an earlier samples copy: keeps its pictures (some are paid) and its 10 chosen cards.
  const { box, db, live } = reuse ? { box: reuse, db: openDb(join(reuse, 'hub.db')), live: new DatabaseSync('data/hub.db') } : sandbox()
  const counter = { drawn: 0 }
  const parts = realParts(live, () => picturesLeft(live, NOW()), counter)
  const stories = createRuStories({ db, ...parts, dir: join(box, 'pics') })
  // Only cards with no picture yet; their unrated stories are rewritten in this COPY, so the round rates new stories only.
  const idsFile = join(box, 'ids.json')
  let ids: number[]
  if (reuse) ids = JSON.parse(readFileSync(idsFile, 'utf8')) as number[]
  else {
    ids = ruStoryTargets(db).filter((t) => !t.pic).slice(0, 10).map((t) => t.id)
    for (const id of ids) db.prepare('UPDATE ru_cards SET mem_keyword = NULL, mem_story = NULL, mem_prompt = NULL, mem_word = NULL WHERE id = ?').run(id)
    writeFileSync(idsFile, JSON.stringify(ids))
    console.log(`samples copy: ${box}`)
  }
  // topUp walks the queue from the top, and cards with a picture sit above the chosen ones: go down to the last chosen card.
  const order = ruStoryTargets(db).map((t) => t.id)
  await stories.topUp(Math.max(0, ...ids.map((id) => order.indexOf(id))) + 1, 0) // foreground: all 10 need a picture, so no background reserve
  const rows = ids.map((id) => db.prepare('SELECT id, key, kind, en, ru, say, mem_keyword AS keyword, mem_story AS story, mem_prompt AS prompt, mem_pic AS pic, mem_word AS word FROM ru_cards WHERE id = ?').get(id) as { id: number; key: string; kind: string; en: string; ru: string; say: string; keyword: string | null; story: string | null; prompt: string | null; pic: string | null; word: string | null })
  const ready = rows.filter((r) => r.story && r.pic)
  if (ready.length < 10) { console.log(`only ${ready.length} of 10 ready (picture cap or writer limit). Run again later.`); process.exit(1) }
  const store = createStore(db)
  const voiceId = () => store.getSetting('ru_voice_id', '') || store.getSetting('voice_id', process.env.ELEVENLABS_VOICE_ID ?? 'pFZP5JQG7iQjIQuC4Bku')
  const clips = createClipStore('data/clips-ru', voiceId)
  mkdirSync(SAMPLES, { recursive: true })
  for (const r of ready) copyFileSync(join(box, 'pics', r.pic!), join(SAMPLES, r.pic!))
  writeFileSync(join(SAMPLES, 'samples.json'), JSON.stringify(ready.map((r) => ({ key: r.key, keyword: r.keyword, story: r.story, prompt: r.prompt, pic: r.pic, word: r.word })), null, 1))
  const html = samplesHtml(ready.map((r) => { const pcm = clips.pcm(r.say); return { key: r.key, kind: r.kind, en: r.en, ru: r.ru, keyword: r.keyword!, story: r.story!, word: r.word, img: readFileSync(join(box, 'pics', r.pic!)).toString('base64'), wav: pcm ? cardWav(pcm).toString('base64') : null } }))
  writeFileSync(join(SAMPLES, 'rate.html'), html)
  console.log(`samples ready: ${join(SAMPLES, 'rate.html')} (${(html.length / 1e6).toFixed(1)} MB)`)
}

function result(code: string) {
  const { good, marks } = scoreSamples(code)
  const rows = JSON.parse(readFileSync(join(SAMPLES, 'samples.json'), 'utf8')) as { key: string; keyword: string; story: string; prompt: string; pic: string; word?: string | null }[]
  console.log(`${good} of 10 good`)
  if (good < 7 && !process.argv.includes('--keep')) { // --keep: Robin asked to save the Yes ones from a failed round
    console.log('FAIL')
    rows.forEach((r, i) => { if (!marks[i]) console.log(`${r.key} · ${r.keyword} · ${r.story}`) })
    process.exit(1)
  }
  const db = openDb('data/hub.db')
  mkdirSync('data/russian/pics', { recursive: true })
  let kept = 0, rejected = 0
  rows.forEach((r, i) => {
    const card = db.prepare('SELECT id, mem_pic AS pic FROM ru_cards WHERE key = ?').get(r.key) as { id: number; pic: string | null } | undefined
    if (!card || card.pic) return // a card with a picture was rated or drawn live: never overwrite it
    if (marks[i]) {
      // This word already has a story and picture on a live card: reuse that one, never a second picture for the word.
      const live = r.word ? db.prepare("SELECT mem_keyword AS keyword, mem_story AS story, mem_prompt AS prompt, mem_pic AS pic FROM ru_cards WHERE mem_word = ? AND id != ? AND kind != 'letter' AND mem_story IS NOT NULL ORDER BY mem_pic IS NULL, id LIMIT 1").get(r.word, card.id) as { keyword: string; story: string; prompt: string; pic: string | null } | undefined : undefined
      if (live) db.prepare('UPDATE ru_cards SET mem_keyword = ?, mem_story = ?, mem_prompt = ?, mem_pic = ?, mem_word = ?, mem_ver = 1, mem_first_at = ? WHERE id = ?').run(live.keyword, live.story, live.prompt, live.pic, r.word ?? null, NOW(), card.id)
      else {
        const name = `${card.id}-1.jpg`
        copyFileSync(join(SAMPLES, r.pic), join('data/russian/pics', name))
        db.prepare('UPDATE ru_cards SET mem_keyword = ?, mem_story = ?, mem_prompt = ?, mem_pic = ?, mem_word = ?, mem_ver = 1, mem_first_at = ? WHERE id = ?').run(r.keyword, r.story, r.prompt, name, r.word ?? null, NOW(), card.id)
      }
      kept++
    } else {
      db.prepare('INSERT INTO ru_story_rejects (card_id, at, keyword, story, prompt, pic) VALUES (?, ?, ?, ?, ?, NULL)').run(card.id, NOW(), r.keyword, r.story, r.prompt)
      rejected++
    }
  })
  console.log(`PASS: kept ${kept} stories, logged ${rejected} rejected`)
}

/** Old-style stories (no mem_word): clear them so the new writer redoes them. Pictures stay on disk; the schedule is never touched. */
export function redoStories(db: DatabaseSync): number {
  // Not logged to ru_story_rejects: the report reads that table as Robin's own rejections. ver bump: a running hub's in-flight write misses its guard.
  return Number(db.prepare("UPDATE ru_cards SET mem_keyword = NULL, mem_story = NULL, mem_prompt = NULL, mem_meaning = NULL, mem_pic = NULL, mem_pic_kind = NULL, mem_pic_ok = NULL, mem_ver = mem_ver + 1 WHERE kind != 'letter' AND mem_story IS NOT NULL AND mem_word IS NULL").run().changes)
}

function report() {
  const days = Number(arg('--days') ?? 14)
  const db = new DatabaseSync(arg('--db') ?? 'data/hub.db', { readOnly: true })
  const r = storyReport(db, localDay(new Date(Date.now() - days * 864e5).toISOString()))
  const line = (label: string, g: Group) => `${label}: ${g.n}${g.n ? `, got it ${g.good} (${Math.round((100 * g.good) / g.n)}%)` : ''}`
  console.log(`Russian stories, last ${days} days`)
  console.log(line('Reviews with a story', r.story)); console.log(line('Reviews without a story', r.plain))
  console.log(line('First tests with a story', r.firstStory)); console.log(line('First tests without a story', r.firstPlain))
  console.log(`Stories rejected: ${r.rejects}`)
  console.log(r.story.n < 20 || r.plain.n < 20 ? 'VERDICT: not enough data (a group has under 20 reviews)' : r.story.good / r.story.n >= r.plain.good / r.plain.n ? 'VERDICT: story >= no-story' : 'VERDICT: story < no-story')
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const cmd = process.argv[2]
  if (cmd === 'preview') await preview()
  else if (cmd === 'samples') await samples(process.argv[3])
  else if (cmd === 'result') result(process.argv[3] ?? '')
  else if (cmd === 'report') report()
  else if (cmd === 'redo') console.log(`cleared ${redoStories(openDb('data/hub.db'))} old stories`)
  else { console.error('usage: russian-stories.ts preview [--real] [--port N] | samples | result <code> | redo | report [--days 14] [--db path]'); process.exit(2) }
}
