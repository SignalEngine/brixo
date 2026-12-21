import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { addAttachments, arrivedIds, canSend, classify, failedRow, linkParts, mergeTurns, mixedNote, pollLoop, retryRow, sameTurns, sendGroups, sentRow, showTime, sourceTag, startRow, turnText, visibleRows, waitMore, waitView, WAIT_FAST_MS, type ChatTurn } from '../src/chat/chatView'

const T = (id: number, over: Partial<ChatTurn> = {}): ChatTurn => ({ id, at: '2026-10-31T10:00:00.000Z', source: 'app', who: 'lily', text: `t${id}`, media: null, keys: null, undoable: false, ...over })
const F = (name: string, type = '', size = 10) => ({ name, type, size })

describe('mergeTurns', () => {
  it('merges by id, oldest first, the newer copy wins', () => {
    const m = mergeTurns([T(3), T(1)], [T(2), T(3, { keys: null, text: 'changed' }), T(4)])
    expect(m.map((t) => t.id)).toEqual([1, 2, 3, 4])
    expect(m[2].text).toBe('changed')
  })
  it('a used key (keys now null) replaces the old turn', () => {
    expect(mergeTurns([T(1, { keys: [{ text: 'Do it', data: 'p:1' }] })], [T(1)])[0].keys).toBeNull()
  })
})

describe('sourceTag and showTime', () => {
  it('tags like the voice screen; a push and a voice turn have none', () => {
    expect(['telegram', 'app', 'say', 'push', 'talk', 'weird'].map(sourceTag)).toEqual(['on Telegram', null, 'from a session', null, null, null])
  })
  it('only turns new since the last load play the arrival motion', () => {
    const turns = [T(1), T(2), T(3)]
    expect(arrivedIds(new Set(), turns, true, new Set())).toEqual([])
    expect(arrivedIds(new Set([1]), turns, false, new Set())).toEqual([2, 3])
    expect(arrivedIds(new Set([1]), turns, false, new Set([2]))).toEqual([3])
    expect(arrivedIds(new Set(), [T(1)], false, new Set())).toEqual([1])
  })
  it('shows a time for the first row and gaps over 10 minutes only', () => {
    const at = (m: number) => new Date(Date.parse('2026-10-31T10:00:00Z') + m * 60_000).toISOString()
    expect(showTime(null, at(0))).toBe(true)
    expect(showTime(at(0), at(10))).toBe(false)
    expect(showTime(at(0), at(11))).toBe(true)
  })
})

describe('linkParts', () => {
  it('links https only and drops trailing punctuation', () => {
    expect(linkParts('see https://a.io/x?y=1, then')).toEqual([{ text: 'see ' }, { text: 'https://a.io/x?y=1', href: 'https://a.io/x?y=1' }, { text: ', then' }])
  })
  it('ignores javascript:, http:, data: and bare domains', () => {
    for (const s of ['javascript:alert(1)', 'http://a.io', 'data:text/html,hi', 'a.io', 'JAVASCRIPT:alert(1) https://', 'https://']) expect(linkParts(s).every((p) => !p.href)).toBe(true)
    expect(linkParts('click javascript:alert(1)')).toEqual([{ text: 'click javascript:alert(1)' }])
  })
  it('an https url that hides a javascript scheme is still just an https link to that host', () => {
    expect(linkParts('https://a.io/javascript:alert(1)')[0].href).toBe('https://a.io/javascript:alert(1)')
  })
  it('a closing bracket belongs to the link only when it has its opener', () => {
    expect(linkParts('(see https://a.io/x)')[1]).toEqual({ text: 'https://a.io/x', href: 'https://a.io/x' })
    expect(linkParts('https://a.io/w_(x)')[0].href).toBe('https://a.io/w_(x)')
  })
  it('plain text and empty text', () => { expect(linkParts('hello')).toEqual([{ text: 'hello' }]); expect(linkParts('')).toEqual([]) })
})

describe('attachments', () => {
  it('classifies images, docs, wrong types and big docs', () => {
    expect(classify(F('a.heic', 'image/heic'))).toBe('image')
    expect(classify(F('a.PDF'))).toBe('doc')
    expect(classify(F('a.exe'))).toEqual({ error: 'a.exe: Only PDF, Word and text files can be read' })
    expect(classify(F('pdf'))).toEqual({ error: 'pdf: Only PDF, Word and text files can be read' })
    expect(classify(F('big.pdf', '', 21 * 1024 * 1024))).toEqual({ error: 'big.pdf: over 20 MB' })
  })
  it('up to 5, a wrong type is named and the rest stay, a second pick adds', () => {
    const a = addAttachments([], [F('a.jpg', 'image/jpeg'), F('b.exe'), F('c.pdf')], 1)
    expect(a.list.map((x) => x.name)).toEqual(['a.jpg', 'c.pdf'])
    expect(a.errors).toHaveLength(1)
    const b = addAttachments(a.list, Array.from({ length: 5 }, (_, i) => F(`p${i}.png`, 'image/png')), 10)
    expect(b.list).toHaveLength(5)
    expect(b.errors).toHaveLength(2)
    expect(new Set(b.list.map((x) => x.id)).size).toBe(5)
  })
  it('send is allowed with attachments and no text, not with nothing', () => {
    expect(canSend('', [1])).toBe(true); expect(canSend('  ', [])).toBe(false); expect(canSend('hi', [])).toBe(true)
  })
  it('the note appears only when photos and a document are both queued', () => {
    const l = addAttachments([], [F('a.jpg', 'image/jpeg'), F('b.pdf')], 1).list
    expect(mixedNote(l)).toBe('Your message goes with the photos.')
    expect(mixedNote(l.slice(0, 1))).toBeNull()
  })
})

describe('sendGroups', () => {
  it('text alone is one group', () => { expect(sendGroups(' hi ', [])).toEqual([{ kind: 'text', text: 'hi', files: [] }]) })
  it('photos together first, each doc alone, the text with the first group', () => {
    const l = addAttachments([], [F('a.pdf'), F('b.jpg', 'image/jpeg'), F('c.png', 'image/png'), F('d.txt')], 1).list
    const g = sendGroups('caption', l)
    expect(g.map((x) => [x.kind, x.files.map((f) => f.name), x.text])).toEqual([['photos', ['b.jpg', 'c.png'], 'caption'], ['doc', ['a.pdf'], undefined], ['doc', ['d.txt'], undefined]])
  })
  it('docs only: the text rides with the first doc; attachments with no text send no text', () => {
    const l = addAttachments([], [F('a.pdf'), F('d.txt')], 1).list
    expect(sendGroups('q', l).map((x) => x.text)).toEqual(['q', undefined])
    expect(sendGroups('', l).map((x) => x.text)).toEqual([undefined, undefined])
  })
})

describe('rows', () => {
  it('a failed row keeps its files and text; retry sends the same group', () => {
    const l = addAttachments([], [F('a.jpg', 'image/jpeg')], 1).list
    const r = startRow(1, sendGroups('hello', l)[0])
    const f = failedRow(r)
    expect(f.state).toBe('failed')
    expect(f.group).toBe(r.group)
    expect(retryRow(f)).toMatchObject({ state: 'sending', group: r.group })
  })
  it('sending -> sent with the turn id; the row goes once the server copy is in the log', () => {
    const r = sentRow(startRow(1, sendGroups('x', [])[0]), 7)
    expect(r).toMatchObject({ state: 'sent', turnId: 7 })
    expect(visibleRows([r], [T(6)])).toHaveLength(1)
    expect(visibleRows([r], [T(7)])).toHaveLength(0)
    expect(visibleRows([startRow(2, sendGroups('y', [])[0])], [T(7)])).toHaveLength(1)
  })
})

describe('waitView', () => {
  const w = { turnId: 5, count: 1, since: 1000 }
  it('two sends wait for two replies; a push does not count', () => {
    const two = { turnId: 5, count: 2, since: 1000 }
    expect(waitView(two, [T(7)], 2000).show).toBe('reading')
    expect(waitView(two, [T(7), T(8, { source: 'push' })], 2000).show).toBe('reading')
    expect(waitView(two, [T(7), T(8)], 2000).show).toBeNull()
  })
  it('waitMore: a send during a wait adds to it, one after it starts afresh', () => {
    expect(waitMore(w, 6, [], 2000)).toEqual({ turnId: 5, count: 2, since: 2000 })
    expect(waitMore(w, 8, [T(7)], 2000)).toEqual({ turnId: 8, count: 1, since: 2000 })
    expect(waitMore(null, 8, [], 2000)).toEqual({ turnId: 8, count: 1, since: 2000 })
  })
  it('reading at 700 ms until a lily turn above the id arrives', () => {
    expect(WAIT_FAST_MS).toBe(700)
    expect(waitView(null, [], 0)).toEqual({ show: null, pollMs: 5000 })
    expect(waitView(w, [T(5, { who: 'james' })], 2000)).toEqual({ show: 'reading', pollMs: 700 })
    expect(waitView(w, [T(4)], 2000).show).toBe('reading')
    expect(waitView(w, [T(6)], 2000).show).toBeNull()
  })
  it('a voice turn does not end the wait; after 90 s it is still working, polling at 5 s', () => {
    expect(waitView(w, [T(6, { source: 'talk' })], 2000).show).toBe('reading')
    expect(waitView(w, [], 1000 + 89_999).show).toBe('reading')
    expect(waitView(w, [], 1000 + 90_000)).toEqual({ show: 'still', pollMs: 5000 })
  })
})

describe('turnText', () => {
  it('hides the stand-in line when the file shows, keeps real words', () => {
    const media = [{ kind: 'photo', name: 'a.jpg', url: '/x' }] as ChatTurn['media']
    expect(turnText(T(1, { text: '[sent a document: a.pdf]', media }))).toBe('')
    expect(turnText(T(1, { text: 'look at [sent]', media }))).toBe('look at [sent]')
    expect(turnText(T(1, { text: '[sent a photo]', media: [] }))).toBe('[sent a photo]')
  })
})

import { swipeStep, startRow as startRow2, retryRow as retryRow2, failedRow as failedRow2 } from '../src/chat/chatView'
describe('swipeStep', () => {
  const W = 360
  it('stays unlocked under 10 px', () => expect(swipeStep(100, 100, 106, 104, W)).toEqual({ dx: 0, locked: null, armed: false }))
  it('a vertical or diagonal move locks y and never arms, even if it later runs right', () => {
    expect(swipeStep(100, 100, 108, 130, W)).toMatchObject({ locked: 'y', armed: false, dx: 0 })
    expect(swipeStep(100, 100, 140, 140, W)).toMatchObject({ locked: 'y', armed: false }) // exact diagonal: y wins
  })
  it('ignores a start within 24 px of the left edge, and of the right edge', () => {
    expect(swipeStep(10, 100, 120, 100, W)).toMatchObject({ locked: 'y', armed: false, dx: 0 })
    expect(swipeStep(24, 100, 120, 100, W).armed).toBe(true)
    expect(swipeStep(W - 10, 100, W + 50, 100, W)).toMatchObject({ armed: false, dx: 0 })
  })
  it('follows the finger up to 60 and arms at 60', () => {
    expect(swipeStep(100, 100, 130, 100, W)).toEqual({ dx: 30, locked: 'x', armed: false })
    expect(swipeStep(100, 100, 159, 100, W).armed).toBe(false)
    expect(swipeStep(100, 100, 160, 100, W)).toEqual({ dx: 60, locked: 'x', armed: true })
  })
  it('stretches past 60 and caps at 80', () => {
    expect(swipeStep(100, 100, 190, 100, W).dx).toBe(70)
    expect(swipeStep(100, 100, 340, 100, W)).toMatchObject({ dx: 80, armed: true })
  })
  it('a left swipe is ignored', () => expect(swipeStep(200, 100, 100, 100, W)).toEqual({ dx: 0, locked: 'x', armed: false }))
})
describe('reply rows', () => {
  const g = { kind: 'text' as const, text: 'hi', files: [] }
  it('a text row keeps the quote through fail and retry; a photo row never has one', () => {
    const q = { id: 4, text: 'Added: x' }
    const r = startRow2(1, g, q)
    expect(retryRow2(failedRow2(r, 'offline')).replyTo).toEqual(q)
    expect(startRow2(2, { ...g, kind: 'photos' }, q).replyTo).toBeUndefined()
    expect(startRow2(3, g).replyTo).toBeUndefined()
  })
})

describe('sameTurns: a poll that changed nothing does not redraw the log', () => {
  const have = [T(5, { who: 'james' }), T(6, { keys: [{ text: 'Do it', data: 'p:1' }], undoable: true })]
  it('the same ids, keys and undoable flags are the same, whatever objects carry them', () => {
    expect(sameTurns(have, mergeTurns(have, JSON.parse(JSON.stringify(have.slice(-1)))))).toBe(true)
    expect(sameTurns([], [])).toBe(true)
  })
  it('a new turn, a changed key or a changed undoable flag is a change', () => {
    expect(sameTurns(have, mergeTurns(have, [T(7)]))).toBe(false)
    expect(sameTurns(have, mergeTurns(have, [T(6, { keys: null, undoable: true })]))).toBe(false)
    expect(sameTurns(have, mergeTurns(have, [T(6, { keys: [{ text: 'Done', data: 'p:1' }], undoable: true })]))).toBe(false)
    expect(sameTurns(have, mergeTurns(have, [T(6, { keys: [{ text: 'Do it', data: 'p:1' }], undoable: false })]))).toBe(false)
    expect(sameTurns(have, have.slice(1))).toBe(false)
  })
})

describe('pollLoop', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  const rig = (ms = 5000) => {
    const s = { ms, ok: true, visible: true, polls: 0 }
    const loop = pollLoop({ refresh: async () => { s.polls++; return s.ok }, pollMs: () => s.ms, visible: () => s.visible })
    return { s, loop }
  }

  it('polls at the interval it is given, and stops', async () => {
    const { s, loop } = rig(5000)
    await vi.advanceTimersByTimeAsync(4999); expect(s.polls).toBe(0)
    await vi.advanceTimersByTimeAsync(1); expect(s.polls).toBe(1)
    await vi.advanceTimersByTimeAsync(5000); expect(s.polls).toBe(2)
    loop.stop()
    await vi.advanceTimersByTimeAsync(20_000); expect(s.polls).toBe(2)
  })

  it('a send during a slow tick: the next poll comes within 700 ms, and only one timer runs', async () => {
    const { s, loop } = rig(5000)
    await vi.advanceTimersByTimeAsync(1000)
    s.ms = 700; loop.kick() // waiting started
    await vi.advanceTimersByTimeAsync(699); expect(s.polls).toBe(0)
    await vi.advanceTimersByTimeAsync(1); expect(s.polls).toBe(1)
    await vi.advanceTimersByTimeAsync(3300); expect(s.polls).toBe(1 + 4) // the dropped 5 s tick never fires on top: 700 ms steps only
    s.ms = 5000 // the reply landed
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(6) // the tick already due
    await vi.advanceTimersByTimeAsync(4499); expect(s.polls).toBe(6) // slow again after the reply
    await vi.advanceTimersByTimeAsync(1); expect(s.polls).toBe(7)
  })

  it('2 failed refreshes in a row: the slow interval until one succeeds', async () => {
    const { s } = rig(700)
    s.ok = false
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(1)
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(2)
    await vi.advanceTimersByTimeAsync(4999); expect(s.polls).toBe(2) // now slow
    s.ok = true
    await vi.advanceTimersByTimeAsync(1); expect(s.polls).toBe(3) // this one works
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(4) // fast again
  })

  it('one failure between successes does not slow it; a hidden page skips the poll and keeps the timer', async () => {
    const { s } = rig(700)
    s.ok = false
    await vi.advanceTimersByTimeAsync(700)
    s.ok = true
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(2)
    s.ok = false
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(3)
    await vi.advanceTimersByTimeAsync(700); expect(s.polls).toBe(4) // one failure since the last success: still fast
    s.visible = false
    await vi.advanceTimersByTimeAsync(20_000); expect(s.polls).toBe(4)
    s.visible = true; s.ok = true
    await vi.advanceTimersByTimeAsync(5000); expect(s.polls).toBeGreaterThan(4)
  })
})
