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
