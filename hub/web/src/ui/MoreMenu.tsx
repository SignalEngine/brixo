import { useEffect, useRef, useState } from 'preact/hooks'

export interface MenuAction { label: string; run: () => void }

// The quiet "⋯" menu. Takes a list so new features can add their own actions.
export function MoreMenu(p: { name: string; actions: MenuAction[] }) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const opener = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    if (!open) return
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    document.addEventListener('pointerdown', away)
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc) }
  }, [open])
  if (!p.actions.length) return null
  return (
    <div class="more" ref={box}>
      <button type="button" ref={opener} aria-label={`More actions for ${p.name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>⋯</button>
      {open && (
        <div class="menu" role="menu">
          {p.actions.map((a) => (
            <button key={a.label} type="button" role="menuitem" onClick={() => { setOpen(false); opener.current?.focus(); a.run() }}>{a.label}</button>
          ))}
        </div>
      )}
    </div>
  )
}
