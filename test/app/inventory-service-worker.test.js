const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function worker() {
  const listeners = new Map();
  const requested = [];
  const cached = new Map();
  let offline = false;
  let fallback = false;
  const context = {
    self: { location: { origin: 'https://papeleria.test' }, addEventListener: (type, callback) => listeners.set(type, callback), skipWaiting() {}, clients: { claim() {} } },
    URL,
    caches: { async open() { return { async put(key, response) { cached.set(typeof key === 'string' ? key : key.url, response); }, async match(key, options) {
      if (key.mode === 'cors' && !options?.ignoreVary) return undefined;
      return cached.get(typeof key === 'string' ? key : new URL(key.url).pathname);
    } }; } },
    async fetch(key) {
      requested.push(typeof key === 'string' ? key : key.url);
      if (offline) throw new Error('Network unavailable');
      const url = new URL(typeof key === 'string' ? key : key.url, context.self.location.origin);
      const type = fallback ? 'text/html' : url.pathname.endsWith('.js') ? 'application/javascript' : url.pathname.endsWith('.woff2') ? 'font/woff2' : 'text/html';
      return { ok: true, headers: { get() { return type; } }, clone() { return this; }, body: 'static shell' };
    },
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../../frontend/public/inventory-sw.js'), 'utf8'), context);
  return { listeners, requested, cached, disconnect() { offline = true; }, spaFallback() { fallback = true; } };
}

test('inventory service worker excludes authenticated APIs, foreign hosts and non-static resources', async () => {
  const state = worker();
  let ready;
  state.listeners.get('message')({ data: { type: 'PREPARE_INVENTORY', assets: ['/assets/app-123.js', '/assets/font.woff2', '/api/inventario/1/resumen', 'https://other.test/assets/private.js', '/uploads/producto.jpg'] }, waitUntil(value) { ready = value; } });
  await ready;
  assert.deepEqual(state.requested.sort(), ['/inventario', '/assets/app-123.js', '/assets/font.woff2'].sort());
  for (const url of ['https://papeleria.test/api/inventario', 'https://papeleria.test/api/inventario/fotografias/1/archivo', 'https://other.test/assets/app.js']) {
    let intercepted = false;
    state.listeners.get('fetch')({ request: { method: 'GET', url, mode: 'cors' }, respondWith() { intercepted = true; } });
    assert.equal(intercepted, false, url);
  }
});

test('inventory service worker restores only prepared shell and static assets after connection loss', async () => {
  const state = worker();
  let prepared;
  state.listeners.get('message')({ data: { type: 'PREPARE_INVENTORY', assets: ['/assets/app-123.js'] }, waitUntil(value) { prepared = value; } });
  await prepared;
  state.disconnect();
  let response;
  state.listeners.get('fetch')({ request: { method: 'GET', url: 'https://papeleria.test/inventario', mode: 'navigate' }, respondWith(value) { response = value; } });
  assert.equal((await response).body, 'static shell');
  state.listeners.get('fetch')({ request: { method: 'GET', url: 'https://papeleria.test/assets/app-123.js', mode: 'cors' }, respondWith(value) { response = value; } });
  assert.equal((await response).body, 'static shell');
});

test('inventory service worker never saves a SPA HTML fallback as an executable JavaScript asset', async () => {
  const state = worker();
  state.spaFallback();
  let prepared;
  state.listeners.get('message')({ data: { type: 'PREPARE_INVENTORY', assets: ['/assets/removed-app.js'] }, waitUntil(value) { prepared = value; } });
  await prepared;
  assert.equal(state.cached.has('/inventario'), true);
  assert.equal(state.cached.has('/assets/removed-app.js'), false);
});
