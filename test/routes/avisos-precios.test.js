const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { request } = require('../helpers/app');
const { errorHandler } = require('../../middleware/errors');
const { requestContext } = require('../../middleware/request-context');
const { createPriceNoticesRouter } = require('../../routes/avisos-precios');

const secret = 'price-notice-route-test-secret-32-characters';
process.env.JWT_SECRET = secret;
const ID = '6d485c30-8585-49a2-9e1a-4c7c65d613a8';
function token(permisos = ['recepciones'], rol = 'empleado') {
  return jwt.sign({ id: 9, nombre: 'Ana', permisos, rol }, secret);
}
function build(service = {}) {
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use('/api/avisos-precios', createPriceNoticesRouter({ service }));
  app.use(errorHandler);
  return app;
}

test('protects price notices and summary with authentication and module permissions', async () => {
  const app = build();
  assert.equal((await request(app).get('/api/avisos-precios')).status, 401);
  const responses = await Promise.all([
    request(app).get('/api/avisos-precios').set('Authorization', `Bearer ${token([])}`),
    request(app).get('/api/avisos-precios/resumen').set('Authorization', `Bearer ${token(['clientes'])}`),
    request(app).post('/api/avisos-precios').set('Authorization', `Bearer ${token()}`).send({ itemId: 1 }),
    request(app).post(`/api/avisos-precios/${ID}/confirmar`).set('Authorization', `Bearer ${token(['dashboard'])}`),
  ]);
  assert.deepEqual(responses.map((response) => response.status), [403, 403, 403, 403]);
});

test('dashboard readers receive tracking without access to confirmations', async () => {
  const app = build({ summary: async () => ({ pendientes: 2, confirmados: 1, recientes: [{ id: ID }] }) });
  const response = await request(app).get('/api/avisos-precios/resumen')
    .set('Authorization', `Bearer ${token(['dashboard'])}`);
  assert.equal(response.status, 200);
  assert.equal(response.body.data.pendientes, 2);
  assert.equal((await request(app).get('/api/avisos-precios')
    .set('Authorization', `Bearer ${token(['dashboard'])}`)).status, 403);
});

test('reception permission enables searchable paginated notice list', async () => {
  let filters;
  const app = build({ async list(input) { filters = input; return { avisos: [], total: 0 }; } });
  const response = await request(app).get('/api/avisos-precios?search=lapiz&status=pendientes&limit=25&offset=50')
    .set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 200);
  assert.deepEqual(filters, { search: 'lapiz', status: 'pendientes', limit: '25', offset: '50' });
});

test('admin creates a reception notice with only the allowed inputs and authenticated author', async () => {
  let created;
  const app = build({ async create(input) { created = input; return { id: ID }; } });
  const response = await request(app).post('/api/avisos-precios')
    .set('Authorization', `Bearer ${token([], 'admin')}`)
    .set('X-Request-Id', 'price-create')
    .send({ itemId: 4, precioAnterior: '10.50', precioNuevo: '12.00', nota: 'Aumento',
      idempotencyKey: ID, user: { id: 99 }, sucursalId: 'otra-sucursal', descripcion: 'Producto inventado' });
  assert.equal(response.status, 201);
  assert.equal(created.user.id, 9);
  assert.equal(created.itemId, 4);
  assert.equal(created.precioNuevo, '12.00');
  assert.equal(created.idempotencyKey, ID);
  assert.equal(created.sucursalId, undefined);
  assert.equal(created.descripcion, undefined);
});

test('confirmation cannot impersonate another branch or author from the request body', async () => {
  let confirmed;
  const app = build({ async confirm(input) { confirmed = input; return { id: ID, puedeConfirmar: false }; } });
  const response = await request(app).post(`/api/avisos-precios/${ID}/confirmar`)
    .set('Authorization', `Bearer ${token()}`)
    .send({ sucursalId: 'other-branch', user: { id: 99 }, confirmadoPor: 'Otro' });
  assert.equal(response.status, 200);
  assert.equal(confirmed.id, ID);
  assert.equal(confirmed.user.id, 9);
  assert.equal(confirmed.sucursalId, undefined);
});

test('passes public validation errors without exposing internal failures', async () => {
  const invalid = new Error('El precio nuevo debe ser mayor al anterior.');
  invalid.status = 422;
  invalid.isPublic = true;
  const app = build({ create: async () => { throw invalid; } });
  const response = await request(app).post('/api/avisos-precios')
    .set('Authorization', `Bearer ${token([], 'admin')}`).send({ itemId: 4 });
  assert.equal(response.status, 422);
  assert.equal(response.body.error, invalid.message);
});
