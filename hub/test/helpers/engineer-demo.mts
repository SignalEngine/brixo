// A throwaway Hub to walk the Engineer tile by hand: temp data, a free port, a fake AI, picture draw, slicer and laptop. Nothing real runs.
// From hub/: npx vite build (in web/), then npx tsx test/helpers/engineer-demo.mts. Ctrl-C stops it and removes the temp folder.
import { serve } from '@hono/node-server'
import { serveStatic } from '@hono/node-server/serve-static'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Hono } from 'hono'

const HUB = fileURLToPath(new URL('../..', import.meta.url))
const fixtures = join(HUB, 'test/fixtures/engineer')
const tmp = mkdtempSync(join(tmpdir(), 'brixo-engineer-demo-'))
const bin = join(tmp, 'bin')
mkdirSync(bin)
mkdirSync(join(tmp, '3d-printing')) // the laptop choice shows only when this project folder exists
const script = (name: string, body: string) => { writeFileSync(join(bin, name), `#!/bin/bash\n${body}\n`); chmodSync(join(bin, name), 0o755) }
const answer = (o: unknown) => `echo '${JSON.stringify({ type: 'result', is_error: false, structured_output: o })}'`
// $2 is the prompt (it names the step); the job folder is the working folder. The sleep lets the wait screens show.
script('claude', `sleep 3
case "$2" in
*'"ask"'*) ${answer({ status: 'question', say: '', title: 'Christmas ornament', questions: [{ ask: 'What shape?', options: ['Star', 'Ball', 'Snowflake'] }, { ask: 'How big?', options: ['Small', 'Big'] }] })} ;;
*'"talk"'*) if grep '^- Him:' brief.md | tail -1 | grep -qi settle; then ${answer({ say: 'Agreed: a flatter star.', agreed: 'Make it a flatter star.' })}; else ${answer({ say: 'A flat star prints best. Flat or round?' })}; fi ;;
*) cp '${fixtures}/view.glb' '${fixtures}/look.png' . ; ${answer({ status: 'design', say: 'Here it is.' })} ;;
esac`)
script('print-engineer', `if [ "$1" = doctor ]; then echo 'ok everything'; exit 0; fi
sleep 3; mkdir -p "$2/print-projects"; printf 'PK demo' > "$2/print-projects/ornament.3mf"`)
// Set before the Hub modules load. Only the engineer and work extras are on, so no other route can reach a real device.
process.env.PATH = `${bin}:${process.env.PATH}`
process.env.HOME = tmp
process.env.HUB_FEATURES = 'engineer,work'

const { createApi } = await import('../../src/api.js')
const { openDb } = await import('../../src/db.js')
const { createPartJobs } = await import('../../src/partJobs.js')
const { runTurn } = await import('../../src/partRunner.js')
const { createAccess, createPairing } = await import('../../src/pairing.js')
const { loadToken } = await import('../../src/auth.js')
const { createStore } = await import('../../src/store.js')

const db = openDb(join(tmp, 'hub.db'))
const token = loadToken(tmp)
const access = createAccess(token, () => false) // the pairing code is the only way in
const partJobs = createPartJobs({
  store: createStore(db), run: runTurn, root: join(tmp, 'part-jobs'), designsDir: join(tmp, 'Brixo designs'), now: () => new Date().toISOString(), canDraw: () => true,
  draw: async (_prompt, _refs, out) => { await new Promise((r) => setTimeout(r, 3000)); copyFileSync(join(fixtures, 'idea.png'), out); return 'ok' },
  notify: async (text) => { console.log('notice:', text) },
  startSession: () => ({ reply: 'Started brixo-1 (demo: no real session).' }),
})
const app = createApi(db, { partJobs, rootPeer: () => false, paired: (c: any) => access.paired((n) => c.req.header(n)), photosDir: join(tmp, 'photos'), progressDir: join(tmp, 'progress'), voicesDir: join(tmp, 'voices'), docsRoot: tmp })
process.chdir(HUB)
app.use('/*', serveStatic({ root: 'web/dist' }))
const root = new Hono()
root.route('/', createPairing({ db, token }))
root.route('/', app)

const server = serve({ fetch: root.fetch, port: 0, hostname: '127.0.0.1' }, ({ port }) => {
  console.log(`port ${port}\ndata ${tmp}\npair: open http://127.0.0.1:${port}/?token=${token}&hand=1 once, then use the Life screen`)
})
const stop = () => { server.close(); rmSync(tmp, { recursive: true, force: true }); process.exit(0) }
process.on('SIGINT', stop)
process.on('SIGTERM', stop)
