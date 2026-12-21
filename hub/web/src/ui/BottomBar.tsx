import type { ComponentChildren, Ref } from 'preact'
import { botName } from '../botName'
import { BrixoFace } from './BrixoFace'

// Same bar on Home and on every page: left key, Brixo's face, Add. Home's face is big, a page's smaller; the bar stays in one thumb zone.
export function BottomBar(p: { page: boolean; left: { label: string; led?: boolean; onClick: () => void }; onTalk: (ev?: MouseEvent) => void; faceRef?: Ref<HTMLButtonElement>; lilyNew?: boolean; add: ComponentChildren }) {
  return (
    <nav class={`dock ${p.page ? 'bar-page' : 'bar-home'}`} aria-label={`${botName()} and add`}>
      <button class="bar-key" type="button" aria-label={p.page ? undefined : `Switch to ${p.left.label}${p.left.led ? ' (block running)' : ''}`} onClick={p.left.onClick}>
        {p.left.led && <span class="led work-on" aria-hidden="true" />}
        {p.left.label}
      </button>
      <BrixoFace size={p.page ? 'page' : 'home'} onTalk={p.onTalk} isNew={p.lilyNew} btn={p.faceRef} />
      <span class="bar-add">{p.add}</span>
    </nav>
  )
}
