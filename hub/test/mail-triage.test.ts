import { describe, it, expect } from 'vitest'
import { decide, isQuiet } from '../src/mail/triage.js'
import { buildQuestions, buildState, readAnswers, MAIL_PROJECTS } from '../src/mail/questions.js'
import { answers, mailRow, rawFor } from './mail-fakes.js'

const d = (p: Parameters<typeof answers>[0], safe = false, side?: Record<string, number>, project?: Record<string, number>) => decide(answers(p, side, project), safe)

describe('decide', () => {
  it('spam >= 0.9 with no reply/importance is trashed (no labels)', () => {
    expect(d({ spam: 0.95 })).toMatchObject({ action: 'trash', labels: [], archive: false })
    expect(d({ spam: 0.9 }).action).toBe('trash')
  })
  it('spam 0.85 is not trashed', () => expect(d({ spam: 0.85 }).action).toBe('none'))
})

describe('decide guards', () => {
  it('spam + needsReply (not NO) is not trashed', () => {
    expect(d({ spam: 0.97, needsReply: 0.5 }).action).toBe('none')
    expect(d({ spam: 0.97, needsReply: 0.9 }).action).toBe('needs_reply')
  })
  it('spam + important (not NO) is not trashed', () => expect(d({ spam: 0.97, important: 0.8 }).action).toBe('important'))
  it('a safe sender is never trashed', () => expect(decide(answers({ spam: 0.99 }), true).action).toBe('none'))
  it('a quiet sender (Juniper) is never needs-reply or important, but is still filed', () => {
    expect(decide(answers({ needsReply: 0.95 }), false, true).action).toBe('none')
    expect(decide(answers({ important: 0.95 }), false, true).action).toBe('none')
    expect(decide(answers({ newsletter: 0.95 }), false, true).action).toBe('newsletter')
    expect(decide(answers({ needsReply: 0.95 }), false, false).action).toBe('needs_reply')
  })
  it('receipt: label + archive', () => expect(d({ receipt: 0.8 })).toMatchObject({ action: 'receipt', labels: ['Hub/Receipts'], archive: true }))
  it('book alert: label + archive', () => expect(d({ bookAlert: 0.8 })).toMatchObject({ action: 'book', labels: ['Hub/Books'], archive: true }))
  it('receipt wins over book and newsletter (first match)', () => expect(d({ receipt: 0.8, bookAlert: 0.9, newsletter: 0.9 }).action).toBe('receipt'))
  it('newsletter: label + archive', () => expect(d({ newsletter: 0.8 })).toMatchObject({ action: 'newsletter', labels: ['Hub/Newsletters'], archive: true }))
  it('a newsletter that needs a reply is needs-reply, stays in the inbox', () =>
    expect(d({ newsletter: 0.9, needsReply: 0.8 })).toMatchObject({ action: 'needs_reply', labels: ['Hub/Needs reply'], archive: false }))
  it('a newsletter that is important is important', () => expect(d({ newsletter: 0.9, important: 0.8 }).action).toBe('important'))
  it('needs reply stays in the inbox', () => expect(d({ needsReply: 0.7 })).toMatchObject({ action: 'needs_reply', archive: false }))
  it('important: no label of its own, stays', () => expect(d({ important: 0.75 })).toMatchObject({ action: 'important', labels: [], archive: false }))
  it('nothing matches -> untouched', () => expect(d({})).toMatchObject({ action: 'none', labels: [], archive: false }))
  it('0.69 is not YES, 0.7 is', () => { expect(d({ receipt: 0.69 }).action).toBe('none'); expect(d({ receipt: 0.7 }).action).toBe('receipt') })
})

describe('side, project, deadline', () => {
  it('side label at p >= 0.7 only; below it the side is life with no label', () => {
    expect(d({ receipt: 0.8 }, false, { work: 0.7, life: 0.3 })).toMatchObject({ side: 'work', labels: ['Hub/Receipts', 'Hub/Work'] })
    expect(d({ receipt: 0.8 }, false, { work: 0.69, life: 0.31 })).toMatchObject({ side: 'life', labels: ['Hub/Receipts'] })
    expect(d({ needsReply: 0.8 }, false, { work: 0.1, life: 0.9 })).toMatchObject({ side: 'life', labels: ['Hub/Needs reply', 'Hub/Life'] })
  })
  it('none still gets a side label', () => expect(d({}, false, { work: 0.9, life: 0.1 })).toMatchObject({ action: 'none', labels: ['Hub/Work'] }))
  it('a trashed mail gets no side label', () => expect(d({ spam: 0.99 }, false, { work: 0.9, life: 0.1 }).labels).toEqual([]))
  it('project only when aboutProject is YES', () => {
    expect(d({ aboutProject: 0.8 }, false, undefined, { bluebird: 0.6, hub: 0.4 }).project).toBe('bluebird')
    expect(d({ aboutProject: 0.6 }, false, undefined, { bluebird: 0.6 }).project).toBeNull()
  })
  it('deadline flag', () => { expect(d({ deadline: 0.9 }).deadline).toBe(true); expect(d({ deadline: 0.5 }).deadline).toBe(false) })
})

describe('questions', () => {
  it('a missing or out-of-range answer is an error, not a no', () => {
    const raw = rawFor(answers())
    expect(readAnswers(raw).p.spam).toBe(0.05)
    expect(() => readAnswers({ ...raw, spam: undefined })).toThrow()
    expect(() => readAnswers({ ...raw, spam: { noul: 1.5 } })).toThrow()
    expect(() => readAnswers({ ...raw, side: { probabilities: {} } })).toThrow()
  })
})
