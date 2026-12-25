// The assistant's spoken names: Jarvis (hey_jarvis model) and Brixo (brixo_v2, 2026-11-30). Every name matcher builds from this.
export const NAME = '(?:jarvis|brixo)'
// The name as speech-to-text writes it when it mishears it ("brexit", "brick so", "break, sir"; his 60 Teach clips and 145 wakes, 2026-12-25).
// Only for "was the name said at all?" after a wake: loose on purpose, a wrong yes is what Brixo did before the check.
const SOUNDS = new RegExp(String.raw`\b(?:${NAME}|br[ei]x\w*|br(?:ick|eak)s?[\s,.-]*(?:so|sir|side|site|out)\b)`, 'i')
export const soundsLikeName = (text: string): boolean => SOUNDS.test(text)
// Session names and job folders Hub generates: new ones are brixo-, ones from before 2026-12-01 are lily-. Every reader takes both.
export const SESSION_PREFIX = '(?:lily|brixo)-'
// A generated job folder (slug-less start): prefix + London stamp. Exact shape, so a real project called brixo-arm stays his own work.
export const JOB_FOLDER = new RegExp(String.raw`^${SESSION_PREFIX}\d{8}-\d{4}(-\d+)?$`)
