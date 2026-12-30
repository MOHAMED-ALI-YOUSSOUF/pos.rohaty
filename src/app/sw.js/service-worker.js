/**
 * Service Worker de Rohaty POS, servi sur /sw.js.
 *
 * Règle de sécurité : seuls la page hors ligne et ses fichiers statiques sont
 * mis en cache. Jamais une page de la caisse, ni une réponse de Supabase : les
 * données d'un restaurant vivent uniquement dans la base locale (lib/offline),
 * effacée à la déconnexion.
 */
const VERSION = '__APP_VERSION__'
const CACHE_PREFIX = 'rohaty-pos-'
const CACHE = CACHE_PREFIX + VERSION
const OFFLINE_PAGE = '/offline'

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const page = await fetch(OFFLINE_PAGE, { cache: 'no-store' })
    if (!page.ok) throw new Error(`Page hors ligne indisponible (${page.status})`)
    const html = await page.clone().text()
    const assets = new Set(html.match(/\/_next\/static\/[^"'\\\s<>)]+/g))

    const cache = await caches.open(CACHE)
    await cache.addAll([...assets])
    await cache.put(OFFLINE_PAGE, page)
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys()
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE)
      .map((name) => caches.delete(name)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  // Supabase, imprimantes, envois de données : le Service Worker n'y touche pas.
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(() => caches.match(OFFLINE_PAGE)))
  } else if (url.pathname.startsWith('/_next/static/')) {
    event.respondWith(caches.match(request).then((cached) => cached ?? fetchAndKeep(event)))
  }
})

/** Fichiers chargés à la demande, absents de la page hors ligne : l'impression, par exemple. */
async function fetchAndKeep(event) {
  const response = await fetch(event.request)
  if (response.ok) {
    const copy = response.clone()
    event.waitUntil(caches.open(CACHE).then((cache) => cache.put(event.request, copy)).catch(() => {}))
  }
  return response
}

/**
 * Une nouvelle version attend toujours. Si la page qui l'interroge vient déjà de
 * cette version, elle s'active sans bruit ; sinon la caisse propose la mise à
 * jour, que le vendeur accepte entre deux ventes.
 */
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'page-version') return
  if (event.data.version === VERSION) self.skipWaiting()
  else event.source.postMessage({ type: 'update-available' })
})
