const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');

const { createApp } = require('../../app');
const { createClientesRouter } = require('../../routes/clientes');
const { request } = require('../helpers/app');
const { errorHandler } = require('../../middleware/errors');
const { requestContext } = require('../../middleware/request-context');

const jwtSecret = 'clientes-routes-test-secret-32-characters';
process.env.JWT_SECRET = jwtSecret;
const CLIENT_ID = '7b34f30e-31e8-44f5-9db3-d81220d10070';

function authToken({ rol = 'empleado', permisos = ['clientes'], id = 7 } = {}) {
  return jwt.sign({ id, rol, permisos }, jwtSecret);
}

function buildApp(clientesService) {
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use('/api/clientes', createClientesRouter({ clientesService }));
  app.use(errorHandler);
  return app;
}

function serviceDouble(overrides = {}) {
  const unexpected = async (name) => assert.fail(`unexpected service call: ${name}`);
  return {
    listClientes: () => unexpected('listClientes'),
    rankClientes: () => unexpected('rankClientes'),
    getCliente: () => unexpected('getCliente'),
    createCliente: () => unexpected('createCliente'),
    updateCliente: () => unexpected('updateCliente'),
    deactivateCliente: () => unexpected('deactivateCliente'),
    deleteCliente: () => unexpected('deleteCliente'),
    listPurchases: () => unexpected('listPurchases'),
    registerPurchase: () => unexpected('registerPurchase'),
    ...overrides
  };
}

test('mounts the clients router in the application and protects it with authentication', async () => {
  const response = await request(createApp()).get('/api/clientes');

  assert.equal(response.status, 401);
  assert.match(response.body.error, /token|acceso/i);
});

test('denies users without the clientes permission before calling the service', async () => {
  const app = buildApp(serviceDouble());
  const token = authToken({ permisos: [] });

  const responses = await Promise.all([
    request(app).get('/api/clientes').set('Authorization', `Bearer ${token}`),
    request(app).post('/api/clientes').set('Authorization', `Bearer ${token}`).send({ nombre: 'Ana' })
  ]);

  assert.deepEqual(responses.map((response) => response.status), [403, 403]);
  assert.ok(responses.every(response => !Object.hasOwn(response.body, 'resumen')));
});

test('returns a searchable paginated client list to an authorized user', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async listClientes(filters) {
      calls.push(filters);
      return {
        data: [{ id: CLIENT_ID, nombre: 'Ana', activo: true }],
        paginacion: { pagina: 2, limite: 25, total: 1, totalPaginas: 1 }
      };
    }
  }));

  const response = await request(app)
    .get('/api/clientes?pagina=2&limite=25&buscar=Ana&activo=todos')
    .set('Authorization', `Bearer ${authToken()}`);

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(calls, [{ pagina: '2', limite: '25', buscar: 'Ana', activo: 'todos' }]);
  assert.equal(response.body.data[0].nombre, 'Ana');
  assert.equal(response.body.paginacion.pagina, 2);
});

test('returns admin client detail and paginated purchases through protected read routes', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async getCliente(input) {
      calls.push(['detail', input]);
      return { id: input.clienteId, nombre: 'Ana', activo: true };
    },
    async listPurchases(input) {
      calls.push(['purchases', input]);
      return {
        data: [{ id: 'purchase-id', cliente_id: input.clienteId, total: 25 }],
        paginacion: { pagina: 2, limite: 10, total: 11, totalPaginas: 2 }
      };
    }
  }));
  const token = authToken({ rol: 'admin', permisos: [] });

  const detail = await request(app)
    .get(`/api/clientes/${CLIENT_ID}`)
    .set('Authorization', `Bearer ${token}`);
  const purchases = await request(app)
    .get(`/api/clientes/${CLIENT_ID}/compras?pagina=2&limite=10`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(detail.status, 200, detail.text);
  assert.equal(purchases.status, 200, purchases.text);
  assert.deepEqual(calls, [
    ['detail', { clienteId: CLIENT_ID, includeAdminDetails: true }],
    ['purchases', { clienteId: CLIENT_ID, pagina: '2', limite: '10' }]
  ]);
  assert.equal(purchases.body.paginacion.total, 11);
});

test('redacts audit and purchase statistics from every employee customer response', async () => {
  const basicCustomer = {
    id: CLIENT_ID, nombre: 'Ana', telefono: '555-0101', correo: 'ana@example.com',
    notas: 'Prefiere WhatsApp', activo: true, version: 2
  };
  const completeCustomer = {
    ...basicCustomer,
    origen_sucursal_id: 'private-branch',
    origen_sucursal_nombre: 'Sucursal privada',
    registrado_por_nombre: 'Admin local',
    registrado_por_usuario: 'admin',
    registrado_en: '2026-08-01 10:00:00',
    creado_en: '2026-08-01 10:00:00',
    actualizado_en: '2026-08-15 11:00:00',
    estadisticas: { totalCompras: 26, totalGastado: 663, ticketPromedio: 25.5, ultimaCompra: '2026-08-15 12:00:00' },
    _registro: { nombre: 'Private sync metadata' }
  };
  const app = buildApp(serviceDouble({
    async listClientes() {
      return { data: [completeCustomer], paginacion: { pagina: 1, limite: 25, total: 1, totalPaginas: 1 } };
    },
    async getCliente(input) {
      assert.equal(input.includeAdminDetails, false);
      return completeCustomer;
    },
    async createCliente() { return completeCustomer; },
    async updateCliente() { return completeCustomer; },
    async deactivateCliente() { return completeCustomer; }
  }));
  const token = authToken();
  const responses = await Promise.all([
    request(app).get('/api/clientes').set('Authorization', `Bearer ${token}`),
    request(app).get(`/api/clientes/${CLIENT_ID}`).set('Authorization', `Bearer ${token}`),
    request(app).post('/api/clientes').set('Authorization', `Bearer ${token}`).send({ nombre: 'Ana' }),
    request(app).put(`/api/clientes/${CLIENT_ID}`).set('Authorization', `Bearer ${token}`).send({ nombre: 'Ana' }),
    request(app).post(`/api/clientes/${CLIENT_ID}/desactivar`).set('Authorization', `Bearer ${token}`)
  ]);

  assert.deepEqual(responses.map((response) => response.status), [200, 200, 201, 200, 200]);
  assert.deepEqual(responses[0].body.data, [basicCustomer]);
  for (const response of responses.slice(1)) assert.deepEqual(response.body.data, basicCustomer);
});

test('preserves client audit and statistics data for administrators', async () => {
  const completeCustomer = {
    id: CLIENT_ID, nombre: 'Ana', origen_sucursal_id: 'private-branch',
    origen_sucursal_nombre: 'Sucursal privada', registrado_por_nombre: 'Admin local',
    creado_en: '2026-08-01 10:00:00', actualizado_en: '2026-08-15 11:00:00',
    estadisticas: { totalCompras: 26, totalGastado: 663, ticketPromedio: 25.5, ultimaCompra: null }
  };
  const app = buildApp(serviceDouble({
    async listClientes() { return { data: [completeCustomer] }; },
    async getCliente(input) {
      assert.equal(input.includeAdminDetails, true);
      return completeCustomer;
    }
  }));
  const token = authToken({ rol: 'admin', permisos: [] });
  const list = await request(app).get('/api/clientes').set('Authorization', `Bearer ${token}`);
  const detail = await request(app).get(`/api/clientes/${CLIENT_ID}`).set('Authorization', `Bearer ${token}`);

  assert.equal(list.status, 200, list.text);
  assert.equal(detail.status, 200, detail.text);
  assert.deepEqual(list.body.data, [completeCustomer]);
  assert.deepEqual(detail.body.data, completeCustomer);
});

test('denies employees access to customer ranking and historical purchases before calling the service', async () => {
  const app = buildApp(serviceDouble());
  const token = authToken({ permisos: ['clientes', 'clientes-configuracion'] });
  const responses = await Promise.all([
    request(app).get('/api/clientes/ranking').set('Authorization', `Bearer ${token}`),
    request(app).get(`/api/clientes/${CLIENT_ID}/compras`).set('Authorization', `Bearer ${token}`)
  ]);

  assert.deepEqual(responses.map((response) => response.status), [403, 403]);
  assert.ok(responses.every(response => !Object.hasOwn(response.body, 'resumen')));
});

test('returns paginated customer ranking to an admin and routes it before client detail', async () => {
  const calls = [];
  const ranking = {
    data: [{ id: CLIENT_ID, nombre: 'Ana', activo: true, estadisticas: { totalCompras: 26, totalGastado: 663, ticketPromedio: 25.5, ultimaCompra: null } }],
    paginacion: { pagina: 2, limite: 25, total: 30, totalPaginas: 2 },
    resumen: { clientesConCompras: 30, totalCompras: 260, totalGastado: 6630.5, ticketPromedio: 25.501923, ultimaCompra: '2026-10-01 12:00:00' }
  };
  const app = buildApp(serviceDouble({
    async rankClientes(input) { calls.push(input); return ranking; }
  }));
  const response = await request(app)
    .get('/api/clientes/ranking?pagina=2&limite=25&buscar=Ana&activo=todos')
    .set('Authorization', `Bearer ${authToken({ rol: 'admin', permisos: [] })}`);

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(calls, [{ pagina: '2', limite: '25', buscar: 'Ana', activo: 'todos' }]);
  assert.deepEqual(response.body, { success: true, ...ranking });
});

test('creates and edits clients without forwarding a browser-selected branch', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async createCliente(input) {
      calls.push(['create', input]);
      return { id: CLIENT_ID, nombre: input.nombre, activo: true, version: 1 };
    },
    async updateCliente(input) {
      calls.push(['update', input]);
      return { id: input.clienteId, nombre: input.nombre, activo: true, version: 2 };
    }
  }));
  const token = authToken({ id: 27 });

  const created = await request(app)
    .post('/api/clientes')
    .set('Authorization', `Bearer ${token}`)
    .send({ nombre: 'Ana', sucursal_id: 'browser-branch', origen_sucursal_id: 'browser-origin' });
  const updated = await request(app)
    .put(`/api/clientes/${CLIENT_ID}`)
    .set('Authorization', `Bearer ${token}`)
    .send({ nombre: 'Ana López', sucursal_id: 'browser-branch' });

  assert.equal(created.status, 201, created.text);
  assert.equal(updated.status, 200, updated.text);
  assert.deepEqual(calls, [
    ['create', {
      nombre: 'Ana',
      telefono: undefined,
      correo: undefined,
      notas: undefined,
      actorId: 27,
      requestId: created.headers['x-request-id']
    }],
    ['update', {
      clienteId: CLIENT_ID,
      nombre: 'Ana López',
      telefono: undefined,
      correo: undefined,
      notas: undefined,
      actorId: 27,
      requestId: updated.headers['x-request-id']
    }]
  ]);
});

test('deactivates clients through a write-protected route and denies employee deletion', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async deactivateCliente(input) {
      calls.push(input);
      return { id: input.clienteId, activo: false, version: 3 };
    }
  }));
  const token = authToken({ id: 30 });

  const deactivated = await request(app)
    .post(`/api/clientes/${CLIENT_ID}/desactivar`)
    .set('Authorization', `Bearer ${token}`);
  const deletion = await request(app)
    .delete(`/api/clientes/${CLIENT_ID}`)
    .set('Authorization', `Bearer ${token}`);

  assert.equal(deactivated.status, 200, deactivated.text);
  assert.deepEqual(calls, [{
    clienteId: CLIENT_ID,
    actorId: 30,
    requestId: deactivated.headers['x-request-id']
  }]);
  assert.equal(deletion.status, 403);
});

test('allows administrators to delete a duplicate customer without forwarding browser-supplied actor or branch', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async deleteCliente(input) {
      calls.push(input);
      return { id: input.clienteId, eliminado: true };
    }
  }));
  const response = await request(app)
    .delete(`/api/clientes/${CLIENT_ID}`)
    .set('Authorization', `Bearer ${authToken({ rol: 'admin', permisos: [], id: 31 })}`)
    .send({ actorId: 800, sucursal_id: 'browser-branch', eliminar_compras: true });

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.body, { success: true, data: { id: CLIENT_ID, eliminado: true } });
  assert.deepEqual(calls, [{ clienteId: CLIENT_ID, actorId: 31, requestId: response.headers['x-request-id'] }]);
});

test('does not allow a customer permission to bypass administrator-only deletion', async () => {
  const app = buildApp(serviceDouble());
  const response = await request(app)
    .delete(`/api/clientes/${CLIENT_ID}`)
    .set('Authorization', `Bearer ${authToken({ permisos: ['clientes', 'clientes-configuracion'] })}`);

  assert.equal(response.status, 403);
});

test('registers purchases with optional folios without forwarding a browser-selected branch', async () => {
  const calls = [];
  const app = buildApp(serviceDouble({
    async registerPurchase(input) {
      calls.push(input);
      return { id: 'purchase-id', cliente_id: input.clienteId, folio_ticket: input.folio_ticket };
    }
  }));
  const token = authToken({ id: 31 });

  const withFolio = await request(app)
    .post(`/api/clientes/${CLIENT_ID}/compras`)
    .set('Authorization', `Bearer ${token}`)
    .send({ folio_ticket: 'T-100', total: 50, detalle: [{ sku: 'A' }], sucursal_id: 'browser-branch' });
  const withoutFolio = await request(app)
    .post(`/api/clientes/${CLIENT_ID}/compras`)
    .set('Authorization', `Bearer ${token}`)
    .send({ total: 25 });

  assert.equal(withFolio.status, 201, withFolio.text);
  assert.equal(withoutFolio.status, 201, withoutFolio.text);
  assert.equal(calls.some((call) => Object.hasOwn(call, 'sucursal_id')), false);
  assert.deepEqual(calls, [
    {
      clienteId: CLIENT_ID,
      folio_ticket: 'T-100',
      total: 50,
      detalle: [{ sku: 'A' }],
      fecha_compra: undefined,
      actorId: 31,
      requestId: withFolio.headers['x-request-id']
    },
    {
      clienteId: CLIENT_ID,
      folio_ticket: undefined,
      total: 25,
      detalle: undefined,
      fecha_compra: undefined,
      actorId: 31,
      requestId: withoutFolio.headers['x-request-id']
    }
  ]);
});

test('maps public duplicate-folio service errors without leaking internals', async () => {
  const duplicate = Object.assign(new Error('El folio ya existe en esta sucursal.'), {
    status: 409,
    isPublic: true
  });
  const app = buildApp(serviceDouble({
    async registerPurchase() { throw duplicate; }
  }));

  const response = await request(app)
    .post(`/api/clientes/${CLIENT_ID}/compras`)
    .set('Authorization', `Bearer ${authToken()}`)
    .send({ folio_ticket: 'T-100', total: 10 });

  assert.equal(response.status, 409);
  assert.match(response.body.error, /folio/i);
  assert.ok(response.body.requestId);
});


test('monthly analytics is administrator-only even with employee customer permission', async () => {
  let calls=0;
  const app=buildApp(serviceDouble({async purchaseAnalytics(input){calls++;return input;}}));
  const forbidden=await request(app).get('/api/clientes/analisis').set('Authorization',`Bearer ${authToken()}`);
  assert.equal(forbidden.status,403);
  assert.equal(calls,0);
  const allowed=await request(app).get(`/api/clientes/analisis?clienteId=${CLIENT_ID}&buscar=Ana&activo=1`).set('Authorization',`Bearer ${authToken({rol:'admin'})}`);
  assert.equal(allowed.status,200);
  assert.deepEqual(allowed.body.data,{clienteId:CLIENT_ID,buscar:'Ana',activo:'1'});
});

test('month parameter reaches admin ranking, customer statistics and purchase history', async () => {
  const calls=[];
  const app=buildApp(serviceDouble({
    async rankClientes(input){calls.push(input);return {data:[],paginacion:{},resumen:{}};},
    async getCliente(input){calls.push(input);return {id:CLIENT_ID,nombre:'Ana'};},
    async listPurchases(input){calls.push(input);return {data:[],paginacion:{}};},
  }));
  for (const suffix of ['ranking',CLIENT_ID,`${CLIENT_ID}/compras`]) {
    const result=await request(app).get(`/api/clientes/${suffix}?mes=2025-06`).set('Authorization',`Bearer ${authToken({rol:'admin'})}`);
    assert.equal(result.status,200);
  }
  assert.ok(calls.every(input=>input.mes==='2025-06'));
  calls.length=0;
  await request(app).get(`/api/clientes/${CLIENT_ID}?mes=bad`).set('Authorization',`Bearer ${authToken()}`);
  assert.equal(calls[0].includeAdminDetails,false);
  assert.equal(Object.hasOwn(calls[0],'mes'),false);
});
