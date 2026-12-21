import type { ComponentChildren } from 'preact'

// Hardware-key button. led = lane colour of the little light; blink while a block runs.
export function Key(p: { children: ComponentChildren; onClick: () => void; led?: 'work' | 'own'; blink?: boolean; label?: string }) {
  return (
    <button class="key" type="button" onClick={p.onClick} aria-label={p.label}>
      {p.led && <span class={`led ${p.led === 'work' ? 'work' : ''} ${p.blink ? 'blink' : ''}`} aria-hidden="true" />}
      {p.children}
    </button>
  )
}
