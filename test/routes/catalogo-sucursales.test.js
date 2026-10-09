const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { request } = require('../helpers/app');
const { createBranchCatalogRouter } = require('../../routes/catalogo-sucursales');

const secret = 'branch-catalog-route-test-secret-32-characters';
process.env.JWT_SECRET = secret;

function appWithService(service) {
  const app = express();
  app.use(express.json());
  app.use('/api/catalogo-sucursales', createBranchCatalogRouter({ service }));
  return app;
}

function token(rol = 'empleado', permisos = ['recepciones']) {
  return jwt.sign({ id: 7, rol, permisos }, secret);
}

test('búsqueda recepción permite proveedor y nombre al empleado pero deriva precios del rol', async () => {
  const lookups = [];
  const app = appWithService({ async resolveForReception(lookup) { lookups.push(lookup); return { entries: [] }; } });
  const response = await request(app).get('/api/catalogo-sucursales/recepcion')
    .query({ code: 'C1', supplierCode: 'PROV-1', name: 'Cuaderno rojo', includePrices: 'true' })
    .set('Authorization', `Bearer ${token()}`);
  assert.equal(response.status, 200);
  assert.deepEqual(lookups, [{ code: 'C1', supplierCode: 'PROV-1', name: 'Cuaderno rojo', includePrices: false }]);

  const adminResponse = await request(app).get('/api/catalogo-sucursales/recepcion')
    .query({ name: 'Cuaderno' }).set('Authorization', `Bearer ${token('admin', [])}`);
  assert.equal(adminResponse.status, 200);
  assert.equal(lookups[1].includePrices, true);
});

test('búsqueda recepción exige sesión y permiso antes de consultar sucursales', async () => {
  const app = appWithService({ async resolveForReception() { assert.fail('unauthorized query'); } });
  assert.equal((await request(app).get('/api/catalogo-sucursales/recepcion').query({ name: 'Cuaderno' })).status, 401);
  assert.equal((await request(app).get('/api/catalogo-sucursales/recepcion').query({ name: 'Cuaderno' })
    .set('Authorization', `Bearer ${token('empleado', ['catalogo'])}`)).status, 403);
});
