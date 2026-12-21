import type { ComponentChildren } from 'preact'

// Stroke icons for the book Read sheet, drawn on a 24 grid. Decorative: the label next to each one names it.
const svg = (size: number, sw: number, d: ComponentChildren) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width={sw} stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{d}</svg>
)
type P = { size?: number }
export const ListIcon = ({ size = 22 }: P) => svg(size, 2, <path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01" />)
export const PeopleIcon = ({ size = 22 }: P) => svg(size, 2, <><circle cx="9" cy="8" r="4" /><path d="M2 21a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 8M22 21a7 7 0 0 0-4-6.3" /></>)
export const ImageIcon = ({ size = 22 }: P) => svg(size, 2, <><rect x="3" y="3" width="18" height="18" rx="3" /><circle cx="9" cy="9" r="2" /><path d="M21 15l-5-5L5 21" /></>)
export const BookIcon = ({ size = 22 }: P) => svg(size, 2, <><path d="M2 4h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2z" /><path d="M22 4h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z" /></>)
export const CameraIcon = ({ size = 24 }: P) => svg(size, 2.4, <><path d="M3 8a2 2 0 0 1 2-2h2l2-3h6l2 3h2a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><circle cx="12" cy="13" r="4" /></>)
