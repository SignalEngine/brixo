import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, symlinkSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const MAX_OUTPUT = 1 << 20

// A Codex home that holds only the login: the owner's global AGENTS.md (coding rules, status lines) must never reach Brixo's laptop prompt.
function bareHome(): string {
  const real = process.env.CODEX_HOME || join(homedir(), '.codex')
  const dir = join(homedir(), '.local', 'state', 'brixo-codex-home')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const auth = join(dir, 'auth.json')
  if (!existsSync(auth)) symlinkSync(join(real, 'auth.json'), auth) // a link, so a token refresh lands in the real login
  return dir
}

export function runLaptopCodex(prompt: string, port: number, token: string, timeoutMs: number): Promise<string> {
  const args = [
    'exec', '--ephemeral', '--ignore-user-config', '--skip-git-repo-check',
    '-s', 'read-only', '-C', '/tmp',
    '--disable', 'shell_tool', '--disable', 'unified_exec', '--disable', 'apps', '--disable', 'plugins', '--disable', 'hooks',
    '--disable', 'view_image', '--disable', 'goals', '--disable', 'multi_agent', '--disable', 'image_generation', '--disable', 'browser_use', '--disable', 'in_app_browser', // only the laptop tools, like the Claude path's --tools ''
    '-c', 'web_search="disabled"',
    '-c', 'approval_policy="never"',
    '-c', `mcp_servers.laptop.url="http://127.0.0.1:${port}/mcp/laptop"`,
    '-c', 'mcp_servers.laptop.bearer_token_env_var="BRIXO_MCP_TOKEN"',
    '-c', 'mcp_servers.laptop.default_tools_approval_mode="approve"',
    '-c', 'mcp_servers.laptop.required=true',
    '-c', 'mcp_servers.laptop.tool_timeout_sec=180',
    '-',
  ]
  const env = {
    PATH: process.env.PATH ?? '',
    HOME: process.env.HOME ?? '',
    CODEX_HOME: bareHome(),
    LANG: process.env.LANG ?? 'C.UTF-8',
    BRIXO_MCP_TOKEN: token,
  }
  return new Promise((resolve, reject) => {
    const child = execFile('codex', args, {
      cwd: '/tmp', env, timeout: timeoutMs, killSignal: 'SIGKILL', maxBuffer: MAX_OUTPUT, windowsHide: true, shell: false,
    }, (err, stdout) => {
      if (err) {
        const code = (err as NodeJS.ErrnoException).code
        reject(new Error(err.killed ? 'Codex runner timed out' : code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'Codex runner output exceeded limit' : 'Codex runner failed'))
        return
      }
      const answer = stdout.trim()
      if (!answer) reject(new Error('Codex runner returned no answer'))
      else resolve(answer)
    })
    // A client can exit before consuming the prompt. EPIPE is expected; never expose child errors or stdio.
    child.stdin?.on('error', () => {})
    child.stdin?.end(prompt, 'utf8')
  })
}
