import type { Store } from '../store.js'

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me'
const ID = /^[0-9a-f]{6,32}$/

export const validId = (id: string) => ID.test(id)
const need = (id: string) => { if (!validId(id)) throw new Error('bad gmail id'); return id }

export interface Mail {
  id: string; threadId: string; internalDate: number
  from: string; replyTo: string; to: string; subject: string; date: string; messageId: string
  hasUnsubscribeLink: boolean; body: string
  invite?: boolean // has a text/calendar part: a meeting invite, whose time lives in the .ics, not the body
}

type Part = { mimeType?: string; headers?: { name: string; value: string }[]; body?: { data?: string }; parts?: Part[] }

const b64 = (s: string) => Buffer.from(s, 'base64url').toString('utf8')
// Keeps line breaks (the in-Hub reader shows them); collapses other runs of spaces and 3+ blank lines.
const text = (s: string) => s.replace(/\r/g, '').replace(/[^\S\n]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
const stripHtml = (h: string) => text(h.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/\n/g, ' ').replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n').replace(/<[^>]*>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&'))

// First text/plain part (depth-first), else the first text/html part with tags stripped.
const hasPart = (p: Part, type: string): boolean => p.mimeType === type || (p.parts ?? []).some((c) => hasPart(c, type))

export function extractBody(payload: Part, max = 3000): string {
  const find = (p: Part, type: string): string | null => {
    if (p.mimeType === type && p.body?.data) return b64(p.body.data)
    for (const c of p.parts ?? []) { const r = find(c, type); if (r) return r }
    return null
  }
  const plain = find(payload, 'text/plain')
  const html = plain === null || !text(plain) ? find(payload, 'text/html') : null
  return (html !== null ? stripHtml(html) : text(plain ?? '')).slice(0, max)
}

export function createGmail(store: Store, token: (force?: boolean) => Promise<string>, doFetch: typeof fetch = fetch) {
  // One retry after a 401 with a freshly minted token.
  async function req(path: string, init: RequestInit = {}): Promise<any> {
    for (let attempt = 0; ; attempt++) {
      const res = await doFetch(`${BASE}${path}`, { ...init, headers: { ...(init.body ? { 'content-type': 'application/json' } : {}), authorization: `Bearer ${await token(attempt > 0)}` } })
      if (res.status === 401 && attempt === 0) continue
      if (!res.ok) throw Object.assign(new Error(`gmail ${init.method ?? 'GET'} ${path.split('?')[0]} ${res.status}`), { status: res.status })
      return res.status === 204 ? null : res.json().catch(() => null)
    }
  }
  const post = (path: string, body?: unknown) => req(path, { method: 'POST', body: JSON.stringify(body ?? {}) })

  return {
    async listInbox(q: string, max: number): Promise<string[]> {
      const j = await req(`/messages?${new URLSearchParams({ q, maxResults: String(max) })}`)
      return ((j?.messages ?? []) as { id: string }[]).map((m) => m.id).filter(validId)
    },

    // Headers only: who wrote what, when, and where each message sits (SENT, INBOX).
    async getThread(threadId: string): Promise<{ id: string; internalDate: number; labelIds: string[] }[]> {
      const j = await req(`/threads/${need(threadId)}?${new URLSearchParams({ format: 'metadata', metadataHeaders: 'From' })}`)
      return ((j?.messages ?? []) as { id: string; internalDate?: string; labelIds?: string[] }[]).map((m) => ({ id: m.id, internalDate: Number(m.internalDate) || 0, labelIds: m.labelIds ?? [] }))
    },

    async getMessage(id: string, maxBody = 3000): Promise<Mail> {
      const j = await req(`/messages/${need(id)}?format=full`)
      const h = (n: string) => (j.payload?.headers as { name: string; value: string }[] | undefined)?.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value ?? ''
      return {
        id: j.id, threadId: j.threadId, internalDate: Number(j.internalDate) || 0,
        from: h('From'), replyTo: h('Reply-To'), to: h('To'), subject: h('Subject'), date: h('Date'), messageId: h('Message-ID'),
        hasUnsubscribeLink: !!h('List-Unsubscribe'), body: extractBody(j.payload ?? {}, maxBody), invite: hasPart(j.payload ?? {}, 'text/calendar'),
      }
    },

    // name -> label id. Creates the missing ones; ids are cached in settings.
    async ensureLabels(names: string[]): Promise<Record<string, string>> {
      const cache: Record<string, string> = JSON.parse(store.getSetting('mail_label_ids', '{}'))
      if (names.every((n) => cache[n])) return cache
      const have = ((await req('/labels'))?.labels ?? []) as { id: string; name: string }[]
      for (const n of names) {
        if (cache[n]) continue
        cache[n] = have.find((l) => l.name.toLowerCase() === n.toLowerCase())?.id ?? (await post('/labels', { name: n, labelListVisibility: 'labelShow', messageListVisibility: 'show' })).id
      }
      store.setSetting('mail_label_ids', JSON.stringify(cache))
      return cache
    },

    // A cached label id can go stale (label deleted in Gmail): forget the cache so ensureLabels rebuilds it.
    resetLabels: () => store.setSetting('mail_label_ids', '{}'),
    modify: async (id: string, add: string[], remove: string[]) => post(`/messages/${need(id)}/modify`, { addLabelIds: add, removeLabelIds: remove }),
    trash: async (id: string) => post(`/messages/${need(id)}/trash`),
    untrash: async (id: string) => post(`/messages/${need(id)}/untrash`),
    // False once Robin deleted or sent it. Any other failure throws, so a Gmail hiccup can't make a second draft.
    async draftExists(id: string): Promise<boolean> {
      try { await req(`/drafts/${encodeURIComponent(id)}?format=minimal`); return true }
      catch (e) { if ((e as { status?: number }).status === 404) return false; throw e }
    },
    async createDraft(threadId: string, raw: string): Promise<string> {
      return (await post('/drafts', { message: { threadId: need(threadId), raw } })).id
    },
  }
}
export type Gmail = ReturnType<typeof createGmail>
