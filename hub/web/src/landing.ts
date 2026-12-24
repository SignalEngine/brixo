import { TILE_IDS, tileShown, type LifeTile } from './homeView'

const SPOTIFY: Record<string, string> = { ok: 'Spotify connected.', denied: 'Spotify connect was cancelled.', expired: 'That link expired — tap Connect again.' }

// ?tile=<id> opens that Life page on load (lights is a card on the music page); ?spotify=ok|denied|expired adds the line the Music page shows. null = nothing to open.
// ?tile=engineer&job=<n> (a notice's link) opens that design.
// round=1 (the Russian practice reminder's link) asks for a short round.
export function landing(search: string, features?: string[]): { tile: LifeTile; text: string | null; round?: true; job?: number } | null {
  const q = new URLSearchParams(search)
  const asked = q.get('tile'), tile = asked === 'lights' ? 'music' : asked
  if (!tile || !(TILE_IDS.life as string[]).includes(tile) || !tileShown(tile as LifeTile, features)) return null
  if (asked === 'lights' && !features?.includes('lights') && features) return null // lights is a card on the music page; its link needs the lights feature
  const text = asked === 'music' ? SPOTIFY[q.get('spotify') ?? ''] ?? null : null
  const job = asked === 'engineer' ? Number(q.get('job')) : 0
  return { tile: tile as LifeTile, text, ...(Number.isInteger(job) && job > 0 ? { job } : {}), ...(asked === 'russian' && q.get('round') === '1' ? { round: true as const } : {}) }
}
