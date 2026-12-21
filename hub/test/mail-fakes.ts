import type { Answers } from '../src/mail/questions.js'
import type { Jev } from '../src/mail/questions.js'
import type { Mail } from '../src/mail/gmail.js'

export const b64url = (s: string) => Buffer.from(s).toString('base64url')

// A Gmail API message resource.
export function gmailMsg(o: { id: string; threadId?: string; from?: string; replyTo?: string; subject?: string; messageId?: string; unsub?: boolean; internalDate?: number; payload?: object; plain?: string }) {
  const headers = [
    { name: 'From', value: o.from ?? 'Ann Lee <ann@client.com>' }, { name: 'To', value: 'owner@example.com' },
    { name: 'Subject', value: o.subject ?? 'Hello' }, { name: 'Date', value: 'Thu, 29 Oct 2026 10:00:00 +0000' },
    { name: 'Message-ID', value: o.messageId ?? `<${o.id}@mail.client.com>` },
    ...(o.replyTo ? [{ name: 'Reply-To', value: o.replyTo }] : []), ...(o.unsub ? [{ name: 'List-Unsubscribe', value: '<mailto:u@x.com>' }] : []),
  ]
  return {
    id: o.id, threadId: o.threadId ?? `ee${o.id}`, internalDate: String(o.internalDate ?? Date.parse('2026-10-29T10:00:00Z')),
    payload: o.payload ?? { mimeType: 'text/plain', headers, body: { data: b64url(o.plain ?? 'Can you send the quote?') } },
    ...(o.payload ? { payload: { ...o.payload, headers } } : {}),
  }
}

export const mailRow = (over: Partial<Mail> = {}): Mail => ({
  id: 'abc123', threadId: 'tabc123', internalDate: Date.parse('2026-10-29T10:00:00Z'), from: 'Ann Lee <ann@client.com>', replyTo: '', to: 'owner@example.com',
  subject: 'Hello', date: 'Thu, 29 Oct 2026 10:00:00 +0000', messageId: '<abc123@mail.client.com>', hasUnsubscribeLink: false, body: 'Can you send the quote?', ...over,
})

export const answers = (p: Partial<Answers['p']> = {}, side: Record<string, number> = { work: 0.5, life: 0.5 }, project: Record<string, number> = { hub: 1 }): Answers => ({
  p: { spam: 0.05, receipt: 0.05, newsletter: 0.05, needsReply: 0.05, important: 0.05, deadline: 0.05, bookAlert: 0.05, aboutProject: 0.05, delivery: 0.05, billDue: 0.05, ...p }, side, project,
})

export const rawFor = (a: Answers) => ({
  ...Object.fromEntries(Object.entries(a.p).map(([k, v]) => [k, { type: 'noul', noul: v }])),
  side: { type: 'choice', probabilities: a.side }, project: { type: 'choice', probabilities: a.project },
})

// Jev stub: decide(mail) -> answers (throw to simulate a TypeSafe failure).
export const fakeJev = (decide: (m: Mail) => Answers): Jev & { asked: Mail[] } => {
  const asked: Mail[] = []
  return { asked, async ask(m) { asked.push(m); const a = decide(m); return { answers: a, raw: rawFor(a), model: 'jev-1.13.0', payload: JSON.stringify({ state: { email: { subject: m.subject } } }) } } }
}

type Call = { method: string; url: string; body: any; auth: string | null }
// Routes Google's token, profile and Gmail endpoints. Never touches the network.
export function fakeGoogle(opts: { email?: string; messages?: Record<string, ReturnType<typeof gmailMsg>>; list?: string[]; refreshError?: string; failOn?: (c: Call) => boolean; threads?: Record<string, { id: string; internalDate: number; labelIds: string[] }[] | 'error'> } = {}) {
  const calls: Call[] = []
  const messages = opts.messages ?? {}
  let list = opts.list ?? Object.keys(messages)
  let n = 0
  const labels: { id: string; name: string }[] = []
  const f = (async (input: any, init: any = {}) => {
    const url = String(input), method = init.method ?? 'GET'
    const body = init.body ? (typeof init.body === 'string' && init.body.startsWith('{') ? JSON.parse(init.body) : Object.fromEntries(new URLSearchParams(String(init.body)))) : null
    const call = { method, url, body, auth: init.headers?.authorization ?? null }
    calls.push(call)
    const json = (o: unknown, status = 200) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json' } })
    if (opts.failOn?.(call)) return json({ error: 'boom' }, 500)
    if (url === 'https://oauth2.googleapis.com/token') {
      if (body.grant_type === 'refresh_token') return opts.refreshError ? json({ error: opts.refreshError }, 400) : json({ access_token: `at${++n}`, expires_in: 3600 })
      return json({ access_token: 'at-first', refresh_token: 'rt-secret', expires_in: 3600 })
    }
    if (url.endsWith('/users/me/profile')) return json({ emailAddress: opts.email ?? 'owner@example.com' })
    const u = new URL(url)
    const path = u.pathname.replace('/gmail/v1/users/me', '')
    if (path === '/messages' && method === 'GET') return json({ messages: list.map((id) => ({ id, threadId: `t${id}` })) })
    const th = /^\/threads\/([^/]+)$/.exec(path)
    if (th) { const t = opts.threads?.[th[1]]; return t === 'error' ? json({ error: 'boom' }, 500) : t ? json({ id: th[1], messages: t.map((x) => ({ ...x, internalDate: String(x.internalDate) })) }) : (() => { const own = Object.values(messages).filter((x: any) => x.threadId === th[1]); return own.length ? json({ id: th[1], messages: own.map((x: any) => ({ id: x.id, internalDate: x.internalDate, labelIds: ['INBOX'] })) }) : json({}, 404) })() } // unset: the known messages on that thread, all still in the inbox
    const m = /^\/messages\/([^/]+)(\/(modify|trash|untrash))?$/.exec(path)
    if (m) return m[3] ? json({ id: m[1] }) : messages[m[1]] ? json(messages[m[1]]) : json({}, 404)
    if (path === '/labels' && method === 'GET') return json({ labels: labels.slice() })
    if (path === '/labels' && method === 'POST') { const l = { id: `L${labels.length + 1}`, name: body.name }; labels.push(l); return json(l) }
    if (path.startsWith('/drafts/') && method === 'GET') return path.endsWith('/gone') ? json({}, 404) : json({ id: path.slice(8) })
    if (path === '/drafts' && method === 'POST') return json({ id: `d${++n}` })
    return json({}, 404)
  }) as typeof fetch
  return { fetch: f, calls, setList: (l: string[]) => { list = l }, labels, messages }
}
