export async function prepareInventoryOffline() {
  if (!('serviceWorker' in navigator) || !window.isSecureContext || import.meta.env.DEV) return false
  try {
    const registration = await navigator.serviceWorker.register('/inventory-sw.js', { scope: '/' })
    await navigator.serviceWorker.ready
    const resources = [...document.querySelectorAll('script[src], link[rel="stylesheet"][href]')].map((node) => node.src || node.href)
    for (const resource of performance.getEntriesByType('resource')) resources.push(resource.name)
    const assets = [...new Set(resources)].filter((value) => {
      const url = new URL(value, location.origin)
      return url.origin === location.origin && /\.(js|css|woff2?|ttf)(\?|$)/.test(url.pathname)
    })
    const worker = registration.active || registration.waiting || registration.installing
    worker?.postMessage({ type: 'PREPARE_INVENTORY', assets })
    return true
  } catch { return false }
}
