const test = require('node:test');
const assert = require('node:assert/strict');
const { createInventoryService } = require('../../services/inventario-service');

const employee = { id: 7, rol: 'empleado', permisos: ['inventario'] };
const admin = { id: 1, rol: 'admin', permisos: [] };
const inventory = { id: 2, nombre: 'Inventario 2026', estado: 'abierto' };
const assignment = { id: 3, inventario_id: 2, letra: 'L', usuario_id: 7, estado: 'pendiente' };
const item = { id: 4, inventario_id: 2, letra: 'L', cantidad: null, observacion: '', version: 0 };

function database(responses = []) {
  const calls = [];
  const pool = {
    calls,
    async getConnection() { calls.push(['acquire']); return pool; },
    async beginTransaction() { calls.push(['begin']); },
    async commit() { calls.push(['commit']); },
    async rollback() { calls.push(['rollback']); },
    release() { calls.push(['release']); },
    async execute(sql, values) {
      calls.push([sql, values]);
      const result = responses.shift();
      if (result instanceof Error) throw result;
      if (result === undefined) throw new Error(`Unexpected SQL: ${sql}`);
      return [result];
    },
  };
  pool.query = pool.execute;
  return pool;
}

const saveResponses = (overrides = {}) => [
  [item], [inventory], [{ ...assignment, ...overrides }], [item],
  { affectedRows: 1 }, { insertId: 8 },
];

test('rejects invalid counts and versions before acquiring a connection', async () => {
  const pool = database();
  const service = createInventoryService({ pool });
  for (const cantidad of [null, '', '  ', true, [], {}, -1, '1e2', Infinity, NaN, 1.001, '1,25', 100000000]) {
    await assert.rejects(service.save({ id: 4, cantidad, version: 0, user: employee }), { status: 422 });
  }
  for (const version of [undefined, null, -1, 0.1, '0', true]) {
    await assert.rejects(service.save({ id: 4, cantidad: 0, version, user: employee }), { status: 422 });
  }
  assert.equal(pool.calls.length, 0);
});

test('accepts a physical zero and records the prior value in the same transaction', async () => {
  const pool = database(saveResponses());
  const result = await createInventoryService({ pool }).save({ id: '4', cantidad: 0, version: 0, observacion: ' No encontrado ', user: employee });
  assert.deepEqual(result, { id: 4, cantidad: 0, observacion: 'No encontrado', version: 1, movimientoId: 8 });
  assert.ok(pool.calls.some(([sql, values]) => sql.includes('UPDATE inventario_partidas') && values.includes(0)));
  const history = pool.calls.find(([sql]) => sql.includes('INSERT INTO inventario_movimientos'));
  assert.ok(history[1].includes(null));
  assert.deepEqual(pool.calls.slice(-2), [['commit'], ['release']]);
  const locks = pool.calls.filter(([sql]) => sql.includes('FOR UPDATE')).map(([sql]) => sql);
  assert.ok(locks[0].includes('FROM inventarios'));
  assert.ok(locks[1].includes('FROM inventario_asignaciones'));
  assert.ok(locks[2].includes('FROM inventario_partidas'));
});

test('ownership, submitted state and stale versions prevent writes and roll back', async () => {
  for (const [override, status] of [[{ usuario_id: 8 }, 403], [{ estado: 'en_revision' }, 409], [{ estado: 'aprobada' }, 409]]) {
    const pool = database(saveResponses(override));
    await assert.rejects(createInventoryService({ pool }).save({ id: 4, cantidad: 2, version: 0, user: employee }), { status });
    assert.equal(pool.calls.filter(([sql]) => sql.startsWith('UPDATE')).length, 0);
    assert.deepEqual(pool.calls.slice(-2), [['rollback'], ['release']]);
  }
  const pool = database(saveResponses());
  await assert.rejects(createInventoryService({ pool }).save({ id: 4, cantidad: 2, version: 9, user: employee }), { status: 409 });
  assert.deepEqual(pool.calls.slice(-2), [['rollback'], ['release']]);
});

test('database failure rolls back count and its history', async () => {
  const responses = saveResponses();
  responses[responses.length - 1] = new Error('history unavailable');
  const pool = database(responses);
  await assert.rejects(createInventoryService({ pool }).save({ id: 4, cantidad: 1.25, version: 0, user: employee }), /history unavailable/);
  assert.deepEqual(pool.calls.slice(-2), [['rollback'], ['release']]);
});

test('employee cannot create, assign, review or close inventories', async () => {
  const pool = database();
  const service = createInventoryService({ pool });
  for (const method of ['create', 'assign', 'review', 'close']) {
    await assert.rejects(service[method]({ id: 2, nombre: 'Prueba', usuarioId: 7, letras: ['L'], accion: 'aprobar', user: employee }), { status: 403 });
  }
  assert.equal(pool.calls.length, 0);
});

test('cannot submit incomplete counts but zero is already counted', async () => {
  const pool = database([[assignment], [inventory], [assignment], [{ total: 2, contados: 1 }]]);
  await assert.rejects(createInventoryService({ pool }).submit({ id: 3, user: employee }), { status: 409 });
  assert.deepEqual(pool.calls.slice(-2), [['rollback'], ['release']]);
  const complete = database([[assignment], [inventory], [assignment], [{ total: 2, contados: 2 }], { affectedRows: 1 }]);
  const result = await createInventoryService({ pool: complete }).submit({ id: 3, user: employee });
  assert.equal(result.estado, 'en_revision');
  assert.ok(complete.calls.some(([sql]) => sql.includes('cantidad IS NOT NULL')));
});

test('undo only restores an unchanged count by the original author', async () => {
  const movement = { id: 8, partida_id: 4, usuario_id: 7, cantidad_anterior: null, observacion_anterior: '', version_despues: 1, deshecho: 0 };
  const undoResponses = (change = {}) => [[movement], [item], [inventory], [assignment], [{ ...item, cantidad: '2.50', version: 1 }], [{ ...movement, ...change }], { affectedRows: 1 }, { affectedRows: 1 }];
  const pool = database(undoResponses());
  const result = await createInventoryService({ pool }).undo({ id: 8, user: employee });
  assert.deepEqual(result, { id: 4, cantidad: null, observacion: '', version: 2 });
  for (const change of [{ usuario_id: 9 }, { version_despues: 0 }, { deshecho: 1 }]) {
    const invalid = database(undoResponses(change));
    await assert.rejects(createInventoryService({ pool: invalid }).undo({ id: 8, user: employee }), (error) => [403, 409].includes(error.status));
    assert.deepEqual(invalid.calls.slice(-2), [['rollback'], ['release']]);
  }
});

test('returning requires a reason and preserves previously entered counts', async () => {
  const pool = database();
  await assert.rejects(createInventoryService({ pool }).review({ id: 3, accion: 'devolver', nota: '  ', user: admin }), { status: 422 });
  assert.equal(pool.calls.length, 0);
  const approved = { ...assignment, estado: 'aprobada' };
  const editable = database([[approved], [inventory], [approved], { affectedRows: 1 }]);
  const result = await createInventoryService({ pool: editable }).review({ id: 3, accion: 'devolver', nota: 'Verificar estante', user: admin });
  assert.equal(result.estado, 'pendiente');
  assert.equal(editable.calls.filter(([sql]) => sql.includes('UPDATE inventario_partidas')).length, 0);
});

test('employee products never expose expected stock and disallow differences filtering', async () => {
  const pool = database([[{ ...assignment, inventario_nombre: 'Inventario', inventario_estado: 'abierto', empleado: 'Ana', total: 1, contados: 1 }], [{ total: 1 }], [{ id: 4, clave_sicar: 'L-1', codigo_barras: '750', descripcion: 'Lápiz', cantidad: '2.50', observacion: '', version: 1, existencia: '99.00', diferencia: '-96.50' }]]);
  const result = await createInventoryService({ pool }).products({ id: 3, user: employee });
  assert.equal(result.productos[0].cantidad, 2.5);
  assert.equal('existencia' in result.productos[0], false);
  assert.equal('diferencia' in result.productos[0], false);
  await assert.rejects(createInventoryService({ pool: database() }).products({ id: 3, estado: 'diferencias', user: employee }), { status: 403 });
});

test('closing refuses unassigned or unapproved letters', async () => {
  const pool = database([[inventory], [{ pendientes: 1, total: 5 }]]);
  await assert.rejects(createInventoryService({ pool }).close({ id: 2, user: admin }), { status: 409 });
  assert.deepEqual(pool.calls.slice(-2), [['rollback'], ['release']]);
});

test('creating a campaign snapshots the existing catalog without updating live stock', async () => {
  const pool = database([{ insertId: 2 }, { affectedRows: 4 }]);
  assert.deepEqual(await createInventoryService({ pool }).create({ nombre: '  Inventario 2026  ', user: admin }), { id: 2 });
  assert.ok(pool.calls.some(([sql]) => sql.includes('INSERT INTO inventario_partidas') && sql.includes('FROM cat_productos')));
  assert.equal(pool.calls.some(([sql]) => /UPDATE\s+cat_productos/i.test(sql)), false);
});

test('employee list totals and summary are scoped to the assigned employee', async () => {
  const pool = database([[{ ...inventory, total: 3, contados: '1' }], [inventory], [{ letra: 'L', total: '3', contados: '1', asignacion_id: 3, usuario_id: 7, empleado: 'Ana', estado: 'pendiente' }]]);
  const service = createInventoryService({ pool });
  const inventories = await service.list({ user: employee });
  const summary = await service.summary({ id: 2, user: employee });
  assert.equal(inventories[0].contados, 1);
  assert.deepEqual(summary.empleados, []);
  assert.equal('diferencias' in summary.letras[0], false);
  const queries = pool.calls.filter(([sql]) => sql.startsWith('SELECT'));
  assert.ok(queries.every(([, parameters]) => parameters.includes(employee.id)));
  assert.ok(queries[0][0].includes('a.usuario_id = ?'));
  assert.ok(queries[1][0].includes('EXISTS'));
});

test('reassignment preserves counts and rejects submitted letters atomically', async () => {
  const responses = [[inventory], [{ id: 8 }], [{ id: 4 }], [assignment], { affectedRows: 1 }];
  const pool = database(responses);
  assert.deepEqual(await createInventoryService({ pool }).assign({ id: 2, usuarioId: 8, letras: ['L', 'L'], user: admin }), { asignadas: 1 });
  assert.equal(pool.calls.some(([sql]) => sql.includes('UPDATE inventario_partidas')), false);
  assert.ok(pool.calls.some(([sql]) => sql.includes("up.modulo = 'inventario'")));
  const invalid = database([[inventory], [{ id: 8 }], [{ id: 4 }], [{ ...assignment, estado: 'en_revision' }]]);
  await assert.rejects(createInventoryService({ pool: invalid }).assign({ id: 2, usuarioId: 8, letras: ['L'], user: admin }), { status: 409 });
  assert.deepEqual(invalid.calls.slice(-2), [['rollback'], ['release']]);
});

test('closed inventory prevents save and all writes require module permission', async () => {
  const pool = database([[item], [{ ...inventory, estado: 'cerrado' }]]);
  await assert.rejects(createInventoryService({ pool }).save({ id: 4, cantidad: 2, version: 0, user: employee }), { status: 409 });
  assert.equal(pool.calls.some(([sql]) => sql.startsWith('UPDATE')), false);
  const denied = database();
  const service = createInventoryService({ pool: denied });
  for (const method of ['list', 'summary', 'products', 'save', 'undo', 'submit']) {
    await assert.rejects(service[method]({ id: 4, cantidad: 2, version: 0, user: { ...employee, permisos: [] } }), { status: 403 });
  }
  assert.equal(denied.calls.length, 0);
});
