// App shell only. /api is never cached: a stale Today screen would lie about the running block.
const SHELL = 'hub-shell-v3'
const FILES = ['/', '/manifest.webmanifest', '/icon-192.png', '/icon-512.png', '/fonts/figtree-latin.woff2', '/fonts/rubik-latin.woff2']

// False for requests the worker must leave alone: other methods/origins, /api, and the desk face and pairing pages (?desk=1, ?token=, ?hand=1).
function intercept(url, origin, method) {
  if (method !== 'GET' || url.origin !== origin || url.pathname.startsWith('/api')) return false
  return !(url.searchParams.get('desk') === '1' || url.searchParams.get('token') || url.searchParams.get('hand') === '1')
}

self.addEventListener('install', (e) => {
  // The hashed JS/CSS were fetched before this worker existed, so pull them from the page itself.
  e.waitUntil(caches.open(SHELL).then(async (c) => {
    const html = await (await fetch('/')).text()
    const assets = [...new Set(html.match(/\/assets\/[^"']+/g) ?? [])]
    await c.addAll([...FILES, ...assets])
  }).then(() => self.skipWaiting()))
})

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL).map((k) => caches.delete(k)))).then(() => self.clients.claim()))
})

self.addEventListener('fetch', (e) => {
  if (!intercept(new URL(e.request.url), location.origin, e.request.method)) return
  // Network first so a new build shows up; the cache only answers when offline.
  e.respondWith(
    fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(SHELL).then((c) => c.put(e.request, copy)) }
      return res
    }).catch(() => caches.match(e.request).then((r) => r ?? caches.match('/'))),
  )
})
