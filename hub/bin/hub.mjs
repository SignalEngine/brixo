#!/usr/bin/env node
// The CLI is TypeScript run by tsx; this registers it, then runs the command.
import { register } from 'tsx/esm/api'

register()
const { run, hubBase } = await import('../src/cli.ts')
const code = await run(process.argv.slice(2), hubBase(), console.log, console.error)
if (code) process.exitCode = code
