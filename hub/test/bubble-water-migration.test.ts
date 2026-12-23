import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { openDb } from '../src/db.js'
import { createStore } from '../src/store.js'

it('an old "water nudges off" covers the water pop-up once; later choices stay his', () => {
  const dir = mkdtempSync(join(tmpdir(), 'hub-water-')), file = join(dir, 'hub.db')
  try {
    const old = openDb(file)
    old.exec("ALTER TABLE bubbles DROP COLUMN push; INSERT INTO settings (key, value) VALUES ('water_nudge', 'off')")
    old.close()
    const up = openDb(file), s = createStore(up)
    expect(s.getSetting('bubble_water', 'unset')).toBe('off')
    s.setSetting('bubble_water', 'on'); up.close()
    const again = openDb(file)
    expect(createStore(again).getSetting('bubble_water', 'unset')).toBe('on')
    again.close()
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
