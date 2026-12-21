import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeEach } from 'vitest'
import { setAchievementsLive } from '../src/game/achievements.js'

// Every test file gets its own temp root (os.tmpdir() reads TMPDIR on each call), removed when the file ends.
// Tests mkdtemp freely and never clean up; without this /tmp/say-kept-* alone reached ~30 GB.
const realTmp = tmpdir()
const root = mkdtempSync(join(realTmp, 'hub-test-'))
process.env.TMPDIR = root
afterAll(() => { process.env.TMPDIR = realTmp; rmSync(root, { recursive: true, force: true }) })

// Achievements pay 25 xp + 15 gold (First Blood fires on any new database's first award). Off by default in tests; achievement tests opt in.
beforeEach(() => setAchievementsLive(false))

// A made-up home, so a test never depends on the default place of whoever runs it. A test of the place itself passes its own env.
process.env.HOME_NAME = 'Testville'
process.env.HOME_LAT = '51.5'
process.env.HOME_LON = '-0.12'
// Copy: DEFAULT_SEX is null here, so calorie-target tests name the sex. body-sex.test.ts passes its own env.
process.env.BODY_SEX = 'male'
delete process.env.UBER_LAT
delete process.env.UBER_LNG
