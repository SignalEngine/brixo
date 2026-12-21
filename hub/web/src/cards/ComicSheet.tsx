import { useEffect, useRef, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import type { Art } from '../types'
import { Field } from '../ui/Fields'
import { Sheet } from '../ui/Sheet'

const POLL_MS = 5000
const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not do that. Try again.')
export const artTitle = (a: Pick<Art, 'kind' | 'chapter'>) => (a.kind === 'comic' ? `Chapter ${a.chapter}` : 'This page')

// One picture or comic as storybook cards: the image on top, the caption and who said what underneath.
export function ComicSheet(p: { art: Art; title: string; reload: () => Promise<Art>; onClose: () => void; onFixed?: () => void }) {
  return (
    <Sheet title={artTitle(p.art)} onClose={p.onClose}>
      <ComicBody art={p.art} title={p.title} reload={p.reload} onFixed={p.onFixed} />
    </Sheet>
  )
}

// onFixed: his "Not right?" changed a character's look; the book's People tab reloads to show it (on send, and again when the redraw finishes).
export function ComicBody(p: { art: Art; title: string; reload: () => Promise<Art>; onFixed?: () => void }) {
  const [art, setArt] = useState(p.art)
  const [redoing, setRedoing] = useState<number[]>([]) // panels he just asked to redraw, shown as making until the next reload says otherwise
  const [errs, setErrs] = useState<Record<number, string>>({})
  const [fixing, setFixing] = useState<number | null>(null) // the panel whose "What's wrong?" field is open
  const [draft, setDraft] = useState('')
  const [sending, setSending] = useState(false)
  const [replies, setReplies] = useState<Record<number, string>>({})
  const [seen, setSeen] = useState(1)
  const box = useRef<HTMLDivElement>(null)
  const panels = art.panels.map((pn) => (redoing.includes(pn.n) ? { ...pn, status: 'making' as const } : pn))
  const making = panels.some((pn) => pn.status === 'making') || (panels.length === 0 && art.status === 'making')
  const hasIO = typeof IntersectionObserver !== 'undefined'

  useEffect(() => {
    if (!making) return
    const t = setInterval(() => { p.reload().then((a) => { setArt(a); setRedoing([]); setReplies({}); if (a.status !== 'making' && !a.panels.some((x) => x.status === 'making')) p.onFixed?.() }, () => {}) }, POLL_MS)
    return () => clearInterval(t)
  }, [making])

  useEffect(() => {
    const el = box.current
    if (!el || !hasIO || panels.length === 0) return
    const io = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) setSeen(Number((e.target as HTMLElement).dataset.i)) }, { rootMargin: '-45% 0px -45% 0px' })
    el.querySelectorAll('[data-i]').forEach((c) => io.observe(c))
    return () => io.disconnect()
  }, [panels.length])

  const redo = async (n: number) => {
    setRedoing((r) => [...r, n]); setErrs((e) => ({ ...e, [n]: '' }))
    try { await api.redoPanel(art.id, n) } catch (x) { setRedoing((r) => r.filter((i) => i !== n)); setErrs((e) => ({ ...e, [n]: errText(x) })) }
  }

  const sendFix = async (n: number) => {
    const text = draft.trim()
    if (!text || sending) return
    setSending(true); setErrs((e) => ({ ...e, [n]: '' }))
    try {
      const r = await api.panelFeedback(art.id, n, text)
      setRedoing((x) => [...x, n]); setReplies((x) => ({ ...x, [n]: r.reply })); setFixing(null); setDraft(''); p.onFixed?.()
    } catch (x) { setErrs((e) => ({ ...e, [n]: errText(x) })) }
    setSending(false)
  }

  if (panels.length === 0) return <p class="hint" role="status">{art.status === 'making' ? 'Loading…' : 'Nothing drawn yet.'}</p>
  return (
    <div class="comic" ref={box}>
      <div class="comic-head">
        {art.uptoPage !== null ? <p class="muted">{`${p.title} · up to p ${art.uptoPage}`}</p> : <span />}
        <span class="comic-count">{hasIO ? `${seen} / ${panels.length}` : String(panels.length)}</span>
      </div>
      {panels.map((pn, i) => (
        <article key={pn.n} class="card comic-card" data-i={i + 1}>
          {pn.status === 'ready' && pn.url ? (
            <>
              <img class="comic-img" src={pn.url} alt={pn.caption} loading="lazy" decoding="async" />
              <div class="comic-text">
                <p class="comic-cap">{pn.caption}</p>
                {pn.loc && <p><span class="comic-loc">{pn.loc}</span></p>}
                {pn.bubbles.map((b, j) => <p class="comic-say" key={j}><b>{`${b.who}:`}</b> {`“${b.text}”`}</p>)}
              </div>
              <div class="comic-fix">
                {fixing === pn.n ? (
                  <form onSubmit={(e) => { e.preventDefault(); void sendFix(pn.n) }}>
                    <Field label="What's wrong?"><textarea rows={3} maxLength={500} placeholder="e.g. Pell is a goblin: green skin, long ears, child-sized" value={draft} onInput={(e) => setDraft(e.currentTarget.value)} /></Field>
                    <div class="comic-fixkeys">
                      <button class="key-sm" type="submit" disabled={sending || !draft.trim()}>Fix it</button>
                      <button class="textbtn" type="button" onClick={() => { setFixing(null); setDraft('') }}>Cancel</button>
                    </div>
                  </form>
                ) : (
                  <button class="textbtn" type="button" aria-label={`Tell Brixo what's wrong with panel ${pn.n}`} onClick={() => { setFixing(pn.n); setDraft('') }}>Not right?</button>
                )}
                {errs[pn.n] && <p class="hint err" role="alert">{errs[pn.n]}</p>}
              </div>
            </>
          ) : (
            <div class="comic-ph">
              <p>{pn.status === 'making' ? 'Drawing…' : "Couldn't draw this one"}</p>
              {replies[pn.n] && pn.status === 'making' && <p class="hint" role="status">{replies[pn.n]}</p>}
              {pn.status !== 'making' && <button class="key-sm" type="button" onClick={() => void redo(pn.n)}>Redo</button>}
              {errs[pn.n] && <p class="hint" role="alert">{errs[pn.n]}</p>}
            </div>
          )}
        </article>
      ))}
      {!!art.meanwhile?.length && (
        <section class="comic-meanwhile muted" aria-label="Meanwhile">
          <h3>Meanwhile…</h3>
          {art.meanwhile.map((m, i) => <p key={i}>{m.text.replace(/^\[Loc [^\]]+\]\s*/, '')}</p>)}
        </section>
      )}
    </div>
  )
}
