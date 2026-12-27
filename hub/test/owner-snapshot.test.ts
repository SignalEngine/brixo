// Path C 2a: with the owner "Robin", the model text is byte-identical to 06e8f9de.
// UPDATE_OWNER_SNAPSHOT=1 rewrites the fixture, in the same form the test compares.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import * as ai from '../src/ai.js'
import { filterSpans } from '../src/features.js'
import { LAPTOP_TEXT } from '../src/laptop.js'
import * as cookResearch from '../src/cookResearch.js'
import { COMMENT_PROMPT } from '../src/bubbles.js'
import { RECIPE_PROMPT } from '../src/cooking.js'
import { MOOD_BANK } from '../src/moodBank.js'
import { IDEA_PROMPT } from '../src/morning.js'
import * as mood from '../src/voiceMood.js'

const AI = [
  'mealProps', 'actionsSchema', 'GROCERY_ADVICE_PROMPT', 'DIGEST_PROMPT', 'LILY_VOICE', 'MEETING_PROMPT', 'DATE_PROMPT', 'ANSWER_PROMPT', 'ART_STYLE_PROMPT',
  'CHARACTER_LOOK_PROMPT', 'GAME_QUESTS_PROMPT', 'SEASON_INTRO_PROMPT', 'CHAPTER_BRIEF_PROMPT', 'COMIC_TAGS_PROMPT', 'COMIC_PLACES_PROMPT',
  'COMIC_STORYBOARD_PROMPT', 'ART_FEEDBACK_PROMPT', 'PANEL_CHECK_PROMPT', 'OBJECT_PROMPT', 'LABEL_PROMPT', 'LOOK_PROMPT', 'STORY_PROMPT',
  'RECAP_SOURCES_PROMPT', 'RECAPS_FROM_PAGES_PROMPT', 'WEB_RECAP_PROMPT', 'WEB_PROMPT', 'UNDERSTAND_PROMPT', 'REVIEW_PROMPT', 'DRAFT_PROMPT',
  'DOC_PROMPT', 'PHOTO_PROMPT', 'BREAKDOWN_PROMPT', 'NAME_SESSION_PROMPT', 'LILY_TAGS', 'LILY_MEDICAL', 'SPEAK_PROMPT', 'TALK_PROMPT', 'LINE_PROMPT',
] as const
const COOK = ['FOOD_PROMPT', 'COOK_ASK_PROMPT', 'COOK_RESEARCH_PROMPT', 'MISSING_ASK_PROMPT', 'MISSING_ADAPT_PROMPT'] as const

// The one normal form, used to write the fixture and to compare with it.
// Feature spans {?id}...{/id} are filtered with every feature on (env {}), the same as an install that sets nothing.
const text = (v: unknown): string => filterSpans(typeof v === 'string' ? v : JSON.stringify(v), {}).replaceAll('{owner}', 'Robin')

const all: Record<string, unknown> = {
  ...Object.fromEntries(AI.map((n) => [n, (ai as Record<string, unknown>)[n]])),
  ...Object.fromEntries(COOK.map((n) => [n, cookResearch[n]])),
  ...Object.fromEntries(Object.entries(LAPTOP_TEXT).map(([k, v]) => [`laptop.${k}`, v])),
  COMMENT_PROMPT, RECIPE_PROMPT, IDEA_PROMPT, MOOD_BANK,
  MOOD_VOICE: mood.MOOD_VOICE, MOOD_TIMING: mood.MOOD_TIMING, MOOD_FLOOR: mood.MOOD_FLOOR,
  ...Object.fromEntries((['cheeky', 'grumpy', 'rude'] as const).map((m) =>
    [`moodPrompt.${m}`, mood.moodPrompt(m, { liked: ['liked line'], banned: ['banned line'], recent: ['recent line'] }, () => 0)])),
}

const FIXTURE = fileURLToPath(new URL('./fixtures/owner-snapshot.json', import.meta.url))

describe('owner snapshot', () => {
  if (process.env.UPDATE_OWNER_SNAPSHOT === '1') {
    writeFileSync(FIXTURE, JSON.stringify(Object.fromEntries(Object.entries(all).map(([k, v]) => [k, text(v)])), null, 2) + '\n')
  }
  const want = existsSync(FIXTURE) ? JSON.parse(readFileSync(FIXTURE, 'utf8')) as Record<string, string> : {}
  it('covers the same names as the fixture', () => { expect(Object.keys(all).sort()).toEqual(Object.keys(want).sort()) })
  for (const [k, v] of Object.entries(all)) {
    it(k, () => {
      expect(v).toBeDefined()
      expect(text(v)).toBe(want[k])
    })
  }
})
