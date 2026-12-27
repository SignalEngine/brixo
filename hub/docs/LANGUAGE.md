# Add a language

**Learn languages** (the `language` extra) already teaches the languages in one table. The owner picks one in the Hub app, or you run `hub learn "<language>"`. `hub learn` alone lists them.

This page is for a language that is not in the list. It is one new row.

## The row

Add it to `LANGS` in `hub/src/learnLang.ts`.

| Field | What it is |
|---|---|
| `code` | The language code, for example `et`. Card keys start with it, so never change it later. |
| `name` | The name in the list. |
| `spoken` | The plain name for speech. The text before a bracket in `name`. |
| `stt` | The Deepgram language code. Check that the model in use supports it. |
| `azure` | The Azure Speech locale for pronunciation scores, or `null` for no score. |
| `script` | The alphabet. A new one also goes in the `Lang` type. |
| `letters` | `true` for a new alphabet. Then add its signs to `ALPHABETS` in `hub/src/learnLang.ts` (one entry per card, separated by spaces). |
| `neg` | The one-word negations. One added or dropped changes the meaning. |
| `hello` | A greeting and how it sounds in English letters. It shows while the lessons are made. |

Languages written right to left, or without spaces between words, do not work yet. The text matching and the page layout need code first.

## Check it

1. `cd hub && npm test`
2. Make sure your voice (`ELEVENLABS_VOICE_ID`) can speak it. The Hub tests this itself and gives text-only lessons when it cannot.
3. Pick the language in the Hub app. Introduce one card and say the word.

Russian is different: its cards ship in `hub/russian/` and no AI writes them. Credits are in `hub/russian/CREDITS.md`.
