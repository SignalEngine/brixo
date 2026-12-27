// Chat practice (plan ru-chat-mode-2026-11-29): short scripted talks made only of cards he has met.
import type { DatabaseSync } from 'node:sqlite'
import { lang } from './learnLang.js'
import { learnSetting } from './learnMake.js'
import { soundsOf } from './russian.js'

export type ChatScript = { name: string; lines: { who: 'them' | 'you'; key: string }[] }
const them = (key: string) => ({ who: 'them' as const, key })
const you = (key: string) => ({ who: 'you' as const, key })

// To add a script: one entry here, card keys from hub/russian/deck.tsv. It shows once every card in it is introduced.
export const CHAT_SCRIPTS: ChatScript[] = [
  { name: 'Hi, how are you', lines: [them('p:0001'), you('p:0001'), them('p:0006'), you('p:0008'), you('p:0010'), them('p:0009')] },
  { name: "How's life", lines: [them('p:0003'), you('p:0003'), them('p:0007'), you('p:0009'), you('p:0010'), them('p:0008')] },
  { name: 'Long time', lines: [them('p:0011'), you('p:0011'), them('p:0006'), you('p:0008'), you('p:0010'), them('p:0009')] },
]

type Row = { id: number; ru: string; en: string; say: string; sounds: string | null }

/** The scripts he can play now: every card exists, is introduced and is not hidden. Reads only. */
export function chatScripts(db: DatabaseSync, has: (say: string) => boolean, scripts: ChatScript[] = lang().code === 'ru' ? CHAT_SCRIPTS : learnSetting<ChatScript[]>(db, 'learn_chats') ?? []) {
  const card = db.prepare('SELECT id, ru, en, say, sounds FROM ru_cards WHERE key = ? AND introduced_day IS NOT NULL AND suspended = 0')
  return scripts.flatMap((s) => {
    const lines = s.lines.flatMap((l) => {
      const c = card.get(l.key) as Row | undefined
      return c ? [{ who: l.who, id: c.id, ru: c.ru, en: c.en, sounds: soundsOf(c), audio: has(c.say) }] : []
    })
    return lines.length === s.lines.length ? [{ name: s.name, lines }] : []
  })
}
