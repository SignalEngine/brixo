import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { codexEngine, draw, openaiEngine, picturesLeft } from '../src/artDraw.js'
import { createStoryWriter, letterCard, ruPicPrompt, storyInput, type StoryWriter } from '../src/russianStories.js'
import { openDb } from '../src/db.js'
import { ruImport, type StoryTarget } from '../src/russian.js'

// Six meaning pictures for Robin to rate before any card is redrawn (plan ru-meaning-pics-2026-11-29).
// Cards come from this checkout's russian/deck.tsv (in memory), so the new letter notes are used before any import. The live DB is never read for cards or migrated. Pictures count against the shared daily cap (art_images in the same DB).
// Run in the live hub folder: npx tsx --env-file=.env <path to>/scripts/ru-pic-samples.ts
export const SAMPLE_KEYS = ['p:0009', 'p:0006', 'letter:в', 'letter:д', 'letter:н', 'letter:р'] // round 2: Not bad. / How are you? / В / Д / Н / Р
const DIR = 'data/russian/pic-samples'
const DECK = fileURLToPath(new URL('../russian/deck.tsv', import.meta.url))

export type PicSample = { key: string; en: string; ru: string; kind: string; meaning: string | null; keyword: string | null; path: string; result: 'ok' | 'failed' | 'cap' | 'no prompt' }

export async function picSamples(o: { db: DatabaseSync; write: StoryWriter; draw: (prompt: string, outPath: string) => Promise<'ok' | 'failed' | 'cap'>; dir: string }): Promise<PicSample[]> {
  const cards = SAMPLE_KEYS.map((key) => {
    const c = o.db.prepare('SELECT id, key, kind, en, ru, note FROM ru_cards WHERE key = ?').get(key) as Pick<StoryTarget, 'id' | 'key' | 'kind' | 'en' | 'ru' | 'note'> | undefined
    if (!c) throw new Error(`no card ${key}`)
    return c
  })
  mkdirSync(o.dir, { recursive: true })
  const rows: PicSample[] = []
  let capped = false
  for (const [i, c] of cards.entries()) {
    const path = resolve(join(o.dir, `${i + 1}-${c.key.replace(':', '-')}.jpg`))
    const row: PicSample = { key: c.key, en: c.en, ru: c.ru, kind: c.kind, meaning: null, keyword: null, path, result: 'cap' }
    rows.push(row)
    if (capped) continue
    if (c.kind === 'letter') { const l = letterCard(c.en, c.note); row.meaning = l?.meaning ?? null; row.keyword = l?.keyword ?? null }
    else {
      let s = null
      for (let n = 0; n < 2 && !s?.meaning; n++) s = await o.write(storyInput(c, [])).catch(() => null)
      row.meaning = s?.meaning ?? null
      row.keyword = s?.keyword ?? null
    }
    if (!row.meaning) { row.result = 'no prompt'; continue }
    row.result = await o.draw(ruPicPrompt(c.kind, row.meaning), path)
    capped = row.result === 'cap'
  }
  writeFileSync(join(o.dir, 'samples.json'), JSON.stringify(rows, null, 1))
  return rows
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (!existsSync('data/hub.db')) { console.error('run this in the hub folder that has data/hub.db'); process.exit(2) }
  const db = new DatabaseSync('data/hub.db') // not openDb: this script must not migrate the live DB
  db.exec('PRAGMA busy_timeout = 5000')
  const engines = { codex: codexEngine(), api: openaiEngine(process.env.OPENAI_API_KEY) }
  const now = () => new Date().toISOString()
  console.log(`pictures left today: ${picturesLeft(db, now())}`)
  const cards = openDb(':memory:')
  ruImport(cards, readFileSync(DECK, 'utf8').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')).map(([key, kind, pos, en, ru, note, source]) => ({ key, kind, pos: Number(pos), en, ru, note: note || null, source })), 'plain', now())
  const rows = await picSamples({ db: cards, write: createStoryWriter(), draw: (p, out) => draw(db, engines, p, [], out, now()), dir: DIR })
  for (const r of rows) console.log(`${r.result}\t${r.key}\t${r.en}\t${r.path}\n\t${r.meaning ?? ''}`)
  console.log(`pictures left today: ${picturesLeft(db, now())}`)
  if (rows.some((r) => r.result !== 'ok')) process.exit(1)
}
