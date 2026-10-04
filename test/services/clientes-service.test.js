const test = require('node:test');
const assert = require('node:assert/strict');

const { createClientesService } = require('../../services/clientes-service');

const LOCAL_BRANCH_ID = '14c5c4e7-443c-42e9-b906-96cc704675ae';
const CLIENT_ID = '7b34f30e-31e8-44f5-9db3-d81220d10070';
const PURCHASE_ID = 'd78747e6-68f4-4d70-808b-6caae9154dac';
const OPERATION_ID = '8c2c2b82-da0d-4981-998d-93d5661ba23c';
const AUDIT_ID = '06a0eaf1-4a87-4e72-b8f8-c76f07c848cb';

function sqlText(sql) {
  return sql.replace(/\s+/g, ' ').trim();
}

function mutationDatabase(execute) {
  const events = [];
  const connection = {
    async beginTransaction() { events.push('begin'); },
    async execute(sql, parameters = []) {
      const normalized = sqlText(sql);
      events.push(['execute', normalized, parameters]);
      return execute(normalized, parameters);
    },
    async commit() { events.push('commit'); },
    async rollback() { events.push('rollback'); },
    release() { events.push('release'); }
  };
  return {
    events,
    async execute() { assert.fail('a mutation must use one transaction connection'); },
    async getConnection() { return connection; }
  };
}

function uuidSequence(...values) {
  let index = 0;
  return () => {
    assert.ok(index < values.length, 'requested more UUIDs than expected');
    return values[index++];
  };
}

function localConfigurationResult(sql) {
  if (/FROM cliente_configuracion WHERE alcance_local = 1 LIMIT 1 FOR UPDATE/i.test(sql)) {
    return [[{ sucursal_id: LOCAL_BRANCH_ID }], []];
  }
  return null;
}

function mutationInserts(events) {
  return events.filter((event) => Array.isArray(event) && /INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(event[1]));
}

test('creates a client for the locally configured branch and atomically queues and audits the mutation', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/INSERT INTO clientes /i.test(sql)) return [{ affectedRows: 1 }, []];
    if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
    assert.fail(`unexpected SQL: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: uuidSequence(CLIENT_ID, OPERATION_ID, AUDIT_ID)
  });

  const created = await service.createCliente({
    nombre: '  Ana López  ',
    telefono: ' 555-0101 ',
    correo: ' ANA@EXAMPLE.COM ',
    notas: ' Prefiere WhatsApp ',
    sucursal_id: '00000000-0000-4000-8000-000000000000',
    actorId: 17,
    actorName: 'Administradora local',
  });

  assert.deepEqual(created, {
    id: CLIENT_ID,
    origen_sucursal_id: LOCAL_BRANCH_ID,
    nombre: 'Ana López',
    telefono: '555-0101',
    correo: 'ana@example.com',
    notas: 'Prefiere WhatsApp',
    activo: true,
    version: 1
  });
  const clientInsert = database.events.find((event) => Array.isArray(event) && /INSERT INTO clientes /i.test(event[1]));
  assert.equal(clientInsert[2][1], LOCAL_BRANCH_ID);
  assert.equal(clientInsert[2].includes('00000000-0000-4000-8000-000000000000'), false);

  const [queueInsert, auditInsert] = mutationInserts(database.events);
  assert.equal(queueInsert[2][0], OPERATION_ID);
  assert.equal(queueInsert[2][1], LOCAL_BRANCH_ID);
  assert.deepEqual(queueInsert[2].slice(2, 5), ['cliente', CLIENT_ID, 'crear']);
  assert.deepEqual(JSON.parse(queueInsert[2][5])._registro, { nombre: 'Administradora local' });
  assert.equal(auditInsert[2][0], AUDIT_ID);
  assert.equal(auditInsert[2][1], LOCAL_BRANCH_ID);
  assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
  assert.ok(database.events.indexOf(queueInsert) < database.events.indexOf('commit'));
  assert.ok(database.events.indexOf(auditInsert) < database.events.indexOf('commit'));
});

test('edits an existing client with a new version without changing its origin branch', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
      return [[{
        id: CLIENT_ID,
        origen_sucursal_id: '8c91a40b-5c3f-4516-961e-b6a79ee2c40d',
        nombre: 'Ana',
        telefono: null,
        correo: null,
        notas: null,
        activo: 1,
        version: 4
      }], []];
    }
    if (/UPDATE clientes SET/i.test(sql)) return [{ affectedRows: 1 }, []];
    if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
    assert.fail(`unexpected SQL: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: uuidSequence(OPERATION_ID, AUDIT_ID)
  });

  const updated = await service.updateCliente({
    clienteId: CLIENT_ID,
    nombre: 'Ana López',
    telefono: '555-0102',
    actorId: 18,
    sucursal_id: '00000000-0000-4000-8000-000000000000'
  });

  assert.equal(updated.version, 5);
  assert.equal(updated.origen_sucursal_id, '8c91a40b-5c3f-4516-961e-b6a79ee2c40d');
  const update = database.events.find((event) => Array.isArray(event) && /UPDATE clientes SET/i.test(event[1]));
  assert.deepEqual(update[2], ['Ana López', '555-0102', null, null, 5, CLIENT_ID]);
  const [queueInsert] = mutationInserts(database.events);
  assert.equal(queueInsert[2][1], LOCAL_BRANCH_ID);
  assert.equal(queueInsert[2].includes('00000000-0000-4000-8000-000000000000'), false);
  assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
});

test('corrects inactive customer contact data without reactivating the customer', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
      return [[{
        id: CLIENT_ID, origen_sucursal_id: LOCAL_BRANCH_ID, nombre: 'Ana',
        telefono: null, correo: null, notas: null, activo: 0, version: 4
      }], []];
    }
    if (/UPDATE clientes SET/i.test(sql)) return [{ affectedRows: 1 }, []];
    if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
    assert.fail(`unexpected SQL: ${sql}`);
  });
  const service = createClientesService({ database, createUuid: uuidSequence(OPERATION_ID, AUDIT_ID) });

  const updated = await service.updateCliente({ clienteId: CLIENT_ID, nombre: 'Ana López', telefono: '555-0102', actorId: 18 });

  assert.equal(updated.activo, false);
  assert.equal(updated.version, 5);
  const update = database.events.find((event) => Array.isArray(event) && /UPDATE clientes SET/i.test(event[1]));
  assert.doesNotMatch(update[1], /SET .*activo\s*=/i);
  const [queueInsert] = mutationInserts(database.events);
  assert.equal(JSON.parse(queueInsert[2][5]).activo, false);
  assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
});

for (const active of [1, 0]) {
  test(`removes a duplicate ${active ? 'active' : 'inactive'} customer from the directory while retaining purchases and queuing a durable deletion marker`, async () => {
    const originalCustomer = {
      id: CLIENT_ID, origen_sucursal_id: LOCAL_BRANCH_ID, nombre: 'Ana',
      telefono: null, correo: null, notas: null, activo: active, version: 4
    };
    const database = mutationDatabase((sql, parameters) => {
      const configuration = localConfigurationResult(sql);
      if (configuration) return configuration;
      if (/FROM clientes WHERE id = \? FOR UPDATE/i.test(sql)) return [[originalCustomer], []];
      if (/SELECT id FROM cliente_operaciones_sync/i.test(sql)) {
        assert.deepEqual(parameters, [CLIENT_ID]);
        assert.match(sql, /entidad = 'cliente'.*\$\._eliminado.*= 'true'/i);
        return [[], []];
      }
      if (/UPDATE clientes SET activo = 0, version = \?/i.test(sql)) return [{ affectedRows: 1 }, []];
      if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
      assert.fail(`unexpected SQL: ${sql}`);
    });
    const service = createClientesService({ database, createUuid: uuidSequence(OPERATION_ID, AUDIT_ID) });

    const result = await service.deleteCliente({ clienteId: CLIENT_ID, actorId: 18 });

    assert.deepEqual(result, { id: CLIENT_ID, eliminado: true });
    const update = database.events.find((event) => Array.isArray(event) && /UPDATE clientes SET/i.test(event[1]));
    assert.deepEqual(update[2], [5, CLIENT_ID]);
    const [queueInsert, auditInsert] = mutationInserts(database.events);
    assert.deepEqual(queueInsert[2].slice(1, 5), [LOCAL_BRANCH_ID, 'cliente', CLIENT_ID, 'desactivar']);
    assert.deepEqual(JSON.parse(queueInsert[2][5]), { ...originalCustomer, activo: false, version: 5, _eliminado: true });
    assert.equal(auditInsert[2][5], 'eliminar');
    assert.equal(JSON.parse(auditInsert[2][6]).actual._eliminado, true);
    assert.equal(database.events.some((event) => Array.isArray(event) && /DELETE|cliente_compras/i.test(event[1])), false);
    assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
  });
}

test('repeating deletion is idempotent and creates no extra version, queue, or audit rows', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/FROM clientes WHERE id = \? FOR UPDATE/i.test(sql)) {
      return [[{ id: CLIENT_ID, activo: 0, version: 5 }], []];
    }
    if (/SELECT id FROM cliente_operaciones_sync/i.test(sql)) return [[{ id: OPERATION_ID }], []];
    assert.fail(`repeated deletion must not mutate the database: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: () => assert.fail('repeated deletion must not allocate operation UUIDs')
  });

  assert.deepEqual(await service.deleteCliente({ clienteId: CLIENT_ID }), { id: CLIENT_ID, eliminado: true });
  assert.equal(mutationInserts(database.events).length, 0);
  assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
});

for (const failureTarget of ['update', 'queue', 'audit']) {
  test(`rolls back customer deletion when its ${failureTarget} fails`, async () => {
    const database = mutationDatabase((sql) => {
      const configuration = localConfigurationResult(sql);
      if (configuration) return configuration;
      if (/FROM clientes WHERE id = \? FOR UPDATE/i.test(sql)) {
        return [[{ id: CLIENT_ID, activo: 1, version: 2 }], []];
      }
      if (/SELECT id FROM cliente_operaciones_sync/i.test(sql)) return [[], []];
      if (/UPDATE clientes SET/i.test(sql)) {
        if (failureTarget === 'update') throw new Error('update failed');
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO cliente_operaciones_sync/i.test(sql)) {
        if (failureTarget === 'queue') throw new Error('queue failed');
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO cliente_bitacora/i.test(sql)) throw new Error('audit failed');
      assert.fail(`unexpected SQL: ${sql}`);
    });
    const service = createClientesService({ database, createUuid: uuidSequence(OPERATION_ID, AUDIT_ID) });

    await assert.rejects(() => service.deleteCliente({ clienteId: CLIENT_ID }), new RegExp(`${failureTarget} failed`));
    assert.equal(database.events.includes('commit'), false);
    assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
  });
}

for (const method of ['updateCliente', 'deactivateCliente', 'registerPurchase']) {
  test(`${method} rejects a removed customer before making any mutation`, async () => {
    const database = mutationDatabase((sql) => {
      const configuration = localConfigurationResult(sql);
      if (configuration) return configuration;
      if (/FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
        assert.match(sql, /NOT EXISTS.*eliminacion\.entidad = 'cliente'.*eliminacion\.entidad_id = clientes\.id.*\$\._eliminado.*= 'true'/i);
        return [[], []];
      }
      assert.fail(`a removed customer must not be mutated: ${sql}`);
    });
    const service = createClientesService({ database, createUuid: () => assert.fail('must not allocate UUIDs') });

    await assert.rejects(() => service[method]({ clienteId: CLIENT_ID, nombre: 'Ana', total: 100 }), error => error.status === 404);
    assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
  });
}

test('does not mark a nonexistent customer as deleted', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/FROM clientes WHERE id = \? FOR UPDATE/i.test(sql)) return [[], []];
    assert.fail(`nonexistent customer must not be mutated: ${sql}`);
  });
  const service = createClientesService({ database });

  await assert.rejects(() => service.deleteCliente({ clienteId: CLIENT_ID }), error => error.status === 404);
  assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
});

test('deactivates rather than deletes a client and records the versioned mutation', async () => {
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
      return [[{
        id: CLIENT_ID,
        origen_sucursal_id: LOCAL_BRANCH_ID,
        nombre: 'Ana López',
        telefono: null,
        correo: null,
        notas: null,
        activo: 1,
        version: 2
      }], []];
    }
    if (/UPDATE clientes SET activo = 0, version = \?/i.test(sql)) return [{ affectedRows: 1 }, []];
    if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
    assert.fail(`unexpected SQL: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: uuidSequence(OPERATION_ID, AUDIT_ID)
  });

  const deactivated = await service.deactivateCliente({ clienteId: CLIENT_ID, actorId: 19 });

  assert.equal(deactivated.activo, false);
  assert.equal(deactivated.version, 3);
  assert.equal(database.events.some((event) => Array.isArray(event) && /DELETE FROM clientes/i.test(event[1])), false);
  const [queueInsert, auditInsert] = mutationInserts(database.events);
  assert.equal(queueInsert[2][4], 'desactivar');
  assert.equal(auditInsert[2][5], 'desactivar');
  assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
});

for (const scenario of [
  {
    name: 'with a ticket folio',
    folio: ' T-100 ',
    expectedFolio: 'T-100',
    date: '1000-01-01T00:00:00.000Z'
  },
  {
    name: 'without a ticket folio',
    folio: '   ',
    expectedFolio: null,
    date: '9999-12-31T23:59:59.999Z'
  }
]) {
  test(`registers a local purchase ${scenario.name} and atomically queues and audits it`, async () => {
    const database = mutationDatabase((sql) => {
      const configuration = localConfigurationResult(sql);
      if (configuration) return configuration;
      if (/SELECT id, activo FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
        return [[{ id: CLIENT_ID, activo: 1 }], []];
      }
      if (/INSERT INTO cliente_compras /i.test(sql)) return [{ affectedRows: 1 }, []];
      if (/INSERT INTO cliente_(operaciones_sync|bitacora)/i.test(sql)) return [{ affectedRows: 1 }, []];
      assert.fail(`unexpected SQL: ${sql}`);
    });
    const service = createClientesService({
      database,
      createUuid: uuidSequence(PURCHASE_ID, OPERATION_ID, AUDIT_ID)
    });

    const purchase = await service.registerPurchase({
      clienteId: CLIENT_ID,
      folio_ticket: scenario.folio,
      total: '125.50',
      detalle: [{ sku: 'P-1', cantidad: 2 }],
      fecha_compra: scenario.date,
      actorId: 20,
      sucursal_id: '00000000-0000-4000-8000-000000000000'
    });

    assert.equal(purchase.sucursal_id, LOCAL_BRANCH_ID);
    assert.equal(purchase.folio_ticket, scenario.expectedFolio);
    assert.equal(purchase.total, 125.5);
    assert.equal(purchase.fecha_compra, scenario.date);
    const purchaseInsert = database.events.find((event) => Array.isArray(event) && /INSERT INTO cliente_compras /i.test(event[1]));
    assert.deepEqual(purchaseInsert[2].slice(0, 4), [PURCHASE_ID, CLIENT_ID, LOCAL_BRANCH_ID, scenario.expectedFolio]);
    assert.equal(purchaseInsert[2].includes('00000000-0000-4000-8000-000000000000'), false);
    const [queueInsert, auditInsert] = mutationInserts(database.events);
    assert.equal(queueInsert[2][0], OPERATION_ID);
    assert.deepEqual(queueInsert[2].slice(1, 5), [LOCAL_BRANCH_ID, 'compra', PURCHASE_ID, 'crear']);
    assert.equal(auditInsert[2][0], AUDIT_ID);
    assert.deepEqual(database.events.slice(-2), ['commit', 'release']);
  });
}

test('rejects a duplicate ticket folio in the local branch and rolls back without queue or audit rows', async () => {
  const duplicateMessage = "Duplicate entry for key 'uq_cliente_compras_sucursal_folio'";
  const duplicateError = Object.assign(new Error(duplicateMessage), {
    code: 'ER_DUP_ENTRY',
    errno: 1062,
    sqlMessage: duplicateMessage
  });
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/SELECT id, activo FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
      return [[{ id: CLIENT_ID, activo: 1 }], []];
    }
    if (/INSERT INTO cliente_compras /i.test(sql)) throw duplicateError;
    assert.fail(`unexpected SQL after duplicate: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: uuidSequence(PURCHASE_ID)
  });

  await assert.rejects(
    () => service.registerPurchase({
      clienteId: CLIENT_ID,
      folio_ticket: 'T-100',
      total: 10,
      actorId: 20
    }),
    (error) => error.status === 409 && /folio/i.test(error.message)
  );

  assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
  assert.equal(mutationInserts(database.events).length, 0);
});

test('does not misreport a generated purchase UUID collision as a duplicate ticket folio', async () => {
  const duplicateUuid = Object.assign(new Error("Duplicate entry for key 'PRIMARY'"), {
    code: 'ER_DUP_ENTRY',
    errno: 1062,
    sqlMessage: "Duplicate entry for key 'PRIMARY'"
  });
  const database = mutationDatabase((sql) => {
    const configuration = localConfigurationResult(sql);
    if (configuration) return configuration;
    if (/SELECT id, activo FROM clientes WHERE id = \?.*FOR UPDATE/i.test(sql)) {
      return [[{ id: CLIENT_ID, activo: 1 }], []];
    }
    if (/INSERT INTO cliente_compras /i.test(sql)) throw duplicateUuid;
    assert.fail(`unexpected SQL after UUID collision: ${sql}`);
  });
  const service = createClientesService({
    database,
    createUuid: uuidSequence(PURCHASE_ID)
  });

  await assert.rejects(
    () => service.registerPurchase({ clienteId: CLIENT_ID, total: 10 }),
    (error) => error === duplicateUuid
  );
  assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
});

test('rejects a normalized invalid calendar purchase date before database access', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('invalid dates must not query the database'); },
      async getConnection() { assert.fail('invalid dates must not start a transaction'); }
    }
  });

  await assert.rejects(
    () => service.registerPurchase({
      clienteId: CLIENT_ID,
      total: 10,
      fecha_compra: '2026-02-30T12:30:00.000Z'
    }),
    /fecha.*válida/i
  );
});

test('rejects a purchase date outside the MySQL DATETIME year range before database access', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('out-of-range dates must not query the database'); },
      async getConnection() { assert.fail('out-of-range dates must not start a transaction'); }
    }
  });

  await assert.rejects(
    () => service.registerPurchase({
      clienteId: CLIENT_ID,
      total: 10,
      fecha_compra: '0999-12-31T23:59:59.999Z'
    }),
    /fecha.*válida/i
  );
});

test('rejects a purchase date without the supported explicit UTC timezone', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('timezone-less dates must not query the database'); },
      async getConnection() { assert.fail('timezone-less dates must not start a transaction'); }
    }
  });

  await assert.rejects(
    () => service.registerPurchase({
      clienteId: CLIENT_ID,
      total: 10,
      fecha_compra: '2026-08-15T12:30:00.000'
    }),
    /fecha.*válida/i
  );
});

for (const failureTarget of ['queue', 'audit']) {
  test(`rolls back and releases when the ${failureTarget} insert fails after the client row insert`, async () => {
    const database = mutationDatabase((sql) => {
      const configuration = localConfigurationResult(sql);
      if (configuration) return configuration;
      if (/INSERT INTO clientes /i.test(sql)) return [{ affectedRows: 1 }, []];
      if (/INSERT INTO cliente_operaciones_sync/i.test(sql)) {
        if (failureTarget === 'queue') throw new Error('queue insert failed');
        return [{ affectedRows: 1 }, []];
      }
      if (/INSERT INTO cliente_bitacora/i.test(sql)) throw new Error('audit insert failed');
      assert.fail(`unexpected SQL: ${sql}`);
    });
    const service = createClientesService({
      database,
      createUuid: uuidSequence(CLIENT_ID, OPERATION_ID, AUDIT_ID)
    });

    await assert.rejects(
      () => service.createCliente({ nombre: 'Ana', actorId: 17 }),
      new RegExp(`${failureTarget} insert failed`)
    );

    assert.ok(database.events.some((event) => Array.isArray(event) && /INSERT INTO clientes /i.test(event[1])));
    assert.equal(database.events.includes('commit'), false);
    assert.deepEqual(database.events.slice(-2), ['rollback', 'release']);
  });
}

test('lists clients with bounded pagination and a parameterized search across identifying fields', async () => {
  const executed = [];
  const database = {
    async getConnection() { assert.fail('read-only listing must not start a transaction'); },
    async execute(sql, parameters) {
      const normalized = sqlText(sql);
      executed.push([normalized, parameters]);
      if (/SELECT COUNT\(\*\) AS total FROM clientes/i.test(normalized)) return [[{ total: 135 }], []];
      if (/SELECT id, origen_sucursal_id, nombre, telefono, correo, notas, activo, version/i.test(normalized)) {
        return [[{
          id: CLIENT_ID,
          origen_sucursal_id: LOCAL_BRANCH_ID,
          nombre: 'Ana López',
          telefono: '555-0101',
          correo: 'ana@example.com',
          notas: null,
          activo: 1,
          version: 3,
          creado_en: '2026-08-01 10:00:00',
          actualizado_en: '2026-08-15 11:00:00'
        }], []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    }
  };
  const service = createClientesService({ database });

  const result = await service.listClientes({ pagina: 2, limite: 500, buscar: "Ana%' OR 1=1 --", activo: 'todos' });

  assert.deepEqual(result.paginacion, { pagina: 2, limite: 100, total: 135, totalPaginas: 2 });
  assert.equal(result.data[0].activo, true);
  assert.equal(executed[0][0].includes("Ana%' OR 1=1 --"), false);
  assert.deepEqual(executed[0][1], ["%Ana%' OR 1=1 --%", "%Ana%' OR 1=1 --%", "%Ana%' OR 1=1 --%"]);
  assert.deepEqual(executed[1][1].slice(-2), [100, 100]);
  for (const [sql] of executed) {
    assert.match(sql, /NOT EXISTS.*eliminacion\.entidad = 'cliente'.*eliminacion\.entidad_id = clientes\.id.*\$\._eliminado.*= 'true'/i);
  }
});

test('rejects malformed pagination values before database access', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('malformed pagination must not query the database'); },
      async getConnection() { assert.fail('listing must not start a transaction'); }
    }
  });

  await assert.rejects(
    () => service.listClientes({ pagina: '2abc', limite: '25' }),
    /paginación|página/i
  );
});

test('rejects pagination whose offset exceeds the supported query bound before database access', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('unsafe pagination must not query the database'); },
      async getConnection() { assert.fail('listing must not start a transaction'); }
    }
  });

  await assert.rejects(
    () => service.listClientes({ pagina: String(Number.MAX_SAFE_INTEGER), limite: '100' }),
    /paginación.*fuera de rango/i
  );
});

test('returns a client detail and paginates that client purchase history', async () => {
  const executed = [];
  const database = {
    async getConnection() { assert.fail('read-only detail must not start a transaction'); },
    async execute(sql, parameters) {
      const normalized = sqlText(sql);
      executed.push([normalized, parameters]);
      if (/FROM clientes AS cliente/i.test(normalized)) {
        return [[{
          id: CLIENT_ID,
          origen_sucursal_id: LOCAL_BRANCH_ID,
          nombre: 'Ana López',
          telefono: null,
          correo: null,
          notas: null,
          activo: 1,
          version: 3,
          origen_sucursal_nombre: 'Sucursal Centro',
          registrado_en: '2026-08-01 10:00:00',
          registrado_por_nombre: 'Admin local',
          registrado_por_usuario: 'admin',
        }], []];
      }
      if (/COUNT\(\*\) AS total_compras/i.test(normalized)) {
        return [[{ total_compras: 26, total_gastado: '663.00', ticket_promedio: '25.50', ultima_compra: '2026-08-15 12:00:00' }], []];
      }
      if (/SELECT COUNT\(\*\) AS total FROM cliente_compras WHERE cliente_id = \?/i.test(normalized)) {
        return [[{ total: 26 }], []];
      }
      if (/SELECT id FROM clientes WHERE id = \?/i.test(normalized)) {
        return [[{ id: CLIENT_ID }], []];
      }
      if (/FROM cliente_compras AS compra/i.test(normalized)) {
        return [[{
          id: PURCHASE_ID,
          cliente_id: CLIENT_ID,
          sucursal_id: LOCAL_BRANCH_ID,
          folio_ticket: null,
          total: '25.50',
          detalle: '[{"sku":"A"}]',
          fecha_compra: '2026-08-15 12:00:00',
          version: 1,
          sucursal_nombre: 'Sucursal Centro',
        }], []];
      }
      assert.fail(`unexpected SQL: ${normalized}`);
    }
  };
  const service = createClientesService({ database });

  const detail = await service.getCliente({ clienteId: CLIENT_ID });
  const purchases = await service.listPurchases({ clienteId: CLIENT_ID, pagina: 2, limite: 25 });

  assert.equal(detail.activo, true);
  assert.equal(detail.origen_sucursal_nombre, 'Sucursal Centro');
  assert.equal(detail.registrado_por_nombre, 'Admin local');
  assert.deepEqual(detail.estadisticas, {
    totalCompras: 26,
    totalGastado: 663,
    ticketPromedio: 25.5,
    ultimaCompra: '2026-08-15 12:00:00',
  });
  assert.equal(purchases.data[0].total, 25.5);
  assert.equal(purchases.data[0].sucursal_nombre, 'Sucursal Centro');
  assert.deepEqual(purchases.data[0].detalle, [{ sku: 'A' }]);
  assert.deepEqual(purchases.paginacion, { pagina: 2, limite: 25, total: 26, totalPaginas: 2 });
  assert.deepEqual(executed.at(-1)[1], [CLIENT_ID, 25, 25]);
});

test('loads employee client details without selecting audit or purchase data', async () => {
  const executed = [];
  const basicCustomer = {
    id: CLIENT_ID, nombre: 'Ana', telefono: null, correo: null, notas: null, activo: 1, version: 3
  };
  const service = createClientesService({
    database: {
      async getConnection() { assert.fail('read-only detail must not start a transaction'); },
      async execute(sql, parameters) {
        executed.push([sqlText(sql), parameters]);
        return [[basicCustomer], []];
      }
    }
  });

  const detail = await service.getCliente({ clienteId: CLIENT_ID, includeAdminDetails: false });

  assert.deepEqual(detail, { ...basicCustomer, activo: true });
  assert.equal(executed.length, 1);
  assert.doesNotMatch(executed[0][0], /cliente_compras|bitacora|origen_sucursal|creado_en|actualizado_en/i);
  assert.match(executed[0][0], /NOT EXISTS.*cliente_operaciones_sync.*\$\._eliminado/i);
  assert.deepEqual(executed[0][1], [CLIENT_ID]);
});

test('ranks buyers using complete lifetime totals with stable ties and parameterized bounded pagination', async () => {
  const executed = [];
  const service = createClientesService({
    database: {
      async getConnection() { assert.fail('read-only ranking must not start a transaction'); },
      async execute(sql, parameters) {
        const normalized = sqlText(sql);
        executed.push([normalized, parameters]);
        if (/^SELECT COUNT\(\*\) AS total,/i.test(normalized)) {
          return [[{ total: '135', total_compras: '1260', total_gastado: '126000.25', ticket_promedio: '100.000198', ultima_compra: '2026-08-15 12:00:00' }], []];
        }
        if (/INNER JOIN \( SELECT cliente_id, COUNT\(\*\) AS total_compras/i.test(normalized)) {
          return [[{
            id: CLIENT_ID, nombre: 'Ana López', telefono: '555-0101', correo: 'ana@example.com', activo: 0,
            origen_sucursal_id: LOCAL_BRANCH_ID, origen_sucursal_nombre: 'Sucursal Centro',
            total_compras: '126', total_gastado: '12600.00', ticket_promedio: '100.00', ultima_compra: '2026-08-15 12:00:00'
          }], []];
        }
        assert.fail(`unexpected SQL: ${normalized}`);
      }
    }
  });

  const result = await service.rankClientes({ pagina: 2, limite: 500, buscar: "Ana%' OR 1=1 --" });

  assert.deepEqual(result.paginacion, { pagina: 2, limite: 100, total: 135, totalPaginas: 2 });
  assert.deepEqual(result.resumen, { clientesConCompras: 135, totalCompras: 1260, totalGastado: 126000.25, ticketPromedio: 100.000198, ultimaCompra: '2026-08-15 12:00:00' });
  assert.deepEqual(result.data, [{
    id: CLIENT_ID, nombre: 'Ana López', telefono: '555-0101', correo: 'ana@example.com', activo: false,
    origen_sucursal_id: LOCAL_BRANCH_ID, origen_sucursal_nombre: 'Sucursal Centro',
    estadisticas: { totalCompras: 126, totalGastado: 12600, ticketPromedio: 100, ultimaCompra: '2026-08-15 12:00:00' }
  }]);
  assert.equal(executed[0][0].includes("Ana%' OR 1=1 --"), false);
  assert.deepEqual(executed[0][1], ["%Ana%' OR 1=1 --%", "%Ana%' OR 1=1 --%", "%Ana%' OR 1=1 --%"]);
  assert.deepEqual(executed[1][1].slice(-2), [100, 100]);
  assert.doesNotMatch(executed[0][0], /cliente\.activo = \?/i);
  const aggregate = /INNER JOIN \((.*?)\) AS estadisticas/i.exec(executed[1][0])[1];
  assert.match(aggregate, /SUM\(total\).*AVG\(total\).*MAX\(fecha_compra\).*GROUP BY cliente_id/i);
  assert.doesNotMatch(aggregate, /LIMIT|OFFSET/i);
  assert.doesNotMatch(executed[0][0], /LIMIT|OFFSET/i);
  assert.match(executed[1][0], /ORDER BY estadisticas\.total_gastado DESC, estadisticas\.total_compras DESC, cliente\.nombre ASC, cliente\.id ASC/i);
  for (const [sql] of executed) {
    assert.match(sql, /NOT EXISTS.*eliminacion\.entidad = 'cliente'.*eliminacion\.entidad_id = cliente\.id.*\$\._eliminado.*= 'true'/i);
  }
});

for (const input of [
  { method: 'getCliente', includeAdminDetails: true },
  { method: 'getCliente', includeAdminDetails: false },
  { method: 'listPurchases' }
]) {
  test(`${input.method} ${input.includeAdminDetails === undefined ? 'history' : input.includeAdminDetails ? 'admin detail' : 'employee detail'} excludes a removed customer`, async () => {
    let queries = 0;
    const service = createClientesService({
      database: {
        async getConnection() { assert.fail('read-only details must not start a transaction'); },
        async execute(sql, parameters) {
          queries += 1;
          assert.equal(queries, 1, 'removed customer must not load subsequent purchase/statistics data');
          assert.match(sqlText(sql), /NOT EXISTS.*eliminacion\.entidad = 'cliente'.*\$\._eliminado.*= 'true'/i);
          assert.deepEqual(parameters, [CLIENT_ID]);
          return [[], []];
        }
      }
    });

    await assert.rejects(() => service[input.method]({ clienteId: CLIENT_ID, includeAdminDetails: input.includeAdminDetails }), error => error.status === 404);
    assert.equal(queries, 1);
  });
}

test('ranks active buyers when requested and excludes clients without purchases from the count', async () => {
  const executed = [];
  const service = createClientesService({
    database: {
      async getConnection() { assert.fail('read-only ranking must not start a transaction'); },
      async execute(sql, parameters) {
        const normalized = sqlText(sql);
        executed.push([normalized, parameters]);
        if (/^SELECT COUNT\(\*\) AS total,/i.test(normalized)) return [[{ total: 0 }], []];
        return [[], []];
      }
    }
  });

  const result = await service.rankClientes({ activo: 'activos' });

  assert.deepEqual(result, {
    data: [], paginacion: { pagina: 1, limite: 25, total: 0, totalPaginas: 0 },
    resumen: { clientesConCompras: 0, totalCompras: 0, totalGastado: 0, ticketPromedio: 0, ultimaCompra: null }
  });
  assert.match(executed[0][0], /INNER JOIN.*estadisticas\.cliente_id = cliente\.id.*cliente\.activo = \?/i);
  assert.deepEqual(executed[0][1], [1]);
  assert.deepEqual(executed[1][1], [1, 25, 0]);
});

test('ranking summary covers all filtered buyers independently of page size and uses an average weighted by purchases', async () => {
  const executed = [];
  const service = createClientesService({
    database: {
      async getConnection() { assert.fail('read-only ranking must not start a transaction'); },
      async execute(sql, parameters) {
        const normalized = sqlText(sql);
        executed.push([normalized, parameters]);
        if (/^SELECT COUNT\(\*\) AS total,/i.test(normalized)) {
          return [[{ total: '2', total_compras: '3', total_gastado: '150.25', ticket_promedio: '50.083333', ultima_compra: '2026-10-01 12:00:00' }], []];
        }
        return [[], []];
      }
    }
  });

  const first = await service.rankClientes({ buscar: ' Ana ', activo: 'activos', pagina: 1, limite: 1 });
  const beyondLastPage = await service.rankClientes({ buscar: ' Ana ', activo: 'activos', pagina: 3, limite: 2 });
  const expected = { clientesConCompras: 2, totalCompras: 3, totalGastado: 150.25, ticketPromedio: 50.083333, ultimaCompra: '2026-10-01 12:00:00' };

  assert.deepEqual(first.resumen, expected);
  assert.deepEqual(beyondLastPage.resumen, expected);
  assert.deepEqual(beyondLastPage.data, []);
  assert.equal(beyondLastPage.paginacion.total, expected.clientesConCompras);
  assert.deepEqual(executed[0][1], ['%Ana%', '%Ana%', '%Ana%', 1]);
  assert.deepEqual(executed[2][1], executed[0][1]);
  assert.deepEqual(executed[1][1], ['%Ana%', '%Ana%', '%Ana%', 1, 1, 0]);
  assert.deepEqual(executed[3][1], ['%Ana%', '%Ana%', '%Ana%', 1, 2, 4]);
  for (const index of [0, 2]) {
    assert.match(executed[index][0], /SUM\(estadisticas\.total_gastado\) \/ NULLIF\(SUM\(estadisticas\.total_compras\), 0\)/i);
    assert.doesNotMatch(executed[index][0], /AVG\(estadisticas\.ticket_promedio\)|LIMIT|OFFSET/i);
  }
});

test('rejects invalid buyer ranking filters before database access', async () => {
  const service = createClientesService({
    database: {
      async execute() { assert.fail('invalid ranking filters must not query the database'); },
      async getConnection() { assert.fail('ranking must not start a transaction'); }
    }
  });

  await assert.rejects(() => service.rankClientes({ pagina: '2abc' }), /paginación/i);
  await assert.rejects(() => service.rankClientes({ buscar: 'a'.repeat(121) }), /búsqueda/i);
  await assert.rejects(() => service.rankClientes({ activo: 'invalid' }), /filtro/i);
});


for (const [mes, inicio, fin] of [
  ['2026-09', '2026-09-01 06:00:00', '2026-10-01 06:00:00'],
  ['2024-02', '2024-02-01 06:00:00', '2024-03-01 06:00:00'],
  ['2025-12', '2025-12-01 06:00:00', '2026-01-01 06:00:00'],
  ['2021-04', '2021-04-01 06:00:00', '2021-05-01 05:00:00'],
]) {
  test(`monthly ranking ${mes} uses Mexico City boundaries before aggregation on both queries`, async () => {
    const calls = [];
    const database = { async execute(sql, parameters) {
      calls.push([sqlText(sql), parameters]);
      return calls.length === 1 ? [[{total:2,total_compras:4,total_gastado:'300.00',ticket_promedio:'75.00'}],[]] : [[],[]];
    }};
    const ranking = await createClientesService({database:{...database,async getConnection(){assert.fail("read should not acquire transaction");}}}).rankClientes({mes,pagina:2,limite:25,buscar:'Ana',activo:'1'});
    assert.equal(ranking.resumen.ticketPromedio,75);
    assert.deepEqual(ranking.periodo,{mes,inicio,fin,zonaHoraria:'America/Mexico_City'});
    assert.deepEqual(calls[0][1],[inicio,fin,'%Ana%','%Ana%','%Ana%',1]);
    assert.deepEqual(calls[1][1],[inicio,fin,'%Ana%','%Ana%','%Ana%',1,25,25]);
    for (const [sql] of calls) assert.match(sql,/WHERE fecha_compra >= \? AND fecha_compra < \? GROUP BY cliente_id/);
  });
}

test('invalid monthly filters fail before database access in every monthly read', async () => {
  const service = createClientesService({database:{async getConnection(){assert.fail("read transaction");},async execute(){assert.fail('invalid filter reached the database');}}});
  for (const mes of ['2026-13','2026-2','bad',['2026-09'],{},'9999-12']) {
    for (const call of [()=>service.rankClientes({mes}),()=>service.getCliente({clienteId:CLIENT_ID,mes}),()=>service.listPurchases({clienteId:CLIENT_ID,mes})]) {
      await assert.rejects(call, error=>error.status===422 && /mes/i.test(error.message));
    }
  }
});

test('customer monthly statistics and paginated history use the identical half-open range', async () => {
  const calls=[];
  const database={async execute(sql,parameters){
    calls.push([sqlText(sql),parameters]);
    if (/SELECT cliente.id/.test(sql)) return [[{id:CLIENT_ID,nombre:'Ana',activo:1,version:1}],[]];
    if (/SELECT id FROM clientes/.test(sqlText(sql))) return [[{id:CLIENT_ID}],[]];
    if (/COUNT\(\*\) AS total_compras/.test(sql)) return [[{total_compras:2,total_gastado:30,ticket_promedio:15}],[]];
    if (/COUNT\(\*\) AS total FROM/.test(sql)) return [[{total:30}],[]];
    return [[],[]];
  }};
  const service=createClientesService({database:{...database,async getConnection(){assert.fail("read should not acquire transaction");}}});
  const client=await service.getCliente({clienteId:CLIENT_ID,mes:'2026-09'});
  const history=await service.listPurchases({clienteId:CLIENT_ID,mes:'2026-09',pagina:2,limite:25});
  assert.equal(client.estadisticas.totalCompras,2);
  assert.equal(history.paginacion.totalPaginas,2);
  const range=[CLIENT_ID,'2026-09-01 06:00:00','2026-10-01 06:00:00'];
  assert.deepEqual(calls[1][1],range);
  assert.deepEqual(calls[3][1],range);
  assert.deepEqual(calls[4][1],[...range,25,25]);
});

test('monthly evolution includes zero months, uses local month at UTC midnight and filters in SQL', async () => {
  const calls=[];
  const database={async execute(sql,parameters=[]){
    calls.push([sqlText(sql),parameters]);
    if (calls.length===1) return [[{primera:'2025-07-01 02:00:00',ultima:'2026-09-30 20:00:00'}],[]];
    return [[{mes:'2025-06',total_compras:3,total_gastado:'450.00',ticket_promedio:'150.00',clientes_con_compras:2}],[]];
  }};
  const result=await createClientesService({database:{...database,async getConnection(){assert.fail("read should not acquire transaction");}}}).purchaseAnalytics({clienteId:CLIENT_ID,buscar:'Ana',activo:'1'});
  assert.equal(result.zonaHoraria,'America/Mexico_City');
  assert.equal(result.evolucion[0].mes,'2025-06');
  assert.equal(result.evolucion[0].ticketPromedio,150);
  assert.equal(result.evolucion[0].clientesConCompras,2);
  assert.equal(result.evolucion[1].totalCompras,0);
  assert.equal(result.evolucion[1].totalGastado,0);
  assert.ok(result.mesesDisponibles.includes('2026-09'));
  assert.deepEqual(calls[1][1].slice(0,3),['2025-06','2025-06-01 06:00:00','2025-07-01 06:00:00']);
  assert.deepEqual(calls[1][1].slice(-5),[CLIENT_ID,'%Ana%','%Ana%','%Ana%',1]);
  assert.match(calls[1][0],/COUNT\(DISTINCT compra.cliente_id\)/);
  assert.match(calls[1][0],/compra.fecha_compra >= periodo.inicio AND compra.fecha_compra < periodo.fin/);
  assert.match(calls[1][0],/JSON_EXTRACT/);
  assert.doesNotMatch(calls[1][0],/CONVERT_TZ/);
});

test('empty purchase extent returns an empty evolution without manufacturing statistics', async () => {
  let calls=0;
  const result=await createClientesService({database:{async getConnection(){assert.fail("read transaction");},async execute(){calls++;return [[{primera:null,ultima:null}],[]];}}}).purchaseAnalytics();
  assert.equal(calls,1);
  assert.deepEqual(result,{mesesDisponibles:[],evolucion:[],zonaHoraria:'America/Mexico_City'});
});
