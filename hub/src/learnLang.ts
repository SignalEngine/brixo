// "Learn languages": the one table of languages, and which one is on. A new language is a new row (docs/LANGUAGE.md).
import type { DatabaseSync } from 'node:sqlite'

export type Lang = {
  code: string; name: string; spoken: string
  stt: string; azure: string | null // Deepgram code; Azure locale, null = no pronunciation score
  script: 'Latin' | 'Cyrillic' | 'Greek' | 'Devanagari' | 'Hangul'; letters: boolean
  neg: string[] // one-word negations: one added or dropped flips the meaning
  hello: { word: string; sounds: string } // shown while the lessons are made; not a card
}

const row = (code: string, name: string, azure: string | null, neg: string, word: string, sounds: string, o: Partial<Pick<Lang, 'stt' | 'script' | 'letters'>> = {}): Lang =>
  ({ code, name, spoken: name.replace(/ \(.*/, ''), stt: code, azure, script: 'Latin', letters: false, neg: neg.split(' '), hello: { word, sounds }, ...o })
const cyr = { script: 'Cyrillic', letters: true } as const

export const LANGS: Lang[] = [
  row('bg', 'Bulgarian', null, 'не няма нито никога никой никъде нямам недей', 'Здравейте', 'zdra-VAY-teh', cyr),
  row('hr', 'Croatian', null, 'ne nije nisam nema ni nikad nikada nitko nigdje nemam nisi nisu neću nemoj', 'Dobar dan', 'DOB-ar dahn'),
  row('cs', 'Czech', null, 'ne není nejsem nemám ani nikdy nikdo nikde nic nemá', 'Dobrý den', 'DOB-ree den'),
  row('da', 'Danish', 'da-DK', 'ikke nej ingen aldrig intet', 'Hej', 'HI'),
  row('nl', 'Dutch', 'nl-NL', 'niet geen nee niemand nergens nooit niets', 'Hallo', 'HAH-loh'),
  row('fi', 'Finnish', 'fi-FI', 'ei en et emme ette eivät älä eikä älkää', 'Hei', 'HAY'),
  row('fr', 'French', 'fr-FR', 'pas non jamais rien', 'Bonjour', 'bon-ZHOOR'),
  row('de', 'German', 'de-DE', 'nicht kein keine keinen nein nie keinem keiner nichts niemals', 'Hallo', 'HAH-loh'),
  row('el', 'Greek', null, 'δεν δε όχι μην μη ούτε', 'Γεια σας', 'YAH sahs', { script: 'Greek', letters: true }),
  row('hi', 'Hindi', 'hi-IN', 'नहीं मत', 'नमस्ते', 'nuh-muh-STAY', { script: 'Devanagari', letters: true }),
  row('hu', 'Hungarian', null, 'nem ne nincs sem nincsenek semmi soha', 'Jó napot', 'YOH NOP-ot'),
  row('id', 'Indonesian', null, 'tidak bukan jangan tak belum nggak gak', 'Halo', 'HAH-loh'),
  row('it', 'Italian', 'it-IT', 'non no mai niente nessuno nulla', 'Buongiorno', 'bwon-JOR-noh'),
  row('ko', 'Korean', 'ko-KR', '안 못 아니요 아니 재미없어요 아뇨 아니에요 아닙니다 없어요 없습니다 않아요 않습니다', '안녕하세요', 'an-nyong-ha-SEH-yo', { script: 'Hangul', letters: true }),
  row('nb', 'Norwegian', 'nb-NO', 'ikke nei ingen aldri ingenting', 'Hei', 'HAY', { stt: 'no' }),
  row('pl', 'Polish', 'pl-PL', 'nie ani nigdy nic nikt', 'Dzień dobry', 'jen DOB-rih'),
  row('pt-BR', 'Portuguese (Brazil)', 'pt-BR', 'não nunca nem nada ninguém', 'Olá', 'oh-LAH'),
  row('pt-PT', 'Portuguese (Portugal)', 'pt-PT', 'não nunca nem nada ninguém', 'Olá', 'oh-LAH'),
  row('ro', 'Romanian', null, 'nu nici n-am n-ai n-are n-avem n-au nu-i nimic niciodată', 'Bună ziua', 'BOO-nuh ZEE-wah'),
  row('ru', 'Russian', 'ru-RU', 'не нет ни', 'Здравствуйте', 'ZDRAST-vooy-tyeh', cyr),
  row('sk', 'Slovak', null, 'nie nemám ani nikdy nikto nič nemá', 'Dobrý deň', 'DOB-ree dyen'),
  row('es-419', 'Spanish (Latin America)', 'es-MX', 'no nunca nada ni nadie tampoco', 'Hola', 'OH-lah'),
  row('es-ES', 'Spanish (Spain)', 'es-ES', 'no nunca nada ni nadie tampoco', 'Hola', 'OH-lah', { stt: 'es' }),
  row('sv', 'Swedish', 'sv-SE', 'inte nej ingen aldrig inget inga', 'Hej', 'HAY'),
  row('tr', 'Turkish', null, 'değil hayır yok', 'Merhaba', 'MEHR-hah-bah'),
  row('uk', 'Ukrainian', null, 'не ні немає нема ніколи', 'Добрий день', 'DOB-rih den', cyr),
  row('vi', 'Vietnamese', 'vi-VN', 'không chưa đừng', 'Xin chào', 'SIN CHOW'),
]

/** The signs of each made language with letter cards, in teaching order: code, never model output. Russian has its bundled deck. */
export const ALPHABETS: Record<string, string> = {
  bg: 'Аа Бб Вв Гг Дд Ее Жж Зз Ии Йй Кк Лл Мм Нн Оо Пп Рр Сс Тт Уу Фф Хх Цц Чч Шш Щщ Ъъ Ьь Юю Яя',
  el: 'Αα Ββ Γγ Δδ Εε Ζζ Ηη Θθ Ιι Κκ Λλ Μμ Νν Ξξ Οο Ππ Ρρ Σσς Ττ Υυ Φφ Χχ Ψψ Ωω',
  uk: 'Аа Бб Вв Гг Ґґ Дд Ее Єє Жж Зз Ии Іі Її Йй Кк Лл Мм Нн Оо Пп Рр Сс Тт Уу Фф Хх Цц Чч Шш Щщ Ьь Юю Яя',
  hi: 'अ आ इ ई उ ऊ ऋ ए ऐ ओ औ क ख ग घ च छ ज झ ट ठ ड ढ ण त थ द ध न प फ ब भ म य र ल व श ष स ह', // ङ ञ almost never stand alone in a word
  ko: 'ㄱ ㄴ ㄷ ㄹ ㅁ ㅂ ㅅ ㅇ ㅈ ㅊ ㅋ ㅌ ㅍ ㅎ ㅏ ㅑ ㅓ ㅕ ㅗ ㅛ ㅜ ㅠ ㅡ ㅣ',
}
export const letterCount = (code: string): number => ALPHABETS[code]?.split(' ').length ?? 0

/** Every letter of the text is from the language's own script. */
export const inScript = (text: string, L: Lang): boolean => { const own = new RegExp(`\\p{Script=${L.script}}`, 'u'); return [...text].every((c) => !/\p{L}/u.test(c) || own.test(c)) }

export const langByCode = (code: string): Lang | undefined => LANGS.find((l) => l.code === code)
const RU = langByCode('ru')!

// One Hub = one language at a time. Russian until told otherwise, so an existing learner and the Russian tests need no call.
let on = RU, none = false
/** null = nobody picked a language yet: the rules stay Russian's, the name does not. */
export const setLang = (code: string | null): void => { on = (code && langByCode(code)) || RU; none = code === null }
/** For a line that must read well with no language picked: "the Spanish drill", "the language drill". */
export const spokenName = (): string => (none ? 'language' : on.spoken)
export const lang = (): Lang => on
/** A card key in the current language: Russian keys keep their old form. */
export const cardKey = (rest: string): string => (on === RU ? rest : `${on.code}:${rest}`)

/** The setting; else Russian for someone who already started a card (nothing is written); else none. */
export function currentLang(db: DatabaseSync): Lang | null {
  const set = db.prepare("SELECT value FROM settings WHERE key = 'learn_language'").get() as { value: string } | undefined
  const l = set && langByCode(set.value)
  if (l) return l
  return db.prepare('SELECT 1 FROM ru_cards WHERE introduced_day IS NOT NULL LIMIT 1').get() ? RU : null
}
