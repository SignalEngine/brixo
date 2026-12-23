import { render, type ComponentChildren } from 'preact'
import { useEffect, useRef } from 'preact/hooks'


// portal: a desk card's zoomed, scrolling frame would cut off a fixed scrim, so the desk draws the sheet on the body. The phone never sets it.
// Bottom sheet: scrim, Esc/scrim close, focus in on open and back to the opener on close.
export function Sheet(p: { title: string; onClose: () => void; children: ComponentChildren; bare?: boolean; portal?: boolean; full?: boolean }) {
  if (p.portal) return <BodySheet {...p} /> // every caller passes portal as a fixed literal, so the hooks below never change order
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(p.onClose)
  close.current = p.onClose
  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    ;((box.current?.querySelector?.('#sheet-title[tabindex]') as HTMLElement | null | undefined) ?? box.current)?.focus() // a full page brings its own title: focus that
    // Nested sheets: only the top one (last in the DOM) closes on Esc.
    const esc = (e: KeyboardEvent) => {
      const open = document.querySelectorAll('.sheet[role="dialog"]')
      if (e.key === 'Escape' && open[open.length - 1] === box.current) close.current()
    }
    document.addEventListener('keydown', esc)
    return () => { document.removeEventListener('keydown', esc); opener?.focus?.() }
  }, [])
  return (
    <div class="scrim" onClick={p.onClose}>
      <div class={`sheet form-sheet${p.full ? ' full' : ''}`} ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby="sheet-title" onClick={(e) => e.stopPropagation()}>
        {p.full ? null : p.bare ? <h2 id="sheet-title" class="sr">{p.title}</h2> : ( // bare: the content brings its own top bar and back key
          <div class="sheet-head">
            <h2 id="sheet-title">{p.title}</h2>
            <button class="textbtn" type="button" onClick={p.onClose}>Close</button>
          </div>
        )}
        {p.children}
      </div>
    </div>
  )
}

// The same sheet drawn into a div on the body (preact/compat's createPortal would change every onChange in the app). Its state lives in the children; unmounting it takes the div away.
function BodySheet(p: Parameters<typeof Sheet>[0]) {
  const host = useRef<HTMLDivElement | null>(null)
  if (!host.current) host.current = document.createElement('div')
  useEffect(() => { document.body.appendChild(host.current!); return () => { render(null, host.current!); host.current!.remove() } }, [])
  useEffect(() => { render(<Sheet {...p} portal={false} />, host.current!) })
  return null
}
