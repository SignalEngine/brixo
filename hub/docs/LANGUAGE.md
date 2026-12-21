# Practice another language

Russian is the only ready-made set. Another language needs code edits. An AI agent can make them. This page tells it where to look.

The language extra is `language`. Turn it on with `hub config set HUB_FEATURES language` (add the other extras you use to the list).

## What to change

1. **The deck.** `hub/russian/deck.tsv` is read once, when the database has no cards. After that the cards live in the `ru_cards` table. To start over, use a new database or clear that table.
   - Each row has seven tab-separated columns: `key`, `kind` (`letter`, `word` or `phrase`), `pos` (order number), `en` (the English side), `ru` (the practice-language side, with stress marks), `note`, `source`.
   - Lines that start with `#` are comments. The first line credits the sources.
2. **The side files** in `hub/russian/`: `letters.tsv` (alphabet cards), `phrases.tsv`, `overrides.tsv` (stress choices), `stress-traps.tsv` and `nouns.tsv`. Replace each with the same columns for the new language, or remove what the language does not need.
3. **Speech to text.** `src/russianDrill.ts` and `src/voice.ts` ask Deepgram for `language=ru`. Change the code. Check that Deepgram supports the new language with the model in use. `RUSSIAN_STT_MODEL` sets the model.
4. **Pronunciation scores.** `src/ruScore.ts` asks Azure for `language=ru-RU`. Change the locale. Azure must support pronunciation scores for it. This is optional: practice works without Azure.
5. **Text matching.** `src/russian.ts` keeps only the letters `а-я`, folds `ё` to `е`, and handles the stress mark. Another script needs its own rules there.
6. **Prompts and story cards.** `src/russianStories.ts`, `src/russianChat.ts` and `src/ai.ts` name Russian and the Cyrillic alphabet in their prompts. Rewrite them.
7. **Chat scripts.** `CHAT_SCRIPTS` in `src/russianChat.ts` use card keys from `deck.tsv`. Keep the keys or change the scripts.
8. **Voice.** Spoken answers go through ElevenLabs. Pick a voice and model that speak the new language (`ELEVENLABS_VOICE_ID`).
9. **Credits.** Update `hub/russian/CREDITS.md` and `THIRD-PARTY-NOTICES.md` with the new data sources and their licences.

## Find every place that assumes Russian

This list was found when this page was written. Run the command again before you start, because the code may have changed.

```
rg -n "ru-RU|russian|Russian" hub/src --type ts -l
```

Files at that time: `russian.ts`, `russianApi.ts`, `russianChat.ts`, `russianClips.ts`, `russianDrill.ts`, `russianNudge.ts`, `russianStories.ts`, `ruScore.ts`, `voice.ts`, `ai.ts`, `api.ts`, `bot.ts`, `conversation.ts`, `db.ts`, `deskApi.ts`, `deskCards.ts`, `features.ts`, `laptop.ts`, `moodBank.ts`, `server.ts` (all under `hub/src/`).

The web app and the phone app also show the word "Russian". Search them too: `rg -n "ru-RU|Russian" hub/web/src desk-app/app/src`.

## Check your work

Run the Hub tests: `cd hub && npm test`. Then open the practice page, introduce one card, and say the word. If the speech check gives no score, look at the Deepgram and Azure rows in `hub doctor`.
