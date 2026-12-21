// Brixo 2b A1: with the owner "Robin" the text is byte-identical to before; with no owner name it still reads well.
import { afterEach, describe, expect, it } from 'vitest'
import { fillOwner, ownerName, setOwner } from '../src/ai.js'
import { namedAlert } from '../src/ntfy.js'
import { briefFor, heardNote } from '../src/stack.js'
import { humanText } from '../src/buildTime.js'
import { buildQuestions, buildState } from '../src/mail/questions.js'
import { MEANING_PROMPT, STORY_PROMPT } from '../src/russianStories.js'

afterEach(() => setOwner(() => 'friend'))
const as = (n: string) => setOwner(() => n)

const OLD_NAMED: Record<string, string[]> = {
  'Water': ["Water, Robin. It won't drink itself.", 'Glass of water time, Robin.', 'Go on, Robin. Water.', 'Your water bottle misses you, Robin.'],
  'Weigh in': ['Morning, Robin. Scales first.', 'On the scales before breakfast, Robin.'],
  'Morning focus': ['Time to start something, Robin.', 'Right Robin, pick one and go.', "Today's not doing itself, Robin."],
  'Morning briefing': ['Morning, Robin. Your day is in the chat.', 'Briefing is ready, Robin.', 'Morning. Come and see what today looks like.'],
  'Evening update': ["That's your day, Robin. Have a look.", 'Evening update is in, Robin.', 'Day done, Robin. Your update is in the chat.'],
  'Weekly review': ['Your week is written up, Robin.', 'Weekly review is in. Brave enough, Robin?'],
  'Mail digest': ['Post is sorted, Robin.', "I've been through your mail, Robin."],
  'Gym app': ['Your gym app has gone quiet, Robin. Details in the chat.'],
}

describe('namedAlert', () => {
  it('owner Robin: every line is the old line', () => {
    as('Robin')
    for (const [name, lines] of Object.entries(OLD_NAMED)) lines.forEach((l, i) => expect(namedAlert(name, i / lines.length)).toBe(l.replace(/,? Robin/g, '')))
  })
  it('no owner name: the name and its comma are left out', () => {
    for (const [name, lines] of Object.entries(OLD_NAMED)) lines.forEach((_, i) => {
      const t = namedAlert(name, i / lines.length)
      expect(t).not.toMatch(/Robin|friend|\{owner\}|\s,|,\.|\?\s*,|  /)
      expect(t).toMatch(/^[A-Z].*[.?]$/)
    })
    expect(namedAlert('Water', 0)).toBe("Water. It won't drink itself.")
    expect(namedAlert('Morning focus', 0.5)).toBe('Right, pick one and go.')
  })
})

describe('stack texts', () => {
  it('briefFor and heardNote use the owner name', () => {
    as('Robin')
    expect(briefFor('do it')).toMatch(/^Robin asked for this by voice or chat through Life Hub/)
    expect(briefFor('do it')).toContain('a later message from Robin reopens it')
    expect(heardNote('one two three four')).toContain('(Robin said this out loud to Brixo')
    as('Tamsin')
    expect(briefFor('do it')).toMatch(/^Tamsin asked for this/)
  })
  it('humanText accepts the old wording and the new one as automatic', () => {
    const line = (t: string) => ({ type: 'user', entrypoint: 'cli', origin: { kind: 'human' }, message: { content: t } })
    expect(humanText(line('Robin asked for this by voice or chat through Life Hub'))).toBeNull()
    expect(humanText(line('Tamsin asked for this by voice or chat through Life Hub'))).toBeNull()
    expect(humanText(line('please fix the login'))).toBe('please fix the login')
  })
})

describe('model text', () => {
  it('mail questions and state name the owner', () => {
    as('Robin')
    const q = JSON.stringify(buildQuestions())
    expect(q).toContain('Is `email` spam: a scam, phishing, or bulk mail Robin never signed up for?')
    expect(q).toContain("Is `email` about Robin's work or his personal life?")
    expect(buildState({ from: 'a', replyTo: '', to: '', subject: '', date: '', hasUnsubscribeLink: false, body: '' } as never).james).toMatch(/^Robin: runs/)
    as('Tamsin'); expect(JSON.stringify(buildQuestions())).not.toContain('Robin')
  })
  it('russian prompts say {owner}, filled to Robin', () => {
    for (const p of [STORY_PROMPT, MEANING_PROMPT]) { expect(p).not.toContain('Robin'); expect(p).toContain('{owner}') }
    as('Robin'); expect(fillOwner(STORY_PROMPT)).toContain('The learner is Robin,')
    expect(ownerName()).toBe('Robin')
  })
})
