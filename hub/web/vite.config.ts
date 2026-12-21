import { defineConfig } from 'vitest/config'
import preact from '@preact/preset-vite'
import { execSync } from 'node:child_process'

// "a1b2c3d 21:40": short sha + London build time, shown at the bottom of the Character sheet.
const sha = (() => { try { return execSync('git rev-parse --short HEAD', { encoding: 'utf8' }).trim() } catch { return 'dev' } })()
const time = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date())

export default defineConfig({
  plugins: [preact()],
  define: { __BUILD__: JSON.stringify(`${sha} ${time}`) },
  server: { proxy: { '/api': 'http://127.0.0.1:8790' } },
  test: { include: ['test/**/*.test.ts'] },
})
