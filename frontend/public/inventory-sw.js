/* Cache only static application files. Authenticated inventory data has its own per-user store. */
const CACHE = 'inventory-shell-v1'
function cacheable(url, response) {
  if (!response.ok) return false
  const type = response.headers.get('Content-Type') || ''
  if (url.pathname === '/inventario') return type.includes('text/html')
  if (url.pathname.endsWith('.js')) return /javascript/.test(type)
  if (url.pathname.endsWith('.css')) return type.includes('text/css')
  return /font|octet-stream/.test(type)
}
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'PREPARE_INVENTORY') return
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE)
    const urls = ['/inventario', ...(event.data.assets || [])].filter((value) => {
      const url = new URL(value, self.location.origin)
      return url.origin === self.location.origin && (url.pathname === '/inventario' || /^\/assets\/[^/]+\.(js|css|woff2?|ttf)$/.test(url.pathname))
    })
    await Promise.allSettled(urls.map(async (url) => {
      const response = await fetch(url, { cache: 'reload' })
      if (cacheable(new URL(url, self.location.origin), response)) await cache.put(url, response)
    }))
  })())
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (event.request.method !== 'GET' || url.origin !== self.location.origin) return
  const navigation = event.request.mode === 'navigate' && url.pathname === '/inventario'
  const asset = /^\/assets\/[^/]+\.(js|css|woff2?|ttf)$/.test(url.pathname)
  if (!navigation && !asset) return
  event.respondWith((async () => {
    const cache = await caches.open(CACHE)
    try {
      const response = await fetch(event.request)
      if (cacheable(url, response)) await cache.put(navigation ? '/inventario' : event.request, response.clone())
      return response
    } catch (error) {
      // Module requests can carry Origin while their prefetch does not. Built static assets have identical contents.
      const cached = await cache.match(navigation ? '/inventario' : event.request, { ignoreVary: asset })
      if (cached) return cached
      throw error
    }
  })())
})
