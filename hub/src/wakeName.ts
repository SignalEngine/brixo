// The assistant's spoken names: Jarvis (hey_jarvis model) and Brixo (brixo_v2, 2026-11-30). Every name matcher builds from this.
export const NAME = '(?:jarvis|brixo)'
// Session names and job folders Hub generates: new ones are brixo-, ones from before 2026-12-01 are lily-. Every reader takes both.
export const SESSION_PREFIX = '(?:lily|brixo)-'
// A generated job folder (slug-less start): prefix + London stamp. Exact shape, so a real project called brixo-arm stays his own work.
export const JOB_FOLDER = new RegExp(String.raw`^${SESSION_PREFIX}\d{8}-\d{4}(-\d+)?$`)
