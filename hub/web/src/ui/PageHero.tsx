import { useEffect, useRef } from 'preact/hooks'
import type { Side } from '../types'
import { Art, type ArtKind } from './art'
import { sparkOpen } from './sparks'

// The page's art and title. Mounted once per page open (the caller keys it on the tile), so a data reload never replays the entrance.
export function PageHero(p: { title: string; arts: ArtKind[]; side: Side }) {
  const h1 = useRef<HTMLHeadingElement>(null)
  const art = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (document.querySelector('.chat, .talk')) return // a page changing behind Chat or Talk must not take his keyboard or throw sparks over them
    h1.current?.focus({ preventScroll: true })
    const t = setTimeout(() => { if (art.current) sparkOpen(art.current) }, 350)
    return () => clearTimeout(t)
  }, [])
  return (
    <header class="page-hero" data-side={p.side}>
      <span class="page-arts" ref={art}>{p.arts.map((k) => <Art key={k} kind={k} />)}</span>
      <h1 class="page-title" tabIndex={-1} ref={h1}>{p.title}</h1>
    </header>
  )
}
