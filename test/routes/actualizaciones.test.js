const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { request } = require('../helpers/app');
const { requestContext } = require('../../middleware/request-context');
const { errorHandler } = require('../../middleware/errors');
const { createActualizacionesRouter } = require('../../routes/actualizaciones');

const jwtSecret = 'system-update-tests-secret-at-least-32-characters';
process.env.JWT_SECRET = jwtSecret;
const targetCommit = 'b'.repeat(40);

function token(rol, permisos = []) {
  return jwt.sign({ id: 7, rol, permisos }, jwtSecret);
}

function appFor(service) {
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use('/api/actualizaciones', createActualizacionesRouter({ service }));
  app.use(errorHandler);
  return app;
}

function serviceRecorder() {
  const calls = [];
  return {
    calls,
    async status() { calls.push(['status']); return { installed: { commit: 'a'.repeat(40) }, history: [] }; },
    async check() { calls.push(['check']); return { available: { commit: targetCommit } }; },
    async install(options) { calls.push(['install', options]); return { job: { id: 'job-fixture', status: 'queued' } }; },
  };
}

const endpoints = [
  ['get', '/api/actualizaciones'],
  ['post', '/api/actualizaciones/comprobar'],
  ['post', '/api/actualizaciones/instalar'],
];

test('system update routes require a bearer token before invoking their service', async () => {
  const service = serviceRecorder();
  const app = appFor(service);
  for (const [method, url] of endpoints) {
    const response = await request(app)[method](url).send({ targetCommit });
    assert.equal(response.status, 401, `${method} ${url}`);
  }
  assert.deepEqual(service.calls, []);
});

test('employees cannot access system updates even with a forged module permission', async () => {
  for (const permisos of [[], ['actualizaciones'], ['clientes-configuracion', 'actualizaciones']]) {
    const service = serviceRecorder();
    const app = appFor(service);
    for (const [method, url] of endpoints) {
      const response = await request(app)[method](url)
        .set('Authorization', `Bearer ${token('empleado', permisos)}`)
        .send({ targetCommit });
      assert.equal(response.status, 403, `${method} ${url} with ${permisos}`);
      assert.deepEqual(response.body, { success: false, error: 'Acceso denegado.' });
    }
    assert.deepEqual(service.calls, []);
  }
});

test('administrators can inspect and explicitly check the configured update source', async () => {
  const service = serviceRecorder();
  const app = appFor(service);
  const auth = `Bearer ${token('admin')}`;
  const status = await request(app).get('/api/actualizaciones').set('Authorization', auth);
  assert.equal(status.status, 200);
  assert.equal(status.body.success, true);
  assert.equal(status.body.data.installed.commit, 'a'.repeat(40));
  const check = await request(app).post('/api/actualizaciones/comprobar').set('Authorization', auth).send({});
  assert.equal(check.status, 200);
  assert.equal(check.body.data.available.commit, targetCommit);
  assert.deepEqual(service.calls, [['status'], ['check']]);
});

test('install rejects client-provided repositories, directories or commands before invoking its service', async () => {
  const service = serviceRecorder();
  const app = appFor(service);
  const response = await request(app).post('/api/actualizaciones/instalar')
    .set('Authorization', `Bearer ${token('admin')}`)
    .send({ targetCommit, repository: 'attacker/repository', branch: 'unsafe', command: 'unsafe', appRoot: '/outside' });
  assert.equal(response.status, 400);
  assert.deepEqual(service.calls, []);
});

test('install queues exactly the selected commit for an administrator', async () => {
  const service = serviceRecorder();
  const response = await request(appFor(service)).post('/api/actualizaciones/instalar')
    .set('Authorization', `Bearer ${token('admin')}`)
    .send({ targetCommit });
  assert.equal(response.status, 202);
  assert.equal(response.body.data.job.id, 'job-fixture');
  assert.deepEqual(service.calls, [['install', { targetCommit }]]);
});

test('route errors preserve public update conflicts and correlate the request', async () => {
  const service = serviceRecorder();
  service.install = async () => {
    const error = new Error('Ya hay una actualización en curso.');
    error.status = 409;
    error.isPublic = true;
    throw error;
  };
  const response = await request(appFor(service)).post('/api/actualizaciones/instalar')
    .set('Authorization', `Bearer ${token('admin')}`)
    .send({ targetCommit });
  assert.equal(response.status, 409);
  assert.equal(response.body.error, 'Ya hay una actualización en curso.');
  assert.equal(typeof response.body.requestId, 'string');
});

test('unexpected update errors do not reveal internal paths, credentials or remote diagnostics', async () => {
  const service = serviceRecorder();
  service.check = async () => { throw new Error('private-test-error'); };
  const response = await request(appFor(service)).post('/api/actualizaciones/comprobar')
    .set('Authorization', `Bearer ${token('admin')}`)
    .send({});
  assert.equal(response.status, 500);
  assert.equal(response.body.success, false);
  assert.equal(response.body.error, 'Ocurrió un error interno.');
  assert.equal(typeof response.body.requestId, 'string');
  assert.equal(JSON.stringify(response.body).includes('private-test-error'), false);
});
