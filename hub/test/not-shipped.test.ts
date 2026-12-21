// Brixo 2b A9: an extra left out of a copy is never on, is unknown to `hub features` and the start-up check, and says so.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { featuresCommand } from '../src/cli.js'
import { FEATURES, NOT_SHIPPED, checkFeatures, featureOn, featuresOn, offNotice, offReply } from '../src/features.js'

const OUT: ('spa' | 'cinema')[] = ['spa', 'cinema']

describe('NOT_SHIPPED', () => {
  it('featureOn is false for a left-out extra, also when HUB_FEATURES is unset or lists it', () => {
    expect(featureOn('spa', {}, OUT)).toBe(false)
    expect(featureOn('spa', { HUB_FEATURES: 'spa,work' }, OUT)).toBe(false)
    expect(featureOn('work', {}, OUT)).toBe(true)
    expect(featuresOn({}, OUT)).toEqual(FEATURES.filter((f) => f !== 'spa' && f !== 'cinema'))
  })
  it('hub features does not list it, refuses to switch it on, and never writes it', () => {
    const f = join(mkdtempSync(join(tmpdir(), 'ft-')), '.env'); writeFileSync(f, 'HUB_FEATURES=work\n')
    const o: string[] = [], e: string[] = []
    expect(featuresCommand((s) => o.push(s), (s) => e.push(s), undefined, undefined, f, () => 'R', OUT)).toBe(0)
    expect(o.some((l) => l.startsWith('spa ') || l.startsWith('cinema '))).toBe(false)
    expect(o).toHaveLength(FEATURES.length - 2)
    expect(featuresCommand((s) => o.push(s), (s) => e.push(s), 'on', 'spa', f, () => 'R', OUT)).toBe(1)
    expect(e.join()).toContain('unknown feature "spa"')
    expect(e.join()).not.toMatch(/Valid ids:.*\bspa\b/)
  })
})
