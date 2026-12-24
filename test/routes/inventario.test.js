const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { request } = require('../helpers/app');
const { errorHandler } = require('../../middleware/errors');
const { createInventoryRouter } = require('../../routes/inventario');

const secret = 'inventory-route-test-secret-32-characters';
function token(rol = 'empleado', permisos = ['inventario']) {
  return jwt.sign({ id: 7, nombre: 'Ana', rol, permisos }, secret);
}
function build(service = {}) {
  const app = express();
  app.locals.jwtSecret = secret;
  app.use(express.json());
  app.use('/api/inventario', createInventoryRouter({ service }));
  app.use(errorHandler);
  return app;
}

test('inventory requires login and inventory permission', async () => {
  const app = build();
  assert.equal((await request(app).get('/api/inventario')).status, 401);
  assert.equal((await request(app).get('/api/inventario').set('Authorization', `Bearer ${token('empleado', ['catalogo'])}`)).status, 403);
});

test('assignment, review, creation and closure remain admin-only even with inventory permission', async () => {
  const app = build();
  for (const path of ['', '/1/asignaciones', '/asignaciones/2/revisar', '/1/cerrar', '/1/reabrir', '/partidas/3/reconteo']) {
    const response = await request(app).post(`/api/inventario${path}`)
      .set('Authorization', `Bearer ${token()}`).send({});
    assert.equal(response.status, 403, path);
  }
  assert.equal((await request(app).get('/api/inventario/1/exportar')
    .set('Authorization', `Bearer ${token()}`)).status, 403);
});

test('review by employee and zero product controls accept only the administrator and route identities', async () => {
  const calls = [];
  const app = build(Object.fromEntries(['reviewCounts', 'completeZeros', 'zeroProducts', 'deleteZeroProduct'].map((method) => [
    method, async (input) => { calls.push([method, input]); return {}; },
  ])));
  const routes = [
    ['get', '/1/revision', 'reviewCounts'],
    ['post', '/1/completar-ceros', 'completeZeros'],
    ['get', '/1/productos-en-cero', 'zeroProducts'],
    ['delete', '/1/productos-en-cero/9', 'deleteZeroProduct'],
  ];
  for (const [verb, path] of routes) {
    await request(app)[verb](`/api/inventario${path}`).set('Authorization', `Bearer ${token()}`).expect(403);
    await request(app)[verb](`/api/inventario${path}`).set('Authorization', `Bearer ${token('admin')}`).expect(200);
  }
  assert.deepEqual(calls.map(([method, { id, partidaId, user }]) => [method, id, partidaId, user.id]), routes.map(
    ([verb, , method]) => [method, '1', verb === 'delete' ? '9' : undefined, 7],
  ));
});

test('employee listing and products pass authenticated identity and allowlisted query fields', async () => {
  const calls = [];
  const app = build({
    async list(input) { calls.push(input); return []; },
    async products(input) { calls.push(input); return { productos: [], total: 0 }; },
  });
  assert.equal((await request(app).get('/api/inventario').set('Authorization', `Bearer ${token()}`)).status, 200);
  const response = await request(app).get('/api/inventario/asignaciones/2/productos?search=lapiz&estado=pendientes&limit=25&offset=50&usuarioId=99')
    .set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 200);
  assert.equal(calls[0].user.id, 7);
  assert.deepEqual(calls[1], { id: '2', search: 'lapiz', estado: 'pendientes', limit: '25', offset: '50', user: calls[0].user });
});

test('saving count cannot override authenticated author or expected inventory', async () => {
  let input;
  const app = build({ async save(value) { input = value; return { id: 3, cantidad: 0, version: 1, movimientoId: 4 }; } });
  const response = await request(app).put('/api/inventario/partidas/3')
    .set('Authorization', `Bearer ${token()}`)
    .send({ cantidad: 0, observacion: 'Sin existencias', version: 0, user: { id: 99 }, existencia: 500, usuarioId: 99 });
  assert.equal(response.status, 200);
  assert.equal(response.body.data.cantidad, 0);
  assert.deepEqual(Object.keys(input).sort(), ['cantidad', 'id', 'observacion', 'user', 'version']);
  assert.equal(input.user.id, 7);
});

test('undo and submission cannot impersonate another employee', async () => {
  const calls = [];
  const app = build({ async undo(input) { calls.push(input); return {}; }, async submit(input) { calls.push(input); return {}; } });
  for (const path of ['/movimientos/4/deshacer', '/asignaciones/2/enviar']) {
    const response = await request(app).post(`/api/inventario${path}`)
      .set('Authorization', `Bearer ${token()}`).send({ user: { id: 99 }, usuarioId: 99 });
    assert.equal(response.status, 200);
  }
  assert.deepEqual(calls.map(({ id, user }) => [id, user.id]), [['4', 7], ['2', 7]]);
});

test('admin assignment and review receive only documented fields', async () => {
  const calls = [];
  const app = build({ async assign(input) { calls.push(input); return { asignadas: 1 }; }, async review(input) { calls.push(input); return {}; } });
  await request(app).post('/api/inventario/1/asignaciones').set('Authorization', `Bearer ${token('admin', [])}`)
    .send({ usuarioId: 8, letras: ['A'], estado: 'aprobada' }).expect(200);
  await request(app).post('/api/inventario/asignaciones/2/revisar').set('Authorization', `Bearer ${token('admin', [])}`)
    .send({ accion: 'devolver', nota: 'Revisar cajas', cantidad: 50 }).expect(200);
  assert.deepEqual(Object.keys(calls[0]).sort(), ['id', 'letras', 'user', 'usuarioId']);
  assert.deepEqual(Object.keys(calls[1]).sort(), ['accion', 'id', 'nota', 'user']);
});

test('preserves public conflict messages for stale versions', async () => {
  const error = Object.assign(new Error('El producto cambió. Actualiza antes de guardar.'), { status: 409, isPublic: true });
  const app = build({ async save() { throw error; } });
  const response = await request(app).put('/api/inventario/partidas/3')
    .set('Authorization', `Bearer ${token()}`).send({ cantidad: 1, version: 0 });
  assert.equal(response.status, 409);
  assert.equal(response.body.error, error.message);
});

test('recount validates version with authenticated admin and ignores incoming quantities', async () => {
  let input;
  const app = build({ async recount(value) { input = value; return { id: 3, cantidad: null, version: 5, reconteo_pendiente: 1 }; } });
  const response = await request(app).post('/api/inventario/partidas/3/reconteo')
    .set('Authorization', `Bearer ${token('admin', [])}`)
    .send({ nota: 'Verificar caja', version: 4, cantidad: 80, user: { id: 99 } });
  assert.equal(response.status, 200);
  assert.deepEqual(Object.keys(input).sort(), ['id', 'nota', 'user', 'version']);
  assert.equal(input.version, 4);
  assert.equal(input.user.id, 7);
});

test('validating a count requires admin and forwards only the product and its expected version', async () => {
  let input;
  const app = build({ async validateCount(value) { input = value; return { id: 3, version: 4, validado: true }; } });
  const path = '/api/inventario/partidas/3/validar';
  await request(app).post(path).set('Authorization', `Bearer ${token()}`).send({ version: 4 }).expect(403);
  const result = await request(app).post(path).set('Authorization', `Bearer ${token('admin')}`)
    .send({ version: 4, cantidad: 80, user: { id: 99 } }).expect(200);
  assert.deepEqual(Object.keys(input).sort(), ['id', 'user', 'version']);
  assert.equal(input.id, '3');
  assert.equal(input.version, 4);
  assert.equal(input.user.id, 7);
  assert.equal(result.body.data.validado, true);
});

test('reopening accepts only the route identity and authenticated administrator', async () => {
  let input;
  const app = build({ async reopen(value) { input = value; return { id: 1, estado: 'abierto' }; } });
  const response = await request(app).post('/api/inventario/1/reabrir')
    .set('Authorization', `Bearer ${token('admin', [])}`).send({ estado: 'cerrado', user: { id: 99 } });
  assert.equal(response.status, 200);
  assert.equal(input.id, '1');
  assert.equal(input.user.id, 7);
  assert.equal(input.estado, undefined);
});

test('downloads a genuine XLSX from authorized database rows with numeric counts and text codes', async () => {
  const XLSX = require('xlsx');
  let input;
  const app = build({ async exportRows(value) {
    input = value;
    return { inventario: { id: 1, nombre: 'Inventario de prueba' }, productos: [{ id: 3, clave_sicar: 'C-1', codigo_barras: '001234', descripcion: 'Cuaderno', letra: 'C', existencia: 5, cantidad: 0, diferencia: -5, empleado: 'Ana', observacion: '' }] };
  } });
  const response = await request(app).get('/api/inventario/1/exportar')
    .set('Authorization', `Bearer ${token('admin', [])}`).buffer(true)
    .parse((res, done) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => done(null, Buffer.concat(chunks))); });
  assert.equal(response.status, 200);
  assert.equal(input.user.id, 7);
  assert.match(response.headers['content-type'], /application\/vnd.openxmlformats-officedocument.spreadsheetml.sheet/);
  assert.match(response.headers['content-disposition'], /attachment; filename="inventario-1.xlsx"/);
  const workbook = XLSX.read(response.body, { type: 'buffer' });
  assert.deepEqual(XLSX.utils.sheet_to_json(workbook.Sheets['Inventario Completo']), [{ Codigo: '001234', Existencia: 0 }]);
});

test('export history and historical batch download routes are admin-only', async () => {
  const XLSX = require('xlsx');
  const loteId = '11111111-1111-4111-8111-111111111111';
  let historyInput;
  let batchInput;
  const app = build({
    async exportHistory(value) { historyInput = value; return { inventario: { id: 1 }, lotes: [] }; },
    async exportBatchRows(value) {
      batchInput = value;
      return {
        inventario: { id: 1, nombre: 'Jornada' },
        lote_id: loteId,
        productos: [{ id: 3, clave_sicar: 'C-1', codigo_barras: '001234', descripcion: 'Cuaderno', letra: 'C', existencia: 5, cantidad: 4, diferencia: -1, empleado: 'Ana', observacion: '' }],
      };
    },
  });
  await request(app).get('/api/inventario/1/exportar/historial').set('Authorization', `Bearer ${token()}`).expect(403);
  await request(app).get(`/api/inventario/1/exportar/historial/${loteId}`).set('Authorization', `Bearer ${token()}`).expect(403);
  const hist = await request(app).get('/api/inventario/1/exportar/historial').set('Authorization', `Bearer ${token('admin', [])}`).expect(200);
  assert.equal(historyInput.id, '1');
  assert.deepEqual(hist.body.data.lotes, []);
  const file = await request(app).get(`/api/inventario/1/exportar/historial/${loteId}`)
    .set('Authorization', `Bearer ${token('admin', [])}`).buffer(true)
    .parse((res, done) => { const chunks = []; res.on('data', (chunk) => chunks.push(chunk)); res.on('end', () => done(null, Buffer.concat(chunks))); });
  assert.equal(file.status, 200);
  assert.equal(batchInput.loteId, loteId);
  assert.match(file.headers['content-disposition'], /inventario-1-lote-11111111\.xlsx/);
  const workbook = XLSX.read(file.body, { type: 'buffer' });
  assert.deepEqual(XLSX.utils.sheet_to_json(workbook.Sheets['Inventario Completo']), [{ Codigo: '001234', Existencia: 4 }]);
});

test('revision live-change version endpoint is admin-only and disables caching', async () => {
  let received;
  const app = build({
    reviewVersion(value) { received = value; return { inventario_id: 1, version: 'boot:5' }; },
  });
  await request(app).get('/api/inventario/1/revision/cambios').set('Authorization', `Bearer ${token()}`).expect(403);
  const res = await request(app).get('/api/inventario/1/revision/cambios').set('Authorization', `Bearer ${token('admin', [])}`).expect(200);
  assert.equal(received.id, '1');
  assert.equal(res.headers['cache-control'], 'no-store');
  assert.deepEqual(res.body.data, { inventario_id: 1, version: 'boot:5' });
});

test('syncing catalog into an open inventory is admin-only', async () => {
  let received;
  const app = build({
    async syncCatalog(value) { received = value; return { id: 1, agregados: 4 }; },
  });
  await request(app).post('/api/inventario/1/sincronizar-catalogo').set('Authorization', `Bearer ${token()}`).expect(403);
  const res = await request(app).post('/api/inventario/1/sincronizar-catalogo').set('Authorization', `Bearer ${token('admin', [])}`).expect(200);
  assert.equal(received.id, '1');
  assert.deepEqual(res.body.data, { id: 1, agregados: 4 });
});

test('photo permission and gallery routes are admin-only and ignore spoofed authors', async () => {
  const calls = [];
  const app = build({ async photoPermissions(input) { calls.push(input); return []; }, async setPhotoPermission(input) { calls.push(input); return {}; }, async photos(input) { calls.push(input); return { total: 0, productos: [] }; } });
  for (const path of ['/permisos-fotografias', '/fotografias']) {
    await request(app).get(`/api/inventario${path}`).set('Authorization', `Bearer ${token()}`).expect(403);
    await request(app).get(`/api/inventario${path}`).set('Authorization', `Bearer ${token('admin', [])}`).expect(200);
  }
  await request(app).put('/api/inventario/permisos-fotografias/8').set('Authorization', `Bearer ${token()}`).send({ permitido: true }).expect(403);
  await request(app).put('/api/inventario/permisos-fotografias/8').set('Authorization', `Bearer ${token('admin', [])}`).send({ permitido: true, user: { id: 99 } }).expect(200);
  assert.equal(calls.at(-1).user.id, 7);
  assert.deepEqual(Object.keys(calls.at(-1)).sort(), ['permitido', 'user', 'usuarioId']);
});

test('photo upload forwards only bounded file bytes and operation id; image response is private and nosniff', async () => {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');
  let uploaded;
  const app = build({ async savePhoto(input) { uploaded = input; return { id: 3, foto: { id: 9 } }; }, async photoFile(input) { assert.equal(input.user.id, 7); return { mime: 'image/png', contenido: png }; } });
  await request(app).post('/api/inventario/partidas/3/fotografia').set('Authorization', `Bearer ${token()}`)
    .field('operacionId', 'a14b6c33-166c-45b9-adb2-133cd080f009').attach('fotografia', png, { filename: 'producto.png', contentType: 'image/png' }).expect(201);
  assert.equal(uploaded.user.id, 7);
  assert.ok(uploaded.file.buffer.equals(png));
  assert.equal(uploaded.operacionId, 'a14b6c33-166c-45b9-adb2-133cd080f009');
  await request(app).post('/api/inventario/partidas/3/fotografia').set('Authorization', `Bearer ${token()}`)
    .attach('fotografia', Buffer.from('<svg/>'), { filename: 'bad.svg', contentType: 'image/svg+xml' }).expect(422);
  const image = await request(app).get('/api/inventario/fotografias/9/archivo').set('Authorization', `Bearer ${token()}`).expect(200);
  assert.equal(image.headers['content-type'], 'image/png');
  assert.equal(image.headers['x-content-type-options'], 'nosniff');
  assert.match(image.headers['cache-control'], /private, no-store/);
});
