const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { EventEmitter } = require('node:events');

const { createApp } = require('../../app');
const { createClientesSyncRouter } = require('../../routes/clientes-sync');
const { generateCentralIdentity } = require('../../services/client-identity-service');
const { createClientDiscoveryService } = require('../../services/client-discovery-service');
const { verifySignedEnvelope } = require('../../services/client-sync-service');
const { errorHandler } = require('../../middleware/errors');
const { requestContext } = require('../../middleware/request-context');
const { request } = require('../helpers/app');

const jwtSecret = 'clientes-sync-route-secret-32-characters';
process.env.JWT_SECRET = jwtSecret;

function buildApp({ syncService, discoveryService, remoteDiscoveryService, lanAccess, apiPort }) {
  const app = express();
  app.use(requestContext);
  app.use(express.json());
  app.use('/api/clientes-sync', createClientesSyncRouter({ syncService, discoveryService, remoteDiscoveryService, lanAccess, apiPort }));
  app.use(errorHandler);
  return app;
}

function adminToken(overrides = {}) {
  return jwt.sign({ id: 1, rol: 'admin', permisos: [], ...overrides }, jwtSecret);
}

function serviceDouble(overrides = {}) {
  return {
    async configureNode() { assert.fail('unexpected configureNode call'); },
    async getStatus() { assert.fail('unexpected getStatus call'); },
    async linkBranch() { assert.fail('unexpected linkBranch call'); },
    async acceptSync() { assert.fail('unexpected acceptSync call'); },
    async createPairingCode() { assert.fail('unexpected createPairingCode call'); },
    async pairWithCentral() { assert.fail('unexpected pairWithCentral call'); },
    async start() {},
    async stop() {},
    ...overrides,
  };
}

class LifecycleSocket extends EventEmitter {
  constructor() {
    super();
    this.sent = [];
  }

  bind() {
    queueMicrotask(() => this.emit('listening'));
  }

  setBroadcast() {}

  send(packet, port, address, callback) {
    this.sent.push({ packet: Buffer.from(packet), port, address });
    callback?.();
  }

  close(callback) {
    callback?.();
  }
}

test('lets only a local administrator initialize or rename the client node without manual network identity', async () => {
  const calls = [];
  const app = buildApp({
    syncService: serviceDouble({
      async configureNode(input) {
        calls.push(input);
        return { sucursal: { nombre: input.name, rol: input.role } };
      },
    }),
    discoveryService: { discover: async () => null, async start() {} },
    lanAccess: () => true,
  });
  const body = { rol_nodo: 'central', nombre: 'Matriz', ip: '203.0.113.10', hostname: 'manual' };

  const denied = await request(app)
    .put('/api/clientes-sync/configuracion')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`)
    .send(body);
  const allowed = await request(app)
    .put('/api/clientes-sync/configuracion')
    .set('Authorization', `Bearer ${adminToken()}`)
    .send(body);

  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200, allowed.text);
  assert.deepEqual(allowed.body, {
    success: true,
    data: { sucursal: { nombre: 'Matriz', rol: 'central' } },
  });
  assert.deepEqual(calls, [{
    role: 'central',
    name: 'Matriz',
    requestId: allowed.headers['x-request-id'],
  }]);
});

test('starts sync and discovery immediately after a successful node configuration', async () => {
  const calls = [];
  const app = buildApp({
    syncService: serviceDouble({
      async configureNode(input) {
        calls.push(['configure', input.role, input.name]);
        return { sucursal: { nombre: input.name, rol: input.role } };
      },
      async stop() { calls.push(['sync-stop']); },
      async start() { calls.push(['sync-start']); },
    }),
    discoveryService: {
      async discover() { return null; },
      async stop() { calls.push(['discovery-stop']); },
      async start() { calls.push(['discovery-start']); },
    },
    lanAccess: () => true,
  });

  const response = await request(app)
    .put('/api/clientes-sync/configuracion')
    .set('Authorization', `Bearer ${adminToken()}`)
    .send({ rol_nodo: 'sucursal', nombre: 'Sucursal Norte' });

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(calls, [
    ['configure', 'sucursal', 'Sucursal Norte'],
    ['sync-stop'],
    ['discovery-stop'],
    ['sync-start'],
    ['discovery-start'],
  ]);
});

test('configuration recovers discovery after missing identity and reloads a renamed announcement', async () => {
  const identity = generateCentralIdentity();
  const sockets = [];
  let configuration;
  const discoveryService = createClientDiscoveryService({
    createSocket() {
      const socket = new LifecycleSocket();
      sockets.push(socket);
      return socket;
    },
    async getConfiguration() {
      if (!configuration) throw new Error('No hay identidad LAN configurada.');
      return configuration;
    },
    networkInterfaces: () => ({
      Ethernet: [{
        family: 'IPv4',
        internal: false,
        address: '192.168.40.10',
        netmask: '255.255.255.0',
      }],
    }),
    setIntervalFn: () => ({ unref() {} }),
    clearIntervalFn: () => {},
    now: () => 1_786_723_200_000,
  });
  await assert.rejects(discoveryService.start(), /identidad LAN/i);
  const syncService = serviceDouble({
    async configureNode({ role, name }) {
      configuration = {
        rol_nodo: role,
        sucursal_nombre: name,
        central_fingerprint: identity.fingerprint,
        central_public_key: identity.publicKey,
        central_private_key: identity.privateKey,
      };
      return { sucursal: { nombre: name, rol: role } };
    },
  });
  const app = buildApp({ syncService, discoveryService, lanAccess: () => true });
  const token = adminToken();

  const initialized = await request(app)
    .put('/api/clientes-sync/configuracion')
    .set('Authorization', `Bearer ${token}`)
    .send({ rol_nodo: 'central', nombre: 'Central Inicial' });
  const renamed = await request(app)
    .put('/api/clientes-sync/configuracion')
    .set('Authorization', `Bearer ${token}`)
    .send({ rol_nodo: 'central', nombre: 'Central Vigente' });

  assert.equal(initialized.status, 200, initialized.text);
  assert.equal(renamed.status, 200, renamed.text);
  assert.equal(sockets.length, 2);
  const initialEnvelope = JSON.parse(sockets[0].sent[0].packet.toString('utf8'));
  const initialAnnouncement = verifySignedEnvelope({
    envelope: initialEnvelope,
    publicKey: identity.publicKey,
    expectedType: 'clientes-central-announcement',
    now: 1_786_723_200_000,
  });
  assert.equal(initialAnnouncement.centralName, 'Central Inicial');
  const latestEnvelope = JSON.parse(sockets[1].sent[0].packet.toString('utf8'));
  const latestAnnouncement = verifySignedEnvelope({
    envelope: latestEnvelope,
    publicKey: identity.publicKey,
    expectedType: 'clientes-central-announcement',
    now: 1_786_723_200_000,
  });
  assert.equal(latestAnnouncement.centralName, 'Central Vigente');
  await discoveryService.stop();
});

test('returns only safe local sync status to an authenticated clients user', async () => {
  const calls = [];
  const safeStatus = {
    configuracionRequerida: false,
    sucursal: { nombre: 'Sucursal Norte', rol: 'sucursal' },
    centralVinculada: true,
    centralFingerprint: 'a'.repeat(64),
    estado: 'offline',
    pendientes: 3,
    conflictos: 1,
    centralesDetectadas: [],
  };
  const serviceStatus = {
    ...safeStatus,
    sucursal: { id: 'branch-id', ...safeStatus.sucursal },
    ultimaSincronizacion: '2026-08-15T10:00:00.000Z',
    privateKey: 'must-not-leak',
  };
  const app = buildApp({
    syncService: serviceDouble({
      async getStatus() {
        calls.push('status');
        return serviceStatus;
      },
    }),
    discoveryService: { discover: async () => null },
    lanAccess: () => true,
  });

  const anonymous = await request(app).get('/api/clientes-sync/estado');
  const statusAliasAnonymous = await request(app).get('/api/clientes-sync/status');
  const denied = await request(app)
    .get('/api/clientes-sync/estado')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: [] })}`);
  const allowed = await request(app)
    .get('/api/clientes-sync/estado')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);
  const statusAliasAllowed = await request(app)
    .get('/api/clientes-sync/status')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);

  assert.equal(anonymous.status, 401);
  assert.equal(statusAliasAnonymous.status, 401);
  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200, allowed.text);
  assert.equal(statusAliasAllowed.status, 200, statusAliasAllowed.text);
  assert.deepEqual(allowed.body, { success: true, data: safeStatus });
  assert.deepEqual(statusAliasAllowed.body, { success: true, data: safeStatus });
  assert.deepEqual(calls, ['status', 'status']);
  assert.equal(JSON.stringify(allowed.body).includes('private_key'), false);
  assert.equal(JSON.stringify(allowed.body).includes('credential'), false);
  assert.equal(JSON.stringify(allowed.body).includes('192.168.'), false);
});

test('publishes only safe ephemeral central candidates in the local status', async () => {
  const app = buildApp({
    syncService: serviceDouble({
      async getStatus() {
        return {
          configuracionRequerida: false,
          sucursal: { nombre: 'Sucursal Norte', rol: 'sucursal' },
          centralVinculada: false,
          centralFingerprint: null,
          estado: 'sin-vincular',
        };
      },
    }),
    discoveryService: {
      async discover() { return null; },
      listCandidates() {
        return [{
          name: 'Central Matriz',
          fingerprint: 'b'.repeat(64),
          seenAt: 1_786_723_200_000,
          address: '192.168.80.20',
          centralPublicKey: 'must-not-leak',
        }];
      },
    },
    lanAccess: () => true,
  });

  const response = await request(app)
    .get('/api/clientes-sync/estado')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.body.data.centralesDetectadas, [{
    name: 'Central Matriz',
    fingerprint: 'b'.repeat(64),
    seenAt: 1_786_723_200_000,
    network: 'local',
  }]);
  assert.doesNotMatch(response.text, /192\.168\.80\.20|must-not-leak/);
});

test('publishes a Tailscale-discovered Central without exposing its private network address', async () => {
  const app = buildApp({
    syncService: serviceDouble({
      async getStatus() {
        return { sucursal: { nombre: 'Sucursal Remota', rol: 'sucursal' }, estado: 'sin-vincular' };
      },
    }),
    discoveryService: { listCandidates: () => [] },
    remoteDiscoveryService: {
      async refresh() {},
      listCandidates: () => [{
        name: 'Central Matriz',
        fingerprint: 'c'.repeat(64),
        network: 'privada',
        seenAt: 1_786_723_200_000,
        address: '100.90.10.4',
      }],
    },
    lanAccess: () => true,
  });

  const response = await request(app)
    .get('/api/clientes-sync/estado')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);

  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.body.data.centralesDetectadas, [{
    name: 'Central Matriz',
    fingerprint: 'c'.repeat(64),
    network: 'privada',
    seenAt: 1_786_723_200_000,
  }]);
  assert.doesNotMatch(response.text, /100\.90\.10\.4/);
});

test('returns a signed central announcement only through the private sync boundary', async () => {
  const envelope = { payload: { type: 'clientes-central-announcement' }, signature: 'signed' };
  const allowed = buildApp({
    syncService: serviceDouble({ async createNetworkAnnouncement(input) { return { ...envelope, apiPort: input.apiPort }; } }),
    discoveryService: {},
    lanAccess: () => true,
    apiPort: 4312,
  });
  const denied = buildApp({
    syncService: serviceDouble({ async createNetworkAnnouncement() { assert.fail('must not announce outside a private network'); } }),
    discoveryService: {},
    lanAccess: () => false,
  });

  const response = await request(allowed).get('/api/clientes-sync/anuncio');
  assert.equal(response.status, 200, response.text);
  assert.deepEqual(response.body, { ...envelope, apiPort: 4312 });
  assert.equal((await request(denied).get('/api/clientes-sync/anuncio')).status, 403);
});

test('reports setup required without leaking node identity details', async () => {
  const app = buildApp({
    syncService: serviceDouble({
      async getStatus() {
        return {
          configuracionRequerida: true,
          sucursal: null,
          privateKey: 'must-not-leak',
        };
      },
    }),
    discoveryService: { discover: async () => null },
    lanAccess: () => true,
  });

  const response = await request(app)
    .get('/api/clientes-sync/estado')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);

  assert.equal(response.status, 200, response.text);
  assert.equal(response.body.data.configuracionRequerida, true);
  assert.equal('privateKey' in response.body.data, false);
});

test('mounts the LAN pairing route in the main application', async () => {
  const response = await request(createApp())
    .post('/api/clientes-sync/vincular')
    .send({});

  assert.notEqual(response.status, 404);
  assert.ok([400, 422].includes(response.status), response.text);
});

test('forwards signed pairing and sync envelopes without requiring a browser JWT', async () => {
  const calls = [];
  const app = buildApp({
    syncService: serviceDouble({
      async linkBranch(input) {
        calls.push(['link', input]);
        return { payload: { type: 'clientes-link-response' }, signature: 'central-signature' };
      },
      async acceptSync(input) {
        calls.push(['sync', input]);
        return { payload: { type: 'clientes-sync-response' }, signature: 'central-signature' };
      },
    }),
    discoveryService: { discover: async () => null },
  });
  const linkEnvelope = {
    payload: { type: 'clientes-link-request', branchId: 'branch-id' },
    signature: 'branch-signature',
  };
  const syncEnvelope = {
    payload: { type: 'clientes-sync-request', operations: [] },
    signature: 'branch-signature',
  };

  const linked = await request(app)
    .post('/api/clientes-sync/vincular')
    .send(linkEnvelope);
  const synchronized = await request(app)
    .post('/api/clientes-sync/sincronizar')
    .send(syncEnvelope);

  assert.equal(linked.status, 201, linked.text);
  assert.equal(synchronized.status, 200, synchronized.text);
  assert.deepEqual(calls, [
    ['link', { envelope: linkEnvelope, requestId: linked.headers['x-request-id'] }],
    ['sync', { envelope: syncEnvelope, requestId: synchronized.headers['x-request-id'] }],
  ]);
  assert.equal(linked.body.signature, 'central-signature');
  assert.equal(synchronized.body.signature, 'central-signature');
});

test('rejects machine-to-machine pairing and sync from a non-LAN socket before service access', async () => {
  const app = buildApp({
    syncService: serviceDouble(),
    discoveryService: { discover: async () => null },
    lanAccess: () => false,
  });

  const responses = await Promise.all([
    request(app).post('/api/clientes-sync/vincular').send({ payload: {}, signature: 'x' }),
    request(app).post('/api/clientes-sync/sincronizar').send({ payload: {}, signature: 'x' }),
  ]);

  assert.deepEqual(responses.map((response) => response.status), [403, 403]);
  assert.ok(responses.every((response) => /LAN|local|denegado/i.test(response.body.error)));
});

test('limits manual discovery to local administrators while returning only a volatile endpoint', async () => {
  const calls = [];
  const endpoint = {
    address: '192.168.20.5',
    port: 4312,
    centralFingerprint: 'a'.repeat(64),
  };
  const app = buildApp({
    syncService: serviceDouble(),
    discoveryService: {
      async discover(input) {
        calls.push(['discover', input]);
        return endpoint;
      },
    },
  });

  const denied = await request(app)
    .post('/api/clientes-sync/descubrir')
    .set('Authorization', `Bearer ${adminToken({ rol: 'empleado', permisos: ['clientes'] })}`);
  const allowed = await request(app)
    .post('/api/clientes-sync/descubrir')
    .set('Authorization', `Bearer ${adminToken()}`)
    .send({
      codigo_vinculo: 'signed-link-code',
      central_fingerprint: 'a'.repeat(64),
    });

  assert.equal(denied.status, 403);
  assert.equal(allowed.status, 200, allowed.text);
  assert.deepEqual(allowed.body.data, endpoint);
  assert.deepEqual(calls, [[
    'discover',
    {
      linkCode: 'signed-link-code',
      expectedCentralFingerprint: 'a'.repeat(64),
    },
  ]]);
});

test('lets only an administrator generate and consume a link code without forwarding a manual IP', async () => {
  const calls = [];
  const app = buildApp({
    syncService: serviceDouble({
      async createPairingCode(input) {
        calls.push(['code', input]);
        return { code: 'signed-link-code' };
      },
      async pairWithCentral(input) {
        calls.push(['pair', input]);
        return { centralId: 'central-id', centralFingerprint: 'a'.repeat(64) };
      },
    }),
    discoveryService: { discover: async () => null },
  });
  const token = adminToken();

  const code = await request(app)
    .post('/api/clientes-sync/codigo-vinculo')
    .set('Authorization', `Bearer ${token}`);
  const paired = await request(app)
    .post('/api/clientes-sync/emparejar')
    .set('Authorization', `Bearer ${token}`)
    .send({
      codigo_vinculo: 'signed-link-code',
      nombre_sucursal: 'Sucursal Norte',
      automatico: true,
      central_fingerprint: 'a'.repeat(64),
      ip: '203.0.113.20',
      hostname: 'manual-central',
    });

  assert.equal(code.status, 200, code.text);
  assert.equal(code.body.data.code, 'signed-link-code');
  assert.equal(paired.status, 200, paired.text);
  assert.deepEqual(calls, [
    ['code', { requestId: code.headers['x-request-id'] }],
    ['pair', {
      linkCode: 'signed-link-code',
      branchName: 'Sucursal Norte',
      expectedCentralFingerprint: 'a'.repeat(64),
      requestId: paired.headers['x-request-id'],
    }],
  ]);
});

test('returns public sync validation errors without leaking internal details', async () => {
  const error = Object.assign(new Error('El lote excede el límite de 100 operaciones.'), {
    status: 422,
    isPublic: true,
  });
  const app = buildApp({
    syncService: serviceDouble({ async acceptSync() { throw error; } }),
    discoveryService: { discover: async () => null },
  });

  const response = await request(app)
    .post('/api/clientes-sync/sincronizar')
    .send({ payload: {}, signature: 'invalid' });

  assert.equal(response.status, 422);
  assert.match(response.body.error, /lote.*l[ií]mite/i);
  assert.ok(response.body.requestId);
});
