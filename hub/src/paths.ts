import { fileURLToPath } from 'node:url'

export const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
/** The Hub folder: where .env lives and where the runners start (cwd). */
export const HUB_DIR = fileURLToPath(new URL('..', import.meta.url))
