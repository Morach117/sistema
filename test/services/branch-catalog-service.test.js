const test = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { createBranchCatalogService, createSqlBranchCatalogStore, sanitizeEntries } = require('../../services/branch-catalog-service');
const { generateCentralIdentity, generateBranchIdentity, issueBranchCredential } = require('../../services/client-identity-service');
const { signEnvelope } = require('../../services/client-sync-service');

const CENTRAL_ID = '11111111-1111-4111-8111-111111111111';

function centralStore() {
  const { privateKey } = generateKeyPairSync('ed25519');
  return {
    async readConfiguration() {
      return {
        sucursal_id: CENTRAL_ID,
        sucursal_nombre: 'Matriz',
        rol_nodo: 'central',
        central_fingerprint: 'a'.repeat(64),
        central_private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }),
      };
    },
    async findProduct(code) {
      if (code !== '7500000000001') return null;
      return {
        clave_sicar: '7500000000001',
        codigo_barras: '7500000000001',
        descripcion: 'Cuaderno',
        precio_venta: '24.50',
      };
    },
  };
}

test('consultas de recepción eliminan precios cuando no están autorizados', () => {
  const entries = sanitizeEntries([{
      sucursalId: CENTRAL_ID,
      sucursal: 'Matriz',
      claveSicar: '7500000000001',
      codigoBarras: '7500000000001',
      descripcion: 'Cuaderno',
      precioVenta: 24.5,
    }], false);

  assert.deepEqual(entries, [{
    sucursalId: CENTRAL_ID,
    sucursal: 'Matriz',
    claveSicar: '7500000000001',
    codigoBarras: '7500000000001',
    descripcion: 'Cuaderno',
  }]);
});

test('consultas administrativas incluyen el precio de venta de la sucursal', () => {
  const result = sanitizeEntries([{
    sucursalId: CENTRAL_ID,
    sucursal: 'Matriz',
    claveSicar: '7500000000001',
    codigoBarras: '7500000000001',
    descripcion: 'Cuaderno',
    precioVenta: 24.5,
  }], true);

  assert.equal(result[0].precioVenta, 24.5);
});

test('la Central no se muestra como sucursal conectada a sí misma', async () => {
  const service = createBranchCatalogService({ store: centralStore() });

  const result = await service.resolveForReception({ code: '7500000000001', includePrices: true });

  assert.deepEqual(result.entries, []);
});

test('busca códigos de proveedor por su relación SICAR antes de usar el nombre', async () => {
  const calls = [];
  const product = { clave_sicar: 'SKU-1', codigo_barras: '7501', descripcion: 'Cuaderno' };
  const store = createSqlBranchCatalogStore({ executor: {
    async execute(sql, params) { calls.push({ sql, params }); return [[product], []]; },
  } });
  assert.deepEqual(await store.findProducts({ code: '7501', supplierCode: 'PROV-1', name: 'Cuaderno' }), [product]);
  assert.equal(calls.length, 1);
  assert.match(calls[0].sql, /rel_codigos_proveedor rcp/);
  assert.match(calls[0].sql, /rcp\.codigo_proveedor IN \(\?, \?\)/);
  assert.match(calls[0].sql, /LIMIT 10/);
  assert.deepEqual(calls[0].params, ['7501', 'PROV-1', '7501', 'PROV-1', '7501', 'PROV-1']);
});

test('sin código coincidente busca todas las palabras del nombre y escapa comodines SQL', async () => {
  const calls = [];
  const products = [{ clave_sicar: 'C1' }, { clave_sicar: 'C2' }];
  const store = createSqlBranchCatalogStore({ executor: {
    async execute(sql, params) { calls.push({ sql, params }); return [calls.length === 1 ? [] : products, []]; },
  } });
  assert.deepEqual(await store.findProducts({ code: "' OR 1=1 --", name: 'Cuaderno 100% _A=1' }), products);
  assert.equal(calls.length, 2);
  assert.doesNotMatch(calls[0].sql, /OR 1=1/);
  assert.deepEqual(calls[0].params, Array(3).fill("' OR 1=1 --"));
  assert.match(calls[1].sql, /LIKE \? ESCAPE '=' AND cp\.descripcion LIKE \? ESCAPE '='/);
  assert.deepEqual(calls[1].params, ['%Cuaderno%', '%100=%%', '%=_A==1%']);
});

const BRANCH_ID = '22222222-2222-4222-8222-222222222222';
const NOW = 1_790_000_000_000;

function networkFixture({ legacy = false, mutateResponse, timeoutMs = 2_000, offlinePeer = false } = {}) {
  const central = generateCentralIdentity();
  const branch = generateBranchIdentity();
  const credential = issueBranchCredential({ privateKey: central.privateKey, centralFingerprint: central.fingerprint, branchId: BRANCH_ID, branchPublicKey: branch.publicKey, now: NOW });
  const lookups = [];
  const transport = [];
  const centralConfiguration = {
    sucursal_id: CENTRAL_ID, sucursal_nombre: 'Matriz', rol_nodo: 'central',
    central_fingerprint: central.fingerprint, central_public_key: central.publicKey, central_private_key: central.privateKey,
  };
  const branchConfiguration = {
    sucursal_id: BRANCH_ID, sucursal_nombre: 'Sucursal Norte', rol_nodo: 'sucursal',
    central_fingerprint: central.fingerprint, central_public_key: central.publicKey,
    sucursal_private_key: branch.privateKey, sucursal_credential: credential,
  };
  let centralService;
  let branchService;
  const fetchFn = async (url, options = {}) => {
    transport.push({ url, options });
    if (new URL(url).hostname === '100.64.0.3') {
      return new Promise((_resolve, reject) => {
        const fallback = setTimeout(() => reject(new Error('offline')), timeoutMs * 2);
        options.signal.addEventListener('abort', () => { clearTimeout(fallback); reject(options.signal.reason); }, { once: true });
      });
    }
    const path = new URL(url).pathname;
    const envelope = options.body && JSON.parse(options.body);
    let body;
    if (path.endsWith('/anuncio-remoto')) body = await branchService.announceBranch();
    else if (path.endsWith('/consulta-central-remota')) {
      body = await branchService.receiveCentralLookup({ envelope });
      if (legacy) delete body.payload.entries;
      if (mutateResponse) mutateResponse(body.payload);
      body = signEnvelope({ payload: body.payload, privateKey: branch.privateKey });
    } else if (path.endsWith('/consulta-sucursal-remota')) body = await centralService.receiveBranchLookup({ envelope });
    else assert.fail(`unexpected URL ${url}`);
    options.signal?.throwIfAborted();
    return { ok: true, async json() { return body; } };
  };
  const centralStore = {
    async readConfiguration() { return centralConfiguration; },
    async getBranch(id) { assert.equal(id, BRANCH_ID); return { id, nombre: 'Sucursal Norte', activo: true, public_key: branch.publicKey, credential }; },
    async findProducts(lookup) { lookups.push(lookup); return [{ clave_sicar: 'C1', codigo_barras: '7501', descripcion: 'Cuaderno Matriz', precio_venta: 20 }]; },
  };
  const branchStore = {
    async readConfiguration() { return branchConfiguration; },
    async findProducts(lookup) { lookups.push(lookup); return [
      { clave_sicar: 'C2', codigo_barras: '7502', descripcion: 'Cuaderno Norte', precio_venta: 22 },
      { clave_sicar: 'C3', codigo_barras: '7503', descripcion: 'Cuaderno rojo', precio_venta: 25 },
    ]; },
  };
  centralService = createBranchCatalogService({ store: centralStore, listPeers: async () => [{ address: '100.64.0.2' }, ...(offlinePeer ? [{ address: '100.64.0.3' }] : [])], fetchFn, now: () => NOW, timeoutMs });
  branchService = createBranchCatalogService({ store: branchStore, remoteDiscoveryService: { getLastCentral: () => ({ address: '100.64.0.1', port: 3000 }) }, fetchFn, now: () => NOW, timeoutMs });
  return { central, branch, credential, centralService, branchService, lookups, transport };
}

test('consulta firmada de Central transmite proveedor/nombre y devuelve varios candidatos con precios', async () => {
  const fixture = networkFixture();
  const lookup = { code: 'SIN-COINCIDENCIA', supplierCode: 'PROV-1', name: 'Cuaderno', includePrices: true };
  const result = await fixture.centralService.resolveForReception(lookup);
  assert.deepEqual(result.entries.map(({ codigoBarras, descripcion, precioVenta }) => ({ codigoBarras, descripcion, precioVenta })), [
    { codigoBarras: '7502', descripcion: 'Cuaderno Norte', precioVenta: 22 },
    { codigoBarras: '7503', descripcion: 'Cuaderno rojo', precioVenta: 25 },
  ]);
  assert.deepEqual(fixture.lookups[1], { code: lookup.code, supplierCode: lookup.supplierCode, name: lookup.name });
  assert.ok(fixture.transport.every(({ options }) => options.redirect === 'error'));
});

test('consulta firmada desde sucursal oculta precios y excluye sus propios resultados', async () => {
  const fixture = networkFixture();
  const result = await fixture.branchService.resolveForReception({ supplierCode: 'PROV-1', name: 'Cuaderno' });
  assert.deepEqual(result.entries, [{ sucursalId: CENTRAL_ID, sucursal: 'Matriz', claveSicar: 'C1', codigoBarras: '7501', descripcion: 'Cuaderno Matriz' }]);
  assert.ok(fixture.transport.every(({ options }) => options.redirect === 'error'));
});

test('mantiene compatibilidad con sucursales que devuelven solo entry', async () => {
  const fixture = networkFixture({ legacy: true });
  const result = await fixture.centralService.resolveForReception({ code: '7502' });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].codigoBarras, '7502');
});

test('una sucursal obtiene resultados parciales aunque otro peer agote su timeout', async () => {
  const fixture = networkFixture({ offlinePeer: true, timeoutMs: 50 });
  const result = await fixture.branchService.resolveForReception({ code: '7502' });
  assert.equal(result.entries.length, 1);
  assert.equal(result.entries[0].sucursalId, CENTRAL_ID);
});

test('liga los resultados a la identidad verificada aunque la respuesta intente suplantar otra sucursal', async () => {
  const fixture = networkFixture({ mutateResponse(payload) { payload.entries.forEach((entry) => { entry.sucursalId = CENTRAL_ID; entry.sucursal = 'Sucursal falsa'; }); } });
  const result = await fixture.centralService.resolveForReception({ code: '7502' });
  assert.equal(result.entries.length, 2);
  assert.ok(result.entries.every((entry) => entry.sucursalId === BRANCH_ID && entry.sucursal === 'Sucursal Norte'));
});

test('descarta respuestas firmadas que no corresponden al requestId consultado', async () => {
  const fixture = networkFixture({ mutateResponse(payload) { payload.requestId = '33333333-3333-4333-8333-333333333333'; } });
  assert.deepEqual((await fixture.centralService.resolveForReception({ code: '7502' })).entries, []);
});

test('rechaza búsquedas sin contenido o con tipos y longitudes inválidas antes de acceder a datos', async () => {
  const service = createBranchCatalogService({ store: { async readConfiguration() { assert.fail('invalid lookup must not access store'); } } });
  for (const lookup of [{}, { name: 'ab' }, { code: ['SKU'] }, { code: 'a'.repeat(121) }, { name: 'a'.repeat(241) }, { supplierCode: {} }]) {
    await assert.rejects(service.resolveForReception(lookup), (error) => error.status === 422);
  }
});

test('rechaza requestId inválido en consultas firmadas de Central', async () => {
  const fixture = networkFixture();
  const envelope = signEnvelope({ privateKey: fixture.central.privateKey, payload: {
    version: 1, type: 'central-catalog-query', issuedAt: NOW, centralFingerprint: fixture.central.fingerprint, requestId: 'invalid', code: '7502',
  } });
  await assert.rejects(fixture.branchService.receiveCentralLookup({ envelope }), (error) => error.status === 400);
});
