const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const {
  generateBranchIdentity,
  generateCentralIdentity,
  issueBranchCredential,
} = require('../../services/client-identity-service');
const {
  createClientSyncService,
  createSqlSyncStore,
  signEnvelope,
  verifySignedEnvelope,
} = require('../../services/client-sync-service');

const NOW = 1_791_244_800_000;
const CENTRAL_ID = 'dd26d267-52e7-4b90-b1ee-c53289448be0';
const BRANCH_ID = 'b7cbf73a-d143-4be7-9504-2668760da581';
const REQUEST_ID = '0b020b53-c886-4e70-97c1-ea852e0abe45';
const NOTICE_ID = '5578afe3-8f2c-4b76-8fa7-daa06ec25e26';
const OPERATION_ID = '113c8f99-edbb-407f-b8bf-a7b1c79d85d1';

function fixture(role = 'central') {
  const central = generateCentralIdentity();
  const branch = generateBranchIdentity();
  const credential = issueBranchCredential({
    privateKey: central.privateKey,
    centralFingerprint: central.fingerprint,
    branchId: BRANCH_ID,
    branchPublicKey: branch.publicKey,
    now: NOW - 1_000,
  });
  const configuration = {
    sucursal_id: role === 'central' ? CENTRAL_ID : BRANCH_ID,
    rol_nodo: role,
    central_fingerprint: central.fingerprint,
    central_public_key: central.publicKey,
    central_private_key: role === 'central' ? central.privateKey : null,
    sucursal_public_key: branch.publicKey,
    sucursal_private_key: branch.privateKey,
    sucursal_credential: credential,
    ultimo_cursor_recibido: 0,
  };
  const linkedBranch = {
    id: BRANCH_ID, nombre: 'Sucursal Norte', rol_nodo: 'sucursal',
    public_key: branch.publicKey, credential, activo: 1,
  };
  const state = {
    configuration, linkedBranch, writes: [], pendingClientOperations: [],
    commits: 0, rollbacks: 0, acquisitions: 0,
  };
  let staged;
  const trace = [];

  async function execute(sql, parameters = [], transactional = false) {
    const current = transactional ? staged : state;
    trace.push({ sql, transactional });
    if (/FROM cliente_configuracion AS configuracion/.test(sql)) {
      return [[{ ...current.configuration }], []];
    }
    if (/FROM sucursales WHERE id = \?/.test(sql)) {
      return [[{ ...current.linkedBranch }], []];
    }
    if (/FROM cliente_operaciones_sync/.test(sql)) {
      if (/COUNT\(\*\)/.test(sql)) return [[{ total: current.pendingClientOperations.length }], []];
      return /estado = 'pendiente'/.test(sql) ? [current.pendingClientOperations, []] : [[], []];
    }
    if (/UPDATE cliente_operaciones_sync/.test(sql)) {
      current.pendingClientOperations = current.pendingClientOperations.filter((entry) => !parameters.includes(entry.id));
    } else if (/UPDATE sucursales[\s\S]*SET credential/.test(sql)) {
      current.linkedBranch.credential = parameters[0];
    } else if (/UPDATE cliente_configuracion/.test(sql)) {
      current.configuration.sucursal_credential = parameters[0];
    } else if (/UPDATE sucursales[\s\S]*SET ultimo_cursor_recibido/.test(sql)) {
      current.configuration.ultimo_cursor_recibido = parameters[0];
    } else if (sql === 'TEST PRICE WRITE') {
      current.writes.push(parameters[0]);
    }
    return [{ affectedRows: 1 }, []];
  }

  const connection = {
    async beginTransaction() {
      trace.push({ event: 'begin' });
      staged = {
        configuration: { ...state.configuration },
        linkedBranch: { ...state.linkedBranch },
        writes: [...state.writes],
        pendingClientOperations: [...state.pendingClientOperations],
      };
    },
    execute(sql, parameters) { return execute(sql, parameters, true); },
    async commit() {
      trace.push({ event: 'commit' });
      Object.assign(state, staged);
      state.commits += 1;
      staged = undefined;
    },
    async rollback() {
      trace.push({ event: 'rollback' });
      state.rollbacks += 1;
      staged = undefined;
    },
    release() { trace.push({ event: 'release' }); },
  };
  const database = {
    execute(sql, parameters) { return execute(sql, parameters); },
    async getConnection() { state.acquisitions += 1; return connection; },
  };
  const store = createSqlSyncStore({ database });
  const endpoint = { address: '100.90.10.4', port: 3000, centralFingerprint: central.fingerprint };
  return { central, branch, credential, state, trace, connection, store, endpoint };
}

function priceRequest() {
  return {
    cursor: 0,
    operations: [{ id: OPERATION_ID, tipo: 'confirmacion', avisoId: NOTICE_ID }],
  };
}

function clientOperation(byteSize) {
  const entityId = randomUUID();
  return {
    id: randomUUID(), sucursalId: BRANCH_ID, entidad: 'cliente', entidadId: entityId,
    tipoOperacion: 'crear', version: 1, cursorLocal: 0,
    payload: {
      id: entityId, origen_sucursal_id: BRANCH_ID, nombre: 'Cliente', activo: true, version: 1,
      // Multi-byte data proves the cap measures transport bytes, not JS characters.
      notas: 'é'.repeat(byteSize / 2),
    },
  };
}

function largePriceRequest(byteSize = 200_000) {
  return { ...priceRequest(), operations: [{ ...priceRequest().operations[0], payload: { nota: 'é'.repeat(byteSize / 2) } }] };
}

function responseWithAcknowledgements(f, request, acknowledgedOperationIds) {
  const response = responseEnvelope(f, request, {
    acknowledgedIds: request.priceSync?.operations.map((entry) => entry.id) || [], events: [], nextCursor: 0,
  });
  return signEnvelope({
    privateKey: f.central.privateKey, payload: { ...response.payload, acknowledgedOperationIds },
  });
}

function priceResponse() {
  return {
    acknowledgedIds: [OPERATION_ID],
    events: [{ cursor: 1, aviso: { id: NOTICE_ID, precioNuevo: 125 } }],
    nextCursor: 1,
  };
}

function requestEnvelope(f, { priceSync = priceRequest(), credential = f.credential } = {}) {
  return signEnvelope({
    privateKey: f.branch.privateKey,
    payload: {
      version: 1, type: 'clientes-sync-request', requestId: REQUEST_ID,
      issuedAt: NOW, branchId: BRANCH_ID, credential, lastReceivedCursor: 0,
      operations: [], ...(priceSync !== undefined ? { priceSync } : {}),
    },
  });
}

function responseEnvelope(f, request, priceSync, credential = f.credential) {
  return signEnvelope({
    privateKey: f.central.privateKey,
    payload: {
      version: 1, type: 'clientes-sync-response', requestId: request.requestId,
      issuedAt: NOW, branchId: BRANCH_ID, centralFingerprint: f.central.fingerprint,
      credential, acknowledgedOperationIds: [], operations: [], nextCursor: 0,
      ...(priceSync !== undefined ? { priceSync } : {}),
    },
  });
}

test('price sync requests and responses share client signatures and the SQL transaction executor', async () => {
  const f = fixture();
  const calls = [];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    priceNoticeService: {
      async acceptSync(input) {
        calls.push(input);
        assert.equal(input.executor, f.connection);
        assert.equal(input.branchId, BRANCH_ID);
        assert.equal(input.allowNew, true);
        await input.executor.execute('TEST PRICE WRITE', ['confirmed']);
        return priceResponse();
      },
    },
  });

  const signedResponse = await service.acceptSync({ envelope: requestEnvelope(f) });
  const response = verifySignedEnvelope({
    envelope: signedResponse, publicKey: f.central.publicKey,
    expectedType: 'clientes-sync-response', now: NOW,
  });
  assert.deepEqual(calls[0].data, priceRequest());
  assert.deepEqual(response.priceSync, priceResponse());
  assert.deepEqual(f.state.writes, ['confirmed']);
  assert.equal(f.state.commits, 1);
  assert.equal(f.state.acquisitions, 1);
  assert.notEqual(f.state.linkedBranch.credential, f.credential);
  signedResponse.payload.priceSync.nextCursor = 99;
  assert.throws(() => verifySignedEnvelope({
    envelope: signedResponse, publicKey: f.central.publicKey,
    expectedType: 'clientes-sync-response', now: NOW,
  }), /firma/i);
});

test('tampering with the price subchannel cannot reach the central price service', async () => {
  const f = fixture();
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    priceNoticeService: { async acceptSync() { assert.fail('invalid signature must not reach price service'); } },
  });
  const envelope = requestEnvelope(f);
  envelope.payload.priceSync.operations[0].avisoId = CENTRAL_ID;

  await assert.rejects(service.acceptSync({ envelope }), /firma/i);
  assert.equal(f.state.acquisitions, 0);
});

test('rotated credentials can replay accepted price operations but cannot introduce new ones', async () => {
  const f = fixture();
  const accepted = new Set();
  const permissions = [];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    priceNoticeService: {
      async acceptSync({ data, allowNew, executor }) {
        permissions.push(allowNew);
        if (!allowNew && data.operations.some((entry) => !accepted.has(entry.id))) {
          throw new Error('La credencial rotada no permite operaciones de precio nuevas.');
        }
        for (const entry of data.operations) accepted.add(entry.id);
        await executor.execute('TEST PRICE WRITE', [allowNew ? 'first' : 'replay']);
        return priceResponse();
      },
    },
  });
  const originalRequest = requestEnvelope(f);
  await service.acceptSync({ envelope: originalRequest });
  const rotated = f.state.linkedBranch.credential;
  await service.acceptSync({ envelope: originalRequest });
  assert.equal(f.state.linkedBranch.credential, rotated);

  const newRequest = requestEnvelope(f, {
    priceSync: { cursor: 0, operations: [{ ...priceRequest().operations[0], id: REQUEST_ID }] },
  });
  await assert.rejects(service.acceptSync({ envelope: newRequest }), /credencial rotada/i);
  assert.deepEqual(permissions, [true, false, false]);
  assert.deepEqual(f.state.writes, ['first', 'replay']);
  assert.equal(f.state.commits, 2);
  assert.equal(f.state.rollbacks, 1);
});

test('a branch signs its price outbox and applies verified events before the shared commit', async () => {
  const f = fixture('sucursal');
  const sent = priceRequest();
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest({ configuration }) {
        assert.equal(configuration.sucursal_id, BRANCH_ID);
        return sent;
      },
      async applySyncResponse({ data, sent: sentData, configuration, executor }) {
        assert.deepEqual(data, priceResponse());
        assert.equal(sentData, sent);
        assert.equal(configuration.sucursal_id, BRANCH_ID);
        assert.equal(executor, f.connection);
        assert.equal(f.state.commits, 0);
        await executor.execute('TEST PRICE WRITE', ['received-and-acknowledged']);
      },
    },
    async transport(_endpoint, envelope) {
      const request = verifySignedEnvelope({
        envelope, publicKey: f.branch.publicKey, expectedType: 'clientes-sync-request', now: NOW,
      });
      assert.deepEqual(request.priceSync, sent);
      return responseEnvelope(f, request, priceResponse());
    },
  });

  await service.syncOnce();
  assert.deepEqual(f.state.writes, ['received-and-acknowledged']);
  assert.equal(f.state.commits, 1);
  assert.equal(f.state.acquisitions, 1);
  const priceWrite = f.trace.findIndex((entry) => entry.sql === 'TEST PRICE WRITE');
  const configurationLock = f.trace.findIndex((entry) =>
    entry.transactional && /FROM cliente_configuracion AS configuracion/.test(entry.sql || '') && /FOR UPDATE/.test(entry.sql)
  );
  const credentialWrite = f.trace.findIndex((entry) => /UPDATE cliente_configuracion/.test(entry.sql || ''));
  const commit = f.trace.findIndex((entry) => entry.event === 'commit');
  assert.ok(configurationLock >= 0 && configurationLock < priceWrite);
  assert.ok(priceWrite < credentialWrite && credentialWrite < commit);
});

test('an older central that omits price sync leaves the branch outbox available for later delivery', async () => {
  const f = fixture('sucursal');
  const sentRequests = [];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return priceRequest(); },
      async applySyncResponse() { assert.fail('missing price response cannot acknowledge price operations'); },
    },
    async transport(_endpoint, envelope) {
      sentRequests.push(envelope.payload.priceSync);
      return responseEnvelope(f, envelope.payload);
    },
  });

  await service.syncOnce();
  await service.syncOnce();
  assert.deepEqual(sentRequests, [priceRequest(), priceRequest()]);
  assert.equal(f.state.commits, 2);
  assert.equal(f.trace.some((entry) =>
    entry.transactional && /FROM cliente_configuracion AS configuracion/.test(entry.sql || '') && /FOR UPDATE/.test(entry.sql)
  ), false);
});

test('client-only synchronization does not require a configuration lock on transaction doubles', async () => {
  const f = fixture('sucursal');
  const store = {
    ...f.store,
    transaction(work, requestId) {
      return f.store.transaction((transaction) => work({
        ...transaction,
        async readConfiguration() { assert.fail('client-only transactions must not request the price configuration lock'); },
      }), requestId);
    },
  };
  const service = createClientSyncService({
    store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    async transport(_endpoint, envelope) { return responseEnvelope(f, envelope.payload); },
  });

  await service.syncOnce();
  assert.equal(f.state.commits, 1);
});

test('a failed price application rolls back price writes and prevents advancing the local credential', async () => {
  const f = fixture('sucursal');
  const rotatedCredential = issueBranchCredential({
    privateKey: f.central.privateKey, centralFingerprint: f.central.fingerprint,
    branchId: BRANCH_ID, branchPublicKey: f.branch.publicKey, now: NOW,
  });
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return priceRequest(); },
      async applySyncResponse({ executor }) {
        await executor.execute('TEST PRICE WRITE', ['not-committed']);
        throw new Error('No se pudo guardar el aviso.');
      },
    },
    async transport(_endpoint, envelope) {
      return responseEnvelope(f, envelope.payload, priceResponse(), rotatedCredential);
    },
  });

  await assert.rejects(service.syncOnce(), /guardar el aviso/i);
  assert.deepEqual(f.state.writes, []);
  assert.equal(f.state.commits, 0);
  assert.equal(f.state.rollbacks, 1);
  assert.equal(f.state.configuration.ultimo_cursor_recibido, 0);
  assert.equal(f.state.configuration.sucursal_credential, f.credential);
  assert.notEqual(f.state.configuration.sucursal_credential, rotatedCredential);
});

test('a central price failure rolls back its writes and leaves the linked credential unchanged', async () => {
  const f = fixture();
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    priceNoticeService: {
      async acceptSync({ executor }) {
        await executor.execute('TEST PRICE WRITE', ['not-committed']);
        throw new Error('No se pudo registrar la confirmación.');
      },
    },
  });

  await assert.rejects(service.acceptSync({ envelope: requestEnvelope(f) }), /registrar la confirmación/i);
  assert.deepEqual(f.state.writes, []);
  assert.equal(f.state.commits, 0);
  assert.equal(f.state.rollbacks, 1);
  assert.equal(f.state.linkedBranch.credential, f.credential);
});

test('a central accepts a legacy client envelope without invoking the optional price channel', async () => {
  const f = fixture();
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    priceNoticeService: { async acceptSync() { assert.fail('legacy request has no price subchannel'); } },
  });
  const payload = { ...requestEnvelope(f).payload };
  delete payload.priceSync;
  const response = await service.acceptSync({
    envelope: signEnvelope({ privateKey: f.branch.privateKey, payload }),
  });

  assert.equal(Object.hasOwn(response.payload, 'priceSync'), false);
  assert.equal(f.state.commits, 1);
});

test('an altered central price response fails verification before any local transaction or acuse', async () => {
  const f = fixture('sucursal');
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return priceRequest(); },
      async applySyncResponse() { assert.fail('unverified response must not acknowledge the outbox'); },
    },
    async transport(_endpoint, envelope) {
      const response = responseEnvelope(f, envelope.payload, priceResponse());
      response.payload.priceSync.acknowledgedIds = [];
      return response;
    },
  });

  await assert.rejects(service.syncOnce(), /firma/i);
  assert.equal(f.state.acquisitions, 0);
});

test('combined customer and price batches send a byte-bounded prefix and retain remaining customer operations', async () => {
  const f = fixture('sucursal');
  const operations = Array.from({ length: 3 }, () => clientOperation(340_000));
  f.state.pendingClientOperations = [...operations];
  const requests = [];
  const prices = largePriceRequest();
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return prices; },
      async applySyncResponse({ sent }) { assert.equal(sent, prices); },
    },
    async transport(_endpoint, envelope) {
      assert.ok(Buffer.byteLength(JSON.stringify(envelope), 'utf8') <= 1_000_000);
      const request = verifySignedEnvelope({
        envelope, publicKey: f.branch.publicKey, expectedType: 'clientes-sync-request', now: NOW,
      });
      requests.push(request);
      return responseWithAcknowledgements(f, request, request.operations.map((entry) => entry.id));
    },
  });

  const first = await service.syncOnce();
  assert.equal(first.sent, 2);
  assert.equal(first.pending, 1);
  assert.deepEqual(f.state.pendingClientOperations.map((entry) => entry.id), [operations[2].id]);
  await service.syncOnce();
  assert.deepEqual(requests.map((entry) => entry.operations.length), [2, 1]);
  assert.equal(f.state.pendingClientOperations.length, 0);
});

test('a bounded batch rejects customer acknowledgements for operations deferred by its byte limit', async () => {
  const f = fixture('sucursal');
  const operations = Array.from({ length: 3 }, () => clientOperation(340_000));
  f.state.pendingClientOperations = [...operations];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return largePriceRequest(); },
      async applySyncResponse() { assert.fail('unrequested acknowledgement prevents applying the entire response'); },
    },
    async transport(_endpoint, envelope) {
      assert.equal(envelope.payload.operations.length, 2);
      return responseWithAcknowledgements(f, envelope.payload, operations.map((entry) => entry.id));
    },
  });

  await assert.rejects(service.syncOnce(), /acuses.*no enviadas/i);
  assert.equal(f.state.acquisitions, 0);
  assert.deepEqual(f.state.pendingClientOperations, operations);
});

test('a large customer operation can defer only the price outbox while retaining its receive cursor', async () => {
  const f = fixture('sucursal');
  f.state.pendingClientOperations = [clientOperation(800_000)];
  const prices = largePriceRequest(220_000);
  const priceRequests = [];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return prices; },
      async applySyncResponse({ sent }) { priceRequests.push(sent); },
    },
    async transport(_endpoint, envelope) {
      assert.ok(Buffer.byteLength(JSON.stringify(envelope), 'utf8') <= 1_000_000);
      return responseWithAcknowledgements(f, envelope.payload, envelope.payload.operations.map((entry) => entry.id));
    },
  });

  await service.syncOnce();
  assert.equal(f.state.pendingClientOperations.length, 0);
  assert.deepEqual(priceRequests[0], { cursor: 0, operations: [] });
  assert.equal(prices.operations.length, 1);
  await service.syncOnce();
  assert.equal(priceRequests[1], prices);
});

test('a single oversized customer operation reports an error without discarding or acknowledging it', async () => {
  const f = fixture('sucursal');
  const operation = clientOperation(1_050_000);
  f.state.pendingClientOperations = [operation];
  const service = createClientSyncService({
    store: f.store, now: () => NOW,
    discoveryService: { getLastCentral: () => f.endpoint },
    priceNoticeService: {
      async buildSyncRequest() { return priceRequest(); },
      async applySyncResponse() { assert.fail('oversized operation prevents sending'); },
    },
    async transport() { assert.fail('oversized envelope must not reach the transport'); },
  });

  await assert.rejects(service.syncOnce(), /primera operación.*tamaño permitido/i);
  assert.deepEqual(f.state.pendingClientOperations, [operation]);
  assert.equal(f.state.acquisitions, 0);
});
