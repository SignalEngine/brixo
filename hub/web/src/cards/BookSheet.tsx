import { useEffect, useState } from 'preact/hooks'
import { api, ApiError } from '../api'
import { chapterRows, kindLabel, placeLine, sheetRows, STYLE_MAX, STYLE_PRESETS } from '../bookView'
import { FORMAT_LABEL, FORMAT_ORDER } from '../booksView'
import { READ_KEYS, readingDur } from '../lifeView'
import { isoDay } from '../time'
import type { Art, ArtNote, BookFormat, BookMemory, Portraits } from '../types'
import { Sheet } from '../ui/Sheet'
import { BookIcon, CameraIcon, ImageIcon, ListIcon, PeopleIcon } from '../ui/bookIcons'
import { shrink } from '../photo'
import { HearIt } from './AddSheet'
import { ReadTimer } from './ReadTimer'
import { CatchUp } from './CatchUp'
import { ComicSheet } from './ComicSheet'
import { FormatIcon } from './FormatIcon'

const LOAD_ERR = "Couldn't load this book. Try again."
const errText = (e: unknown) => (e instanceof ApiError && e.detail ? e.detail : 'Could not do that. Try again.')

// One book: where he is, the story so far, his notes by chapter.
// A capture that saved a book page carries its undo key `book:<id>`; only then is there a page to draw.
export const savedPage = (r: { entryKeys?: string[] }): boolean => !!r.entryKeys?.some((k) => k.startsWith('book:'))

export function BookSheet(p: { id: number; title: string; onClose: () => void; portal?: boolean }) {
  const [mem, setMem] = useState<BookMemory | null>(null)
  const [failed, setFailed] = useState(false)
  // Rejects on failure so BookBody can drop the stale page; the first load just shows the error.
  const load = () => api.bookMemory(p.id).then((m) => { setMem(m); setFailed(false) }, (e) => { setFailed(true); throw e })
  useEffect(() => { void load().catch(() => {}) }, [])
  return (
    <Sheet title={p.title} onClose={p.onClose} bare portal={p.portal}>
      {mem ? <BookBody mem={mem} reload={load} onBack={p.onClose} /> : failed ? (
        <>
          <p class="hint" role="alert">{LOAD_ERR}</p>
          <button class="textbtn" type="button" onClick={() => void load().catch(() => {})}>Try again</button>
        </>
      ) : <p class="hint" role="status">Loading…</p>}
    </Sheet>
  )
}

type Tab = 'chapters' | 'characters' | 'pictures' | 'book'
const FORMAT_WORD = { paper: 'PAPER', audio: 'AUDIO', kindle: 'KINDLE' } as const
const TAB_ICON = { chapters: ListIcon, characters: PeopleIcon, pictures: ImageIcon, book: BookIcon } as const
// The colour class for a tab: People keeps the name `characters` in code but its colour token is `people`.
const TAB_TONE = { chapters: 'chapters', characters: 'people', pictures: 'pictures', book: 'book' } as const

// "N / M" progress: the percentage when he has one, else chapter out of the book's chapters when both are known.
export const progressOf = (m: BookMemory): number | null => {
  if (m.place.pct !== null) return m.place.pct
  const total = m.totalChapters ?? null
  return m.place.chapter !== null && total !== null && total > 0 ? Math.min(100, Math.round((m.place.chapter / total) * 100)) : null
}

// The spoiler line: the furthest point the recap may use.
const spoilerLine = (m: BookMemory): string | null =>
  m.place.page !== null ? `No spoilers past p ${m.place.page}` : m.place.chapter !== null ? `No spoilers past Ch ${m.place.chapter}` : null

export function BookBody(p: { mem: BookMemory; reload: () => Promise<unknown>; onBack?: () => void }) {
  const { mem } = p
  const [tab, setTab] = useState<Tab>('chapters')
  const [openKind, setOpenKind] = useState<string | null>(null) // the sheet row whose history is open
  const [chapter, setChapter] = useState('')
  const [pageStr, setPageStr] = useState('')
  const [editing, setEditing] = useState(false)
  const [placeErr, setPlaceErr] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [filling, setFilling] = useState(false)
  const [fillMsg, setFillMsg] = useState<string | null>(null)
  const [researching, setResearching] = useState(false)
  const [researchMsg, setResearchMsg] = useState<string | null>(null)
  const [snapping, setSnapping] = useState(false)
  const [snapMsg, setSnapMsg] = useState<string | null>(null)
  const [pending, setPending] = useState<string | null>(null) // the snapped page, kept while Lily waits to hear its chapter
  const [askPic, setAskPic] = useState(false) // a page was saved: offer to draw it
  const [picBusy, setPicBusy] = useState(false)
  const [stale, setStale] = useState(false)
  const [picked, setPicked] = useState<BookFormat | null>(null) // optimistic type while a save is in flight or after it landed
  const [pickBusy, setPickBusy] = useState(false)
  const [pickErr, setPickErr] = useState<string | null>(null)
  const [savedStyle, setSavedStyle] = useState<string | null>(null) // the style he saved here: a remount of the Pictures tab must show it, not the older loaded one
  const sheet = sheetRows(mem.progress)
  const place = placeLine(mem.place, picked ?? mem.book.format)
  const hasPlace = place !== 'No place yet'
  // A reload that fails must never leave the old page showing as if it were current.
  const refresh = async () => { try { await p.reload(); setStale(false); return true } catch { setStale(true); return false } }
  const savePlace = async (e: Event) => {
    e.preventDefault()
    const n = Number(chapter)
    if (!Number.isInteger(n) || n < 1) { setPlaceErr('Enter a chapter number'); return }
    const pg = pageStr.trim() === '' ? null : Number(pageStr)
    if (pg !== null && (!Number.isInteger(pg) || pg < 1)) { setPlaceErr('Enter a page number'); return }
    setSaving(true); setPlaceErr(null)
    try {
      if (pending) { const r = await api.capturePhoto(pending, undefined, mem.book.id, { chapter: n, page: pg }); setPending(/which chapter/i.test(r.reply) ? pending : null); setSnapMsg(r.reply); setAskPic(savedPage(r)) } else await api.setBookPlace(mem.book.id, n, pg)
      if (await refresh()) { setChapter(''); setPageStr(''); setEditing(false); if (!pending) setSnapMsg(null) } else setPlaceErr(LOAD_ERR)
    } catch (x) { setPlaceErr(errText(x)) } finally { setSaving(false) }
  }
  const fill = async () => {
    if (filling) return
    setFilling(true); setFillMsg(null)
    try {
      const r = await api.webFill(mem.book.id)
      setFillMsg(r.session ? `${r.added ? `Added ${r.added}. ` : 'Nothing quick on the web. '}A research session is digging for the rest (5-15 min); you'll get a chat message when the notes are in.` : r.added ? `Added ${r.added}` : 'Nothing found on the web')
      await refresh()
    } catch (x) { setFillMsg(errText(x)) } finally { setFilling(false) }
  }
  const research = async () => {
    setResearching(true); setResearchMsg(null)
    try {
      await api.researchBook(mem.book.id)
      setResearchMsg("A research session is reading the whole book (10-30 min). You'll get a chat message when it's in.")
    } catch (x) { setResearchMsg(errText(x)) } finally { setResearching(false) }
  }
  const snap = async (e: Event) => {
    const input = e.currentTarget as HTMLInputElement
    const f = input.files?.[0]
    input.value = ''
    if (!f) return
    setSnapping(true); setSnapMsg(null); setPending(null); setAskPic(false) // a new photo replaces any page still waiting for its chapter
    try {
      const img = await shrink(f)
      const r = await api.capturePhoto(img, undefined, mem.book.id)
      setSnapMsg(r.reply)
      setPending(/which chapter/i.test(r.reply) ? img : null)
      setAskPic(savedPage(r))
      await refresh()
    } catch (x) { setSnapMsg(errText(x)) } finally { setSnapping(false) }
  }
  const drawPage = async () => {
    setPicBusy(true)
    try { setSnapMsg((await api.pagePicture(mem.book.id)).reply); setAskPic(false) } catch (x) { setSnapMsg(errText(x)) } finally { setPicBusy(false) }
  }
  const format = picked ?? mem.book.format
  const pickFormat = async (f: BookFormat) => {
    if (pickBusy) return
    const before = picked
    setPicked(f); setPickBusy(true); setPickErr(null)
    try { await api.setBookFormat(mem.book.id, f) } catch (x) { setPicked(before); setPickErr(errText(x)) } finally { setPickBusy(false) }
  }
  const typePicker = (
    <section class="card book-card">
      <h3 class="book-card-title" id="book-type-label">How you're reading it</h3>
      <p class="hint">Paper, audiobook or Kindle. It decides which keys this page shows.</p>
      <div class="typepick" role="radiogroup" aria-labelledby="book-type-label">
        {FORMAT_ORDER.map((f) => (
          <button key={f} type="button" role="radio" aria-checked={format === f} class={`typebtn fmt-${f}${format === f ? ' on' : ''}`} disabled={pickBusy} onClick={() => void pickFormat(f)}>
            <FormatIcon format={f} size={20} />{FORMAT_LABEL[f]}
          </button>
        ))}
      </div>
      {pickErr && <p class="hint" role="status">{pickErr}</p>}
    </section>
  )
  const rows = chapterRows(mem)
  const asked = /which chapter/i.test(snapMsg ?? '')
  const formOpen = editing || mem.place.chapter === null || asked
  const heading = mem.place.chapter === null || asked
  const openEdit = () => { setChapter(mem.place.chapter === null ? '' : String(mem.place.chapter)); setPageStr(mem.place.page === null ? '' : String(mem.place.page)); setEditing(!editing) }
  const form = formOpen && (
    <form class="book-setplace" onSubmit={savePlace}>
      {heading && <p><b>Which chapter are you on?</b></p>}
      <label class="field">Chapter
        <input type="number" inputMode="numeric" min={1} max={500} value={chapter} onInput={(e) => setChapter((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <label class="field">Page (optional)
        <input type="number" inputMode="numeric" min={1} value={pageStr} onInput={(e) => setPageStr((e.currentTarget as HTMLInputElement).value)} />
      </label>
      <button class="key-sm" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
      {placeErr && <p class="hint" role="alert">{placeErr}</p>}
    </form>
  )
  const canSnap = format !== 'audio' // paper and Kindle read pages; an audiobook has none to photograph
  const footer = (
    <div class="book-foot">
      {canSnap && (
        <label class="key-sm key-lead book-snap"><CameraIcon size={24} />{snapping ? 'Reading the page…' : 'Snap a page'}
          <input class="sr" type="file" accept="image/*" capture="environment" onChange={snap} disabled={snapping} />
        </label>
      )}
      {snapMsg && <p class="hint" role="status">{snapMsg}</p>}
      {askPic && (
        <div class="book-askpic">
          <p><b>Make a picture of these pages?</b></p>
          <div class="book-askpic-keys">
            <button class="key-sm" type="button" disabled={picBusy} onClick={() => void drawPage()}>{picBusy ? 'Starting…' : 'Yes, draw it'}</button>
            <button class="chipbtn" type="button" disabled={picBusy} onClick={() => setAskPic(false)}>No thanks</button>
          </div>
        </div>
      )}
    </div>
  )
  const bar = (
    <div class="book-bar">
      <span class="book-bar-icon"><BookIcon size={32} /></span>
      <button class="book-back" type="button" aria-label="Back to Read" onClick={p.onBack}><span aria-hidden="true">‹</span></button>
      <span class="book-eyebrow">{format ? `READING · ${FORMAT_WORD[format]}` : 'READING'}</span>
    </div>
  )
  if (stale) {
    return (
      <div class="book">
        {bar}
        {form}
        <p class="hint" role="alert">{LOAD_ERR}</p>
        <button class="textbtn" type="button" onClick={() => void refresh()}>Try again</button>
        {footer}
      </div>
    )
  }
  const pct = progressOf(mem)
  const foot = spoilerLine(mem)
  const noRecap = format === 'audio' ? 'No recap yet. Tap Fill in on Chapters.' : "No recap yet. Snap the page you're on and Brixo writes one."
  const tabs: [Tab, string][] = [['chapters', 'Chapters'], ['characters', `People ${mem.characters.length}`], ['pictures', 'Pictures'], ['book', 'Book']]
  return (
    <div class="book" data-tab={TAB_TONE[tab]}>
      {bar}
      <div class="book-head">
        <h2 class="book-title">{mem.book.title}</h2>
        {mem.book.author && <p class="muted">{mem.book.author}</p>}
      </div>
      <div class="book-progress">
        {pct !== null && <div class="bar" role="progressbar" aria-label="Progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}><div><i style={{ width: `${pct}%`, background: 'var(--own)' }} /></div></div>}
        <button class="book-placebtn" type="button" aria-expanded={formOpen} onClick={openEdit}><b>{place}</b><span class="muted">Change ›</span></button>
      </div>
      {form}
      <TodayReading bookId={mem.book.id} format={format === 'audio' ? 'audio' : 'book'} fresh={mem} />{/* minute keys right under the place (Robin 2026-12-09) */}
      <section class="card book-story">
        <div class="story-head">
          <h2 class="story-title">Story so far</h2>
          {mem.storySoFar && <HearIt key={mem.storySoFar} heard="story so far" reply={mem.storySoFar} auto={false} btn="key-sm key-lead" />}
        </div>
        <p>{mem.storySoFar ?? noRecap}</p>
        {mem.partlyWeb && <p class="hint">Partly from a web summary</p>}
        <CatchUp key={`${mem.place.chapter}:${mem.place.page}`} id={mem.book.id} note={foot} canAsk={mem.book.status !== 'read'} />
      </section>
      <div class="book-tabs" role="group" aria-label="Book details">
        {tabs.map(([id, label]) => {
          const Icon = TAB_ICON[id]
          return <button key={id} type="button" class={`tab-${TAB_TONE[id]}`} aria-pressed={tab === id} aria-current={tab === id ? 'page' : undefined} onClick={() => setTab(id)}><Icon />{label}</button>
        })}
      </div>
      {tab === 'chapters' ? (
        <div class="book-notes">
          {fillMsg && <p class="hint" role="status">{fillMsg}</p>}
          {mem.notes.length === 0 && <p class="hint">{format === 'audio' ? 'Tap Fill in and Brixo gets notes for the chapters you have heard.' : "Snap the page you're on and Brixo starts remembering."}</p>}
          {rows.map((r) => r.kind === 'note'
            ? <section class="card book-notecard" key={`n${r.chapter}`}><div class="note-head"><b>{r.heading}</b><span class="note-tag">{r.label}</span></div><p class="book-note">{r.text}</p></section>
            : (
              <section class="card book-gap" key={`g${r.from}`}>
                <b>{r.from === r.to ? `Ch ${r.from}` : `Ch ${r.from}–${r.to}`} · no notes yet</b>
                <button class="key-sm" type="button" disabled={filling} onClick={fill}>{filling ? 'Filling…' : 'Fill in'}</button>
              </section>
            ))}
        </div>
      ) : tab === 'characters' ? (
        <div class="book-notes">
          {mem.characters.length === 0 && <p class="hint">No characters yet.</p>}
          <PeopleTab mem={mem} />
          {mem.places && mem.places.length > 0 && <h2 class="book-h">Places</h2>}
          {mem.places?.map((pl) => <section class="card book-notecard" key={pl.name}><b>{pl.name}</b>{pl.description && <span class="book-note">{pl.description}</span>}</section>)}
          {sheet.length > 0 && (
            <>
              <h2 class="book-h">How they've changed</h2>
              {sheet.map((c) => (
                <section class="card book-notecard" key={c.character}>
                  <b>{c.character}</b>
                  {c.kinds.map((k) => {
                    const id = `${c.character}:${k.kind}`
                    return (
                      <div class="row two" key={id}>
                        <button class="book-placebtn" type="button" aria-expanded={openKind === id} onClick={() => setOpenKind(openKind === id ? null : id)}><b>{kindLabel(k.kind)}: {k.text}</b><span class="muted">since Ch {k.chapter}</span></button>
                        {openKind === id && k.history.map((h) => <span class="book-note" key={`${h.chapter}${h.text}`}>Ch {h.chapter}: {h.text}</span>)}
                      </div>
                    )
                  })}
                </section>
              ))}
            </>
          )}
        </div>
      ) : tab === 'pictures' ? (
        <PicturesTab bookId={mem.book.id} bookTitle={mem.book.title} chapter={mem.place.chapter} style={savedStyle ?? mem.artStyle ?? null} onStyleRow={() => setTab('book')} onFixed={() => void p.reload().catch(() => {})} />
      ) : (
        <div class="book-notes">
          {typePicker}
          {format === 'paper' && (
            <section class="card book-card">
              <h3 class="book-card-title">Reading timer</h3>
              <ReadTimer mem={mem} reload={p.reload} />
            </section>
          )}
          {mem.book.mailId === null && (
            <section class="card book-card">
              <h3 class="book-card-title">Research the whole book</h3>
              <p class="hint">Notes for every chapter · 10 to 30 min</p>
              <button class="key-sm book-research" type="button" disabled={researching} onClick={research}>{researching ? 'Starting…' : 'Research whole book'}</button>
              <p class="hint">Use this when Fill in leaves gaps.</p>
              {researchMsg && <p class="hint" role="status">{researchMsg}</p>}
            </section>
          )}
          <StyleCard bookId={mem.book.id} style={savedStyle ?? mem.artStyle ?? null} onStyle={setSavedStyle} />
        </div>
      )}
      {footer}
    </div>
  )
}

// Today's minutes on this book, and the +15 / +30 / +60 keys that log more.
export function TodayReading(p: { bookId: number; format: 'book' | 'audio'; fresh?: unknown }) {
  const [min, setMin] = useState<number | null>(null)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const day = () => isoDay(new Date().toISOString())
  const load = () => api.readingDay(day()).then((rows) => setMin(rows.find((r) => r.bookId === p.bookId)?.minutes ?? 0), () => {})
  useEffect(() => { void load() }, [p.bookId, p.fresh]) // fresh = the book page data: a timer Stop or place save reloads it, so the minutes reload too
  const add = async (minutes: number) => {
    if (busy) return
    setBusy(true); setErr(null)
    try { await api.logReading({ minutes, format: p.format, bookId: p.bookId }); await load() } catch { setErr('Could not save that. Try again.') }
    setBusy(false)
  }
  return (
    <section class="card book-card">
      <h3 class="book-card-title">Today's reading</h3>
      <p class="hint">{min ? `${readingDur(min)} on this book today` : 'Nothing logged on this book today'}</p>
      <div class="energy-keys">
        {READ_KEYS.map((m) => <button key={m} class="key" type="button" disabled={busy} aria-label={`Add ${m} minutes of ${p.format === 'audio' ? 'listening' : 'reading'}`} onClick={() => void add(m)}>+{m}</button>)}
      </div>
      {err && <p class="hint" role="alert">{err}</p>}
    </section>
  )
}

// The Book tab's comic style row: the current style, and a tap opens the picker.
export function StyleCard(p: { bookId: number; style: string | null; onStyle: (s: string) => void }) {
  const [open, setOpen] = useState(false)
  return (
    <section class="card book-card">
      <h3 class="book-card-title">Comic style</h3>
      <p class="hint">The look of the pictures Brixo draws for this book.</p>
      <button class="book-placebtn" type="button" aria-expanded={open} onClick={() => setOpen(!open)}><b>{p.style ?? 'Not picked yet'}</b><span class="muted">{open ? 'Close' : 'Change ›'}</span></button>
      {open && <StylePicker bookId={p.bookId} style={p.style} onStyle={p.onStyle} />}
      <ArtNotes bookId={p.bookId} />
    </section>
  )
}

// His "Not right?" notes for this book's pictures; nothing at all when there are none.
export function ArtNotes(p: { bookId: number }) {
  const [notes, setNotes] = useState<ArtNote[]>([])
  const [err, setErr] = useState<string | null>(null)
  useEffect(() => { api.artNotes(p.bookId).then(setNotes, () => {}) }, [p.bookId])
  const remove = async (id: number) => {
    setErr(null)
    try { await api.removeArtNote(p.bookId, id); setNotes((ns) => ns.filter((n) => n.id !== id)) } catch { setErr('Could not remove that note. Try again.') }
  }
  if (!notes?.length) return null
  return (
    <>
      <h3 class="book-card-title">Your picture notes</h3>
      <ul class="art-notes">
        {notes.map((n) => (
          <li key={n.id}><span>{n.note}</span><button class="textbtn" type="button" aria-label={`Remove note: ${n.note}`} onClick={() => void remove(n.id)}>Remove</button></li>
        ))}
      </ul>
      {err && <p class="hint err" role="alert">{err}</p>}
    </>
  )
}

export function StylePicker(p: { bookId: number; style?: string | null; onStyle?: (s: string) => void }) {
  const [style, setStyle] = useState<string | null>(p.style ?? null) // the style the next pictures use
  const [own, setOwn] = useState('')
  const [styleBusy, setStyleBusy] = useState(false)
  const [styleMsg, setStyleMsg] = useState<string | null>(null)
  // True only when the save went through, so a rejected custom style keeps the typed text.
  const pickStyle = async (s: string): Promise<boolean> => {
    const v = s.trim()
    if (!v || v.length > STYLE_MAX || styleBusy) return false
    setStyleBusy(true); setStyleMsg(null)
    try { const r = await api.setBookStyle(p.bookId, v); setStyle(v); p.onStyle?.(v); setStyleMsg(r.reply); return true } catch (x) { setStyleMsg(errText(x)); return false } finally { setStyleBusy(false) }
  }
  return (
    <div class="book-style">
      <p class="hint" id="book-style-label">{`Comic style${style ? `: ${style}` : ''}`}</p>
      <div class="chips" role="group" aria-labelledby="book-style-label">
        {STYLE_PRESETS.map((s) => <button key={s} class="chipbtn" type="button" aria-pressed={style === s} disabled={styleBusy} onClick={() => void pickStyle(s)}>{s}</button>)}
      </div>
      <form class="book-setplace" onSubmit={(e) => { e.preventDefault(); void pickStyle(own).then((ok) => { if (ok) setOwn('') }) }}>
        <label class="field">Your own…
          <input type="text" maxLength={STYLE_MAX} value={own} onInput={(e) => setOwn((e.currentTarget as HTMLInputElement).value)} />
        </label>
        <button class="key-sm" type="submit" disabled={styleBusy || !own.trim()}>Use this style</button>
      </form>
      {styleMsg && <p class="hint" role="status">{styleMsg}</p>}
    </div>
  )
}

const POLL_MS = 5000

// The character cards, each with its picture once the pictures have loaded. If that request fails the cards stay text only.
export function PeopleTab({ mem }: { mem: BookMemory }) {
  const [data, setData] = useState<Portraits | null>(null)
  const [posting, setPosting] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  const [openName, setOpenName] = useState<string | null>(null)
  const id = mem.book.id
  const isMaking = (d: Portraits | null) => !!d?.people.some((x) => x.status === 'making')
  const making = isMaking(data)
  // when the drawing ends, "Drawing X" goes in the same paint as the new picture
  const load = () => api.bookPortraits(id).then((d) => { if (making && !isMaking(d)) setMsg(null); setData(d) }).catch(() => {})
  useEffect(() => { void load() }, [mem])
  useEffect(() => {
    if (!making) return
    const t = setInterval(() => { void load() }, POLL_MS)
    return () => clearInterval(t)
  }, [making])
  const draw = async (b: { name?: string; again?: boolean }) => {
    setPosting(true); setMsg(null)
    try { setMsg((await api.drawPortraits(id, b)).reply); await load() } catch (x) { setMsg(errText(x)) } finally { setPosting(false) }
  }
  const none = data?.people.filter((x) => x.status === 'none').length ?? 0
  const open = data?.people.find((x) => x.name === openName && x.url)
  return (
    <>
      {data?.canDraw && none > 0 && (
        <div class="people-draw">
          <button class="key-sm" type="button" disabled={posting || data.left === 0} onClick={() => draw({})}>Draw everyone ({none})</button>
          <p class="hint">About 2 minutes each. You can leave this page.</p>
          <p class="hint">Pictures left today: {data.left}</p>
        </div>
      )}
      {making && <p class="hint people-wait" role="status"><span class="making-dot" aria-hidden="true" />Drawing. {data!.people.filter((x) => x.url && x.status !== 'making').length} of {data!.people.length} done.</p>}
      {!open && msg && <p class="hint" role="status">{msg}</p>}
      {data?.failed && <p class="hint" role="alert">I couldn't draw the characters now. Try again later.</p>}
      {mem.characters.map((c) => {
        const pic = data?.people.find((x) => x.name === c.name)
        const body = <>
          <b>{c.name}</b>{c.yours && <span class="your-fix">your fix</span>}{c.aliases && c.aliases.length > 0 && <span class="muted">Also: {c.aliases.join(', ')}</span>}{c.description && <span class="book-note">{c.description}</span>}{c.personalityYours && c.personality && <span class="book-note"><span class="your-fix">your fix</span> {c.personality}</span>}{c.look && <span class="muted">{c.look}</span>}{c.facts.map((f) => <span class="book-note" key={f}>{f}</span>)}
        </>
        return (
          <section class={`card book-notecard${pic ? ' person' : ''}`} key={c.name} data-person={c.name.toLowerCase()}>
            {pic ? (
              <>
                <div class="person-pic">
                  {pic.url ? (
                    <button class="person-thumb" type="button" aria-label={`Open the picture of ${c.name}`} onClick={() => { setMsg(null); setOpenName(c.name) }}><img class="art-thumb person-img" src={pic.url} alt="" width={72} height={108} loading="lazy" /></button>
                  ) : <div class="person-blank" aria-hidden="true">{c.name.charAt(0)}</div>}
                  {pic.status === 'making'
                    ? <span class="person-wait"><span class="making-dot" aria-hidden="true" />Drawing…</span>
                    : !pic.url && data!.canDraw && <button class="key-sm person-draw" type="button" aria-label={`Draw ${c.name}`} disabled={posting} onClick={() => draw({ name: c.name })}>Draw</button>}
                </div>
                <div class="person-text">{body}</div>
              </>
            ) : body}
          </section>
        )
      })}
      {open && (
        <Sheet title={open.name} onClose={() => setOpenName(null)}>
          <img class="person-big" src={`${open.url}&full=1`} alt={open.name} />
          <p class="hint people-wait person-line" role="status">{open.status === 'making' ? <><span class="making-dot" aria-hidden="true" />Drawing. About 2 minutes.</> : msg}</p>
          {data!.canDraw && <button class="key-sm" type="button" disabled={posting || open.status === 'making'} onClick={() => draw({ name: open.name, again: true })}>Draw again</button>}
        </Sheet>
      )}
    </>
  )
}
const STATUS_WORD = { ready: 'Ready', making: 'Making', failed: 'Failed', short: 'Too short' } as const
const plural = (n: number) => `${n} panel${n === 1 ? '' : 's'}`
const rowTitle = (a: Art) => (a.kind === 'comic' ? `Chapter ${a.chapter} comic` : 'This page')
function rowSub(a: Art): string {
  if (a.status === 'short') return 'Snap a few more pages'
  if (a.status === 'making') {
    const done = a.panels.filter((x) => x.status === 'ready').length
    // The first minutes go on reading the chapter and drawing the characters, so "0 of 11" alone looks stuck.
    if (!a.panels.length) return 'Reading the chapter…'
    return done ? `${done} of ${a.panels.length} drawn…` : `Drawing the characters first, then ${plural(a.panels.length)}…`
  }
  if (a.kind === 'scene') return a.uptoPage !== null ? `ch ${a.chapter} p ${a.uptoPage}` : `ch ${a.chapter}`
  return a.uptoPage !== null ? `up to p ${a.uptoPage} · ${plural(a.panels.length)}` : plural(a.panels.length)
}

// Identical comics (same chapter, page and panel count) show once: the newest.
export function dedupeComics(arts: Art[]): Art[] {
  const key = (a: Art) => `${a.chapter}:${a.uptoPage}:${a.panels.length}`
  const newest = new Map<string, Art>()
  for (const a of arts) if (a.kind === 'comic' && !(newest.get(key(a)) && newest.get(key(a))!.id > a.id)) newest.set(key(a), a)
  return arts.filter((a) => a.kind !== 'comic' || newest.get(key(a)) === a)
}

// The comic being drawn: pulsing dot, which chapter, panels done out of all, and a bar. Counts come from the art row itself.
function MakingCard(p: { art: Art; chapter: number }) {
  const total = p.art.panels.length
  const done = p.art.panels.filter((x) => x.status === 'ready').length
  return (
    <div class="making-card">
      <div class="making-head"><span class="making-dot" aria-hidden="true" /><b class="making-h">{`Drawing chapter ${p.chapter}`}</b>{total > 0 && <span class="making-n">{`${done} of ${total} panels`}</span>}</div>
      {total > 0 && <div class="making-bar" aria-hidden="true"><i style={{ width: `${Math.round((done / total) * 100)}%` }} /></div>}
    </div>
  )
}

// The book's pictures: one-page scenes and chapter comics. Tap one to read it.
export function PicturesTab(p: { bookId: number; bookTitle: string; chapter: number | null; style?: string | null; onStyleRow?: () => void; onFixed?: () => void }) {
  const [arts, setArts] = useState<Art[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [openId, setOpenId] = useState<number | null>(null)
  const [making, setMaking] = useState(false)
  const [msg, setMsg] = useState<string | null>(null)
  // A comic queued behind another job has no row yet: keep polling until the list grows.
  const [waitFor, setWaitFor] = useState<number | null>(null)
  // Rejects on failure so a poll can keep the old list while the first load shows the error.
  const load = () => api.bookArt(p.bookId).then((l) => { setArts(l); setFailed(false); return l }, (e) => { throw e })
  const first = () => { void load().catch(() => setFailed(true)) }
  const anyMaking = !!arts?.some((a) => a.status === 'making') || (waitFor !== null && (arts?.length ?? 0) <= waitFor)
  useEffect(first, [])
  // The open comic polls itself, so the list waits.
  useEffect(() => {
    if (!anyMaking || openId !== null) return
    const t = setInterval(() => { void load().catch(() => {}) }, POLL_MS)
    return () => clearInterval(t)
  }, [anyMaking, openId])

  const make = async (chapter: number) => {
    setMaking(true); setMsg(null)
    const before = arts?.length ?? 0
    try { const r = await api.makeComic(p.bookId, chapter); setMsg(r.reply); if (r.reply.startsWith('Making')) setWaitFor(before); await load().catch(() => {}) } catch (x) { setMsg(errText(x)) } finally { setMaking(false) }
  }

  if (failed && !arts) {
    return (
      <>
        <p class="hint" role="alert">Couldn't load pictures.</p>
        <button class="textbtn" type="button" onClick={() => { setFailed(false); first() }}>Try again</button>
      </>
    )
  }
  if (!arts) return <p class="hint" role="status">Loading…</p>
  const open = arts.find((a) => a.id === openId)
  const shown = dedupeComics(arts)
  const comics = arts.filter((a) => a.kind === 'comic' && a.chapter === p.chapter)
  const makingNow = comics.find((a) => a.status === 'making')
  const chapterMaking = !!makingNow
  const label = chapterMaking ? `Making chapter ${p.chapter}…` : comics.length > 0 ? `Remake chapter ${p.chapter} comic` : `Make a comic of chapter ${p.chapter}`
  return (
    <>
      <div class="list">
        {arts.length === 0 && (
          <div class="pics-empty">
            <ImageIcon size={44} />
            <h3 class="pics-empty-h">No pictures yet</h3>
            <p class="hint">{p.chapter === null ? "No pictures yet. Snap the page you're on, then you can make a comic of that chapter." : 'No pictures yet. Snap a page with "visualise this", or make a comic of a chapter.'}</p>
          </div>
        )}
        {shown.map((a) => {
          const thumb = a.panels.find((x) => x.status === 'ready' && x.url)
          const body = (
            <>
              {thumb?.url ? <img class="art-thumb" src={thumb.url} alt="" width={56} height={84} loading="lazy" decoding="async" /> : <span class="art-thumb" aria-hidden="true" />}
              <span class="grow"><b>{rowTitle(a)}</b><span class="muted">{rowSub(a)}</span></span>
              <span class={`art-status ${a.status}`}>{STATUS_WORD[a.status]}</span>
            </>
          )
          return a.status === 'short'
            ? <div class="row art-row" key={a.id}>{body}</div>
            : <button class="row art-row" type="button" key={a.id} onClick={() => setOpenId(a.id)}>{body}</button>
        })}
      </div>
      {p.chapter !== null && (
        <>
          <button class="key-sm" type="button" disabled={making || chapterMaking} onClick={() => void make(p.chapter!)}>{label}</button>
          {makingNow && <MakingCard art={makingNow} chapter={p.chapter} />}
          <p class="hint">{makingNow?.panels.length ? `About ${Math.max(5, Math.ceil(makingNow.panels.length * 2))} minutes for ${plural(makingNow.panels.length)}. It shows up in the chat when it's ready.` : 'Takes about 10 minutes.'}</p>
        </>
      )}
      <button class="book-stylerow" type="button" onClick={p.onStyleRow}><span>{`Style: ${p.style ?? 'not picked yet'}`}</span><span class="book-stylerow-go" aria-hidden="true">Change ›</span></button>
      {msg && <p class="hint" role="status">{msg}</p>}
      {open && <ComicSheet key={open.id} art={open} title={p.bookTitle} reload={() => load().then((l) => l.find((a) => a.id === open.id) ?? Promise.reject(new Error('gone')))} onClose={() => setOpenId(null)} onFixed={p.onFixed} />}
    </>
  )
}
