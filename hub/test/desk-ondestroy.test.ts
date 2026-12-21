// Brixo 2b A8 (Android half): MainActivity.onDestroy clears Features.onMenuOpen. The app is not built here, so this reads the source.
import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'

it('onDestroy clears the menu-open hook that holds the activity', () => {
  const src = readFileSync(new URL('../../desk-app/app/src/main/java/app/hub/desk/MainActivity.kt', import.meta.url), 'utf8')
  const body = src.slice(src.indexOf('override fun onDestroy()'))
  expect(body.slice(0, body.indexOf('super.onDestroy()'))).toContain('Features.onMenuOpen = null')
})
