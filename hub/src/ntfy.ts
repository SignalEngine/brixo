// Header values must be ASCII: map the usual typographic chars, drop the rest (emoji, newlines).
export const asciiHeader = (s: string): string =>
  s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[–—]/g, '-').replace(/[^\x20-\x7e]/g, '')

export type NtfyPush = { message: string; audio?: Buffer | null; title?: string; priority?: number; click?: string }

// ntfy push (self-hosted on the tailnet when url+token are set); with audio the clip is the attachment (the phone's MacroDroid plays it). No topic = no-op.
export function createNtfy(o: { topic?: string; url?: string; token?: string; fetch?: typeof fetch }): { push(p: NtfyPush): Promise<void> } {
  const doFetch = o.fetch ?? fetch
  return {
    async push(p) {
      if (!o.topic) return
      const headers: Record<string, string> = { 'X-Title': asciiHeader(p.title ?? 'Life Hub'), 'X-Priority': String(p.priority ?? 4) }
      if (p.click) headers['X-Click'] = p.click
      if (o.token) headers.Authorization = `Bearer ${o.token}`
      if (p.audio) Object.assign(headers, { 'X-Filename': 'lily.ogg', 'X-Message': asciiHeader(p.message), 'X-Actions': 'broadcast, Stop, extras.cmd=stop, clear=true' }) // Stop = ntfy USER_ACTION broadcast for MacroDroid
      const res = await doFetch(`${(o.url || 'https://ntfy.sh').replace(/\/$/, '')}/${o.topic}`, {
        method: p.audio ? 'PUT' : 'POST',
        headers,
        body: p.audio ? new Uint8Array(p.audio) : p.message,
        signal: AbortSignal.timeout(15_000),
      })
      if (!res.ok) throw new Error(`ntfy ${res.status}`)
    },
  }
}

const ALERT_CHARS = 300

// ntfy.sh is a third party, so these alerts say what arrived in her voice and carry none of his data: the chat has the rest.
const NAMED: Record<string, string[]> = {
  'Water': ["Water, {owner}. It won't drink itself.", 'Glass of water time, {owner}.', 'Go on, {owner}. Water.', 'Your water bottle misses you, {owner}.'],
  'Weigh in': ['Morning, {owner}. Scales first.', 'On the scales before breakfast, {owner}.'],
  'Morning focus': ['Time to start something, {owner}.', 'Right {owner}, pick one and go.', "Today's not doing itself, {owner}."],
  'Morning briefing': ['Morning, {owner}. Your day is in the chat.', 'Briefing is ready, {owner}.', 'Morning. Come and see what today looks like.'],
  'Evening update': ["That's your day, {owner}. Have a look.", 'Evening update is in, {owner}.', 'Day done, {owner}. Your update is in the chat.'],
  'Weekly review': ['Your week is written up, {owner}.', 'Weekly review is in. Brave enough, {owner}?'],
  'Mail digest': ['Post is sorted, {owner}.', "I've been through your mail, {owner}."],
  'Gym app': ['Your gym app has gone quiet. Details in the chat.'],
}
// No owner name: the name and its comma are left out ("Water." not "Water, friend.").
const fillNamed = (s: string): string => s.replace(/,? \{owner\}/g, '') // an outside push service never gets the owner's name
export const namedAlert = (name: string, pick: number = Math.random()): string => { const l = NAMED[name]; return l ? fillNamed(l[Math.floor(pick * l.length)]) : name }

export const chatUrl = (appUrl: string): string => new URL('?lily=1', appUrl).href

// A text-only phone alert that opens the app's chat when tapped. Throws when ntfy refuses, for a caller that retries.
export function createAppAlert(ntfy: { push(p: NtfyPush): Promise<void> }, appUrl: string): (text: string, to?: string) => Promise<void> {
  const chat = chatUrl(appUrl)
  // The chat has the whole message, and ntfy limits a message to 4096 bytes.
  // `to` = another page of the app, e.g. '?tile=engineer&job=3'.
  return (text, to) => ntfy.push({ message: text.length > ALERT_CHARS ? `${text.slice(0, ALERT_CHARS - 1)}…` : text, click: to ? new URL(to, appUrl).href : chat })
}
