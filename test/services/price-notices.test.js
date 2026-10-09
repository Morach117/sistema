const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { createPriceNoticeService, createSqlPriceNoticeStore } = require('../../services/price-notice-service');

const CENTRAL = '00000000-0000-4000-8000-000000000001';
const FIRST = '00000000-0000-4000-8000-000000000002';
const SECOND = '00000000-0000-4000-8000-000000000003';
const LATE = '00000000-0000-4000-8000-000000000004';
const NOW = '2026-10-06T15:30:00.000Z';
const USER = { id: 17, nombre: 'María', rol: 'admin' };
const BRANCHES = [{ id: CENTRAL, nombre: 'Central' }, { id: FIRST, nombre: 'Norte' }, { id: SECOND, nombre: 'Sur' }];

function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  return JSON.stringify(value);
}
const clone = (value) => structuredClone(value);
function configuration(id = CENTRAL) {
  return {
    sucursal_id: id, sucursal_nombre: BRANCHES.find((branch) => branch.id === id)?.nombre || 'Nueva',
    rol_nodo: id === CENTRAL ? 'central' : 'sucursal',
    central_fingerprint: 'fingerprint', central_public_key: 'central-public', sucursal_credential: 'signed-credential',
  };
}
function memoryStore({ config = configuration(), branches = BRANCHES } = {}) {
  let state = {
    configuration: clone(config), branches: clone(branches), cursor: 0, notices: new Map(),
    operations: new Map(), events: [],
    reception: { id: 44, clave_final: 'P-001', clave_sicar: 'ANTIGUA', codigo_proveedor: 'PROV-77',
      codigo_barras: '750000000001', descripcion_original: 'Cuaderno profesional', numero_remision: 'REC-44' },
  };
  const store = {
    get state() { return state; },
    async transaction(work) {
      const saved = clone(state);
      try { return await work(store); } catch (error) { state = saved; throw error; }
    },
    async readConfiguration() { return clone(state.configuration); },
    async reception(id) { return id === 44 ? clone(state.reception) : null; },
    async linkedBranches() { return clone(state.branches); },
    async getNotice(id) {
      const notice = state.notices.get(id);
      if (!notice) return null;
      return { ...clone(notice), sincronizacionPendiente: [...state.operations.values()].some((operation) => operation.avisoId === id && operation.estado === 'pendiente') };
    },
    async findByKey(branchId, key) {
      const found = [...state.notices.values()].find((notice) => notice.origenSucursal.id === branchId && notice.idempotencyKey === key);
      return found ? store.getNotice(found.id) : null;
    },
    async saveNotice(notice) { assert.equal(state.notices.has(notice.id), false); state.notices.set(notice.id, clone(notice)); },
    async saveTarget(id, target) {
      const notice = state.notices.get(id);
      const index = notice.sucursales.findIndex((branch) => branch.id === target.id);
      if (index < 0) notice.sucursales.push(clone(target));
      else if (notice.sucursales[index].estado !== 'confirmado') notice.sucursales[index] = clone(target);
    },
    async saveOperation(operation, estado) {
      assert.equal(state.operations.has(operation.id), false);
      state.operations.set(operation.id, { ...clone(operation), estado,
        hash: createHash('sha256').update(canonical(operation)).digest('hex') });
    },
    async getOperation(id) { const operation = state.operations.get(id); return operation ? { hash: operation.hash } : null; },
    async pendingOperations(id) {
      return [...state.operations.values()].filter((operation) => operation.sucursalId === id && operation.estado === 'pendiente')
        .slice(0, 100).map(({ estado, hash, ...operation }) => clone(operation));
    },
    async markAcknowledged(ids) { for (const id of ids) state.operations.get(id).estado = 'sincronizado'; },
    async appendEvent(notice) { state.events.push({ cursor: state.events.length + 1, aviso: { ...clone(notice), sincronizacionPendiente: false } }); },
    async eventsAfter(cursor) { return clone(state.events.filter((event) => event.cursor > cursor).slice(0, 100)); },
    async maxCursor() { return state.events.length; },
    async readCursor() { return state.cursor; },
    async saveCursor(cursor) { state.cursor = Math.max(state.cursor, cursor); },
    async listNotices({ limit, offset, search, status }) {
      const all = [...state.notices.values()].filter((notice) => {
        const pending = notice.sucursales.some((branch) => branch.estado === 'pendiente');
        return (status === 'todos' || (status === 'pendiente' ? pending : !pending)) &&
          (!search || [notice.descripcion, notice.claveSicar, notice.codigoBarras, notice.folio].some((value) => (value || '').includes(search)));
      }).sort((first, second) => second.creadoEn.localeCompare(first.creadoEn) || second.id.localeCompare(first.id));
      return { total: all.length, avisos: await Promise.all(all.slice(offset, offset + limit).map((notice) => store.getNotice(notice.id))) };
    },
    async summary() {
      const all = [...state.notices.values()];
      const pendientes = all.filter((notice) => notice.sucursales.some((branch) => branch.estado === 'pendiente')).length;
      return { pendientes, confirmados: all.length - pendientes, recientes: (await store.listNotices({ limit: 5, offset: 0, search: '', status: 'todos' })).avisos };
    },
  };
  return store;
}
function node(id = CENTRAL, options = {}) {
  const store = memoryStore({ config: configuration(id), ...options });
  let counter = id === CENTRAL ? 100 : id === FIRST ? 200 : 300;
  const service = createPriceNoticeService({ store, now: () => NOW,
    createUuid: () => `00000000-0000-4000-8000-${String(counter++).padStart(12, '0')}` });
  return { store, service };
}
const create = (service, changes = {}) => service.create({ itemId: 44, precioAnterior: '10.00', precioNuevo: '12.50', nota: 'Aumento proveedor', user: USER, ...changes });
async function synchronize(central, branch) {
  const config = branch.store.state.configuration;
  const sent = await branch.service.buildSyncRequest({ configuration: config });
  const data = await central.service.acceptSync({ data: sent, branchId: config.sucursal_id });
  await branch.service.applySyncResponse({ data, sent, configuration: config });
  return { sent, data };
}

test('recepción produces immutable product and price snapshots; each linked branch including creator is pending', async () => {
  const { service, store } = node();
  const aviso = await create(service, { claveSicar: 'INVENTADA', descripcion: 'No confiar' });
  assert.equal(aviso.claveSicar, 'P-001');
  assert.equal(aviso.codigoBarras, '750000000001');
  assert.equal(aviso.descripcion, 'Cuaderno profesional');
  assert.equal(aviso.folio, 'REC-44');
  assert.equal(aviso.precioNuevo, 12.5);
  assert.equal(aviso.sincronizacionPendiente, false);
  assert.equal(aviso.puedeConfirmar, true);
  assert.deepEqual(aviso.origenSucursal, { id: CENTRAL, nombre: 'Central' });
  assert.equal(aviso.sucursales.length, 3);
  assert.ok(aviso.sucursales.every((branch) => branch.estado === 'pendiente'));
  assert.equal(store.state.notices.get(aviso.id).creadoPor, 'María');
  assert.equal(store.state.notices.get(aviso.id).creadoPorId, 17);
  assert.equal(store.state.reception.precio_venta, undefined);
  assert.equal(store.state.events.length, 1);
});

test('Central distributes to two branches, manual confirmation returns to all nodes and global dashboard', async () => {
  const central = node();
  const first = node(FIRST);
  const second = node(SECOND);
  const aviso = await create(central.service);
  await synchronize(central, first);
  await synchronize(central, second);
  const confirmed = await first.service.confirm({ id: aviso.id, user: { id: 21, usuario: 'Norte empleado' } });
  assert.equal(confirmed.sincronizacionPendiente, true);
  assert.equal(confirmed.puedeConfirmar, false);
  await synchronize(central, first);
  await synchronize(central, second);
  const secondView = (await second.service.list()).avisos[0];
  assert.equal(secondView.sucursales.find((branch) => branch.id === FIRST).confirmadoPor, 'Norte empleado');
  assert.equal((await central.service.summary()).pendientes, 1);
  await second.service.confirm({ id: aviso.id, user: USER });
  await synchronize(central, second);
  await central.service.confirm({ id: aviso.id, user: USER });
  await synchronize(central, first);
  await synchronize(central, second);
  for (const current of [central, first, second]) {
    const result = await current.service.summary();
    assert.equal(result.pendientes, 0);
    assert.equal(result.confirmados, 1);
    assert.equal(result.recientes.length, 1);
    assert.ok(result.recientes[0].sucursales.every((branch) => branch.estado === 'confirmado'));
  }
});

test('offline creation and confirmation remain durable, expand centrally, and survive older pending snapshots', async () => {
  const central = node();
  const first = node(FIRST, { branches: BRANCHES.slice(0, 2) });
  const second = node(SECOND);
  const aviso = await create(first.service);
  assert.equal(aviso.sincronizacionPendiente, true);
  assert.equal(aviso.sucursales.length, 1);
  await first.service.confirm({ id: aviso.id, user: USER });
  assert.equal(first.store.state.operations.size, 2);
  const { sent, data } = await synchronize(central, first);
  assert.equal(data.acknowledgedIds.length, 2);
  assert.equal(data.events[0].aviso.sucursales.find((branch) => branch.id === FIRST).estado, 'pendiente');
  const firstView = (await first.service.list()).avisos[0];
  assert.equal(firstView.sucursales.length, 3);
  assert.equal(firstView.sucursales.find((branch) => branch.id === FIRST).estado, 'confirmado');
  assert.equal(firstView.sincronizacionPendiente, false);
  await synchronize(central, second);
  assert.equal((await second.service.list()).avisos[0].origenSucursal.nombre, 'Norte');
  const replay = await central.service.acceptSync({ data: sent, branchId: FIRST, allowNew: false });
  assert.deepEqual(replay.acknowledgedIds, data.acknowledgedIds);
  assert.equal(central.store.state.notices.size, 1);
  assert.equal(central.store.state.events.length, 2);
  await first.service.applySyncResponse({ data, sent, configuration: first.store.state.configuration });
  assert.equal(first.store.state.cursor, data.nextCursor);
  assert.equal(first.store.state.operations.size, 2, 'outbox remains available for credential replay');
});

test('creation idempotency and confirmation clicks do not duplicate notices or operations', async () => {
  const first = node(FIRST);
  const aviso = await create(first.service, { idempotencyKey: 'request-44' });
  const retried = await create(first.service, { idempotencyKey: 'request-44' });
  assert.equal(retried.id, aviso.id);
  assert.equal(first.store.state.operations.size, 1);
  await assert.rejects(create(first.service, { idempotencyKey: 'request-44', precioNuevo: '13' }), { status: 409 });
  await first.service.confirm({ id: aviso.id, user: USER });
  await first.service.confirm({ id: aviso.id, user: { id: 19, nombre: 'Otro usuario' } });
  const result = (await first.service.list()).avisos[0];
  assert.equal(result.sucursales.find((branch) => branch.id === FIRST).confirmadoPor, 'María');
  assert.equal(first.store.state.operations.size, 2);
});

test('offline branch membership comes from the Central and ignores stale local recipients', async () => {
  const central = node();
  const first = node(FIRST, { branches: [...BRANCHES, { id: LATE, nombre: 'Desactivada en Central' }] });
  const aviso = await create(first.service);
  assert.deepEqual(aviso.sucursales.map((branch) => branch.id), [FIRST]);
  await first.service.confirm({ id: aviso.id, user: USER });
  await synchronize(central, first);
  const delivered = (await first.service.list()).avisos[0];
  assert.equal(delivered.sucursales.length, 3);
  assert.equal(delivered.sucursales.some((branch) => branch.id === LATE), false);
  assert.equal(delivered.sucursales.find((branch) => branch.id === FIRST).estado, 'confirmado');
});

test('price input rejects fractions beyond cents, nonpositive amounts, unsafe formats, and equal/decreasing prices', async () => {
  const { service, store } = node();
  for (const precioNuevo of ['10.001', 10.005, 0, -1, '1e3', true, 'NaN', '10000000000', Infinity, '10', '9.99']) {
    await assert.rejects(create(service, { precioNuevo }), { status: 422 });
  }
  for (const precioAnterior of ['1.001', 0, -1, null, true]) await assert.rejects(create(service, { precioAnterior }), { status: 422 });
  await assert.rejects(create(service, { itemId: true }), { status: 422 });
  assert.equal(store.state.notices.size, 0);
  const result = await create(service, { precioAnterior: 0.01, precioNuevo: 0.02 });
  assert.equal(result.precioAnterior, 0.01);
  assert.equal(result.precioNuevo, 0.02);
});

test('identity and product resolution errors leave no notice, event, or operation', async () => {
  const missing = node(CENTRAL, { config: null });
  assert.deepEqual(await missing.service.list(), { avisos: [], total: 0, sucursal: null, configuracionRequerida: true, centralVinculada: false });
  assert.deepEqual(await missing.service.summary(), { pendientes: 0, confirmados: 0, recientes: [] });
  await assert.rejects(create(missing.service), { status: 409 });
  const unlinked = node(FIRST);
  unlinked.store.state.configuration.sucursal_credential = null;
  await assert.rejects(create(unlinked.service), { status: 409 });
  assert.equal((await unlinked.service.list()).configuracionRequerida, true);
  const central = node();
  await assert.rejects(create(central.service, { itemId: 999 }), { status: 404 });
  central.store.state.reception.clave_final = '';
  central.store.state.reception.clave_sicar = '';
  central.store.state.reception.codigo_barras = null;
  await assert.rejects(create(central.service), /Resuelve la clave SICAR/);
  central.store.state.reception.clave_catalogo = 'CAT-77';
  central.store.state.reception.codigo_barras = '750000000001';
  assert.equal((await create(central.service)).claveSicar, 'CAT-77');
});

test('destinations remain snapshots: later-linked branch sees history but cannot confirm a notice it never received as target', async () => {
  const central = node();
  const aviso = await create(central.service);
  central.store.state.branches.push({ id: LATE, nombre: 'Nueva' });
  const late = node(LATE);
  await synchronize(central, late);
  const view = (await late.service.list()).avisos[0];
  assert.equal(view.sucursales.length, 3);
  assert.equal(view.puedeConfirmar, false);
  await assert.rejects(late.service.confirm({ id: aviso.id, user: USER }), { status: 403 });
  const request = await late.service.buildSyncRequest({ configuration: late.store.state.configuration });
  request.operations.push({ id: '00000000-0000-4000-8000-000000009999', tipo: 'confirmacion',
    sucursalId: LATE, avisoId: aviso.id, payload: { confirmadoEn: NOW, confirmadoPor: 'Nueva', confirmadoPorId: 5 } });
  await assert.rejects(central.service.acceptSync({ data: request, branchId: LATE }), { status: 403 });
});

test('Central rejects spoofed branch operations, new operations on old credentials, altered replays, and unknown confirmations', async () => {
  const central = node();
  const first = node(FIRST);
  await create(first.service);
  const request = await first.service.buildSyncRequest({ configuration: first.store.state.configuration });
  await assert.rejects(central.service.acceptSync({ data: request, branchId: SECOND }), { status: 403 });
  await assert.rejects(central.service.acceptSync({ data: request, branchId: FIRST, allowNew: false }), { status: 401 });
  assert.equal(central.store.state.notices.size, 0);
  await central.service.acceptSync({ data: request, branchId: FIRST });
  const changed = clone(request);
  changed.operations[0].payload.precioNuevo = 14;
  await assert.rejects(central.service.acceptSync({ data: changed, branchId: FIRST }), { status: 409 });
  const unknown = { cursor: 0, operations: [{ id: '00000000-0000-4000-8000-000000008888', tipo: 'confirmacion',
    sucursalId: FIRST, avisoId: '00000000-0000-4000-8000-000000007777', payload: { confirmadoEn: NOW, confirmadoPor: 'User' } }] };
  await assert.rejects(central.service.acceptSync({ data: unknown, branchId: FIRST }), { status: 404 });
  assert.equal(central.store.state.events.length, 1);
});

test('responses validate acknowledgements, cursor monotonicity, event order, and immutable fields atomically', async () => {
  const central = node();
  const first = node(FIRST);
  const aviso = await create(first.service);
  const config = first.store.state.configuration;
  const sent = await first.service.buildSyncRequest({ configuration: config });
  const data = await central.service.acceptSync({ data: sent, branchId: FIRST });
  const badAck = { ...data, acknowledgedIds: ['00000000-0000-4000-8000-000000009999'] };
  await assert.rejects(first.service.applySyncResponse({ data: badAck, sent, configuration: config }), { status: 401 });
  const badCursor = { ...data, nextCursor: 2 };
  await assert.rejects(first.service.applySyncResponse({ data: badCursor, sent, configuration: config }), { status: 422 });
  const badOrder = { ...data, events: [data.events[0], data.events[0]] };
  await assert.rejects(first.service.applySyncResponse({ data: badOrder, sent, configuration: config }), { status: 422 });
  const changed = clone(data);
  changed.events[0].aviso.precioNuevo = 15;
  await assert.rejects(first.service.applySyncResponse({ data: changed, sent, configuration: config }), { status: 409 });
  assert.equal(first.store.state.cursor, 0);
  assert.equal((await first.service.list()).avisos[0].sincronizacionPendiente, true);
  assert.equal(first.store.state.notices.get(aviso.id).precioNuevo, 12.5);
  await first.service.applySyncResponse({ data, sent, configuration: config });
  assert.equal(first.store.state.cursor, 1);
  assert.equal((await first.service.list()).avisos[0].sincronizacionPendiente, false);
});

test('summary counts all notices beyond pagination and batches complete without skipping history', async () => {
  const central = node();
  for (let index = 0; index < 105; index += 1) await create(central.service);
  const page = await central.service.list({ limit: '25', offset: '50', status: 'pendientes' });
  assert.equal(page.avisos.length, 25);
  assert.equal(page.total, 105);
  const summary = await central.service.summary();
  assert.equal(summary.pendientes, 105);
  assert.equal(summary.confirmados, 0);
  assert.equal(summary.recientes.length, 5);
  const first = node(FIRST);
  const batch = await synchronize(central, first);
  assert.equal(batch.data.events.length, 100);
  assert.equal(first.store.state.notices.size, 100);
  await synchronize(central, first);
  assert.equal(first.store.state.notices.size, 105);
  assert.equal(first.store.state.cursor, 105);
  assert.equal((await first.service.summary()).pendientes, 105);
  await assert.rejects(central.service.list({ limit: true }), { status: 422 });
  await assert.rejects(central.service.list({ offset: '1.5' }), { status: 422 });
});

test('an older Central cannot silently acknowledge pending price notices', async () => {
  const first = node(FIRST);
  await create(first.service);
  const config = first.store.state.configuration;
  const sent = await first.service.buildSyncRequest({ configuration: config });
  await assert.rejects(first.service.applySyncResponse({ data: undefined, sent, configuration: config }), { status: 409 });
  assert.equal((await first.service.list()).avisos[0].sincronizacionPendiente, true);
  assert.deepEqual(await first.service.applySyncResponse({ data: undefined, sent: { cursor: 0, operations: [] }, configuration: config }), { acknowledged: 0, received: 0 });
});

test('UTF-8 batches keep a contiguous prefix below 256 KiB and eventually deliver the complete outbox', async () => {
  const central = node();
  const first = node(FIRST);
  const note = '字'.repeat(2000);
  first.store.state.reception.descripcion_original = '字'.repeat(1000);
  for (let index = 0; index < 60; index += 1) await create(first.service, { nota: note });
  const config = first.store.state.configuration;
  const pending = await first.service.buildSyncRequest({ configuration: config });
  assert.ok(pending.operations.length > 0 && pending.operations.length < 60);
  assert.ok(Buffer.byteLength(JSON.stringify(pending.operations), 'utf8') <= 256 * 1024);
  let batches = 0;
  while ([...first.store.state.operations.values()].some((operation) => operation.estado === 'pendiente')) {
    const batch = await synchronize(central, first);
    assert.ok(Buffer.byteLength(JSON.stringify(batch.sent.operations), 'utf8') <= 256 * 1024);
    assert.ok(Buffer.byteLength(JSON.stringify(batch.data.events), 'utf8') <= 256 * 1024);
    batches += 1;
    assert.ok(batches < 10);
  }
  while (first.store.state.cursor < central.store.state.events.length) await synchronize(central, first);
  assert.equal(central.store.state.notices.size, 60);
  assert.equal(first.store.state.notices.size, 60);
  assert.equal(first.store.state.cursor, 60);
});

test('SQL snapshots use UTC strings and only read the catalogue for product identity', async () => {
  const statements = [];
  const store = createSqlPriceNoticeStore({ database: {}, executor: {
    async execute(sql) {
      statements.push(sql);
      if (/FROM precio_avisos a WHERE/.test(sql)) return [[{
        id: '00000000-0000-4000-8000-000000000100', clave_sicar: 'P', codigo_barras: null,
        descripcion: 'Producto', folio: 'REC', precio_anterior: '10.00', precio_nuevo: '12.50',
        nota: null, origen_sucursal_id: CENTRAL, origen_sucursal_nombre: 'Central',
        creado_en_utc: '2026-10-06T15:30:00.000000Z', creado_en: new Date('2026-10-06T21:30:00.000Z'),
        creado_por: 'María', creado_por_id: 17, item_recepcion_id: 44,
      }]];
      return [[]];
    },
  } });
  const notice = await store.getNotice('00000000-0000-4000-8000-000000000100');
  assert.equal(notice.creadoEn, NOW);
  await store.reception(44);
  assert.match(statements[1], /DATE_FORMAT\(confirmado_en/);
  assert.match(statements[2], /cat_productos/);
  assert.ok(statements.every((sql) => /^SELECT/.test(sql)));
});

test('SQL store owns transaction lifecycle and rolls back on failure', async () => {
  const events = [];
  const connection = {
    async execute(sql) { events.push(sql); return [[]]; },
    async beginTransaction() { events.push('begin'); },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); },
  };
  const store = createSqlPriceNoticeStore({ database: { async getConnection() { return connection; } } });
  await assert.rejects(store.transaction(async (transactionStore) => {
    await transactionStore.readConfiguration(true);
    throw new Error('failed');
  }), /failed/);
  assert.equal(events[0], 'begin');
  assert.match(events[1], /FOR UPDATE/);
  assert.deepEqual(events.slice(-2), ['rollback', 'release']);
  events.length = 0;
  await store.transaction(async () => 1);
  assert.deepEqual(events, ['begin', 'commit', 'release']);
});
