// 22px key checkbox inside a 44px tap area. The wrapper is the focus target.
export function Check(p: { checked: boolean; label: string; onToggle: (el: HTMLElement) => void }) {
  return (
    <button class="chkwrap" type="button" role="checkbox" aria-checked={p.checked} aria-label={p.label}
      onClick={(e) => p.onToggle(e.currentTarget.querySelector('.chk') as HTMLElement)}>
      <span class={`chk ${p.checked ? 'done' : ''}`} />
    </button>
  )
}
