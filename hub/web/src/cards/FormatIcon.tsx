import { FORMAT_PATHS } from '../booksView'
import type { BookFormat } from '../types'

// The type glyph (stroke 2, 24 viewBox). null = unknown type: the open book in a muted ink.
export function FormatIcon(p: { format: BookFormat | null; size?: number }) {
  const f = p.format ?? 'paper'
  return (
    <svg viewBox="0 0 24 24" width={p.size ?? 24} height={p.size ?? 24} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
      {f === 'kindle' && <rect x="5" y="2" width="14" height="20" rx="2.5" />}
      {FORMAT_PATHS[f].map((d) => <path key={d} d={d} />)}
    </svg>
  )
}
