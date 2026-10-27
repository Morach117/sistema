const test = require('node:test');
const assert = require('node:assert/strict');
const { createInventoryService } = require('../../services/inventario-service');

const employee = { id: 7, rol: 'empleado', permisos: ['inventario'] };
const admin = { id: 1, rol: 'admin', permisos: [] };
const inventory = { id: 2, nombre: 'Inventario 2026', estado: 'abierto' };
const assignment = { id: 3, inventario_id: 2, letra: 'L', usuario_id: 7, estado: 'pendiente' };
const item = { id: 4, inventario_id: 2, letra: 'L', cantidad: null, observacion: '', version: 0, reconteo_pendiente: 0, reconteo_nota: null };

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
  assert.deepEqual(result, { id: 4, cantidad: 0, observacion: 'No encontrado', version: 1, movimientoId: 8, reconteo_pendiente: 0, reconteo_nota: null });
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
  for (const method of ['create', 'assign', 'review', 'close', 'recount', 'reopen', 'exportRows']) {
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
  const movement = { id: 8, partida_id: 4, usuario_id: 7, cantidad_anterior: null, observacion_anterior: '', version_despues: 1, deshecho: 0, tipo: 'conteo', reconteo_anterior: 0, reconteo_nota_anterior: null };
  const undoResponses = (change = {}) => [[movement], [item], [inventory], [assignment], [{ ...item, cantidad: '2.50', version: 1 }], [{ ...movement, ...change }], { affectedRows: 1 }, { affectedRows: 1 }];
  const pool = database(undoResponses());
  const result = await createInventoryService({ pool }).undo({ id: 8, user: employee });
  assert.deepEqual(result, { id: 4, cantidad: null, observacion: '', version: 2, reconteo_pendiente: 0, reconteo_nota: null });
  for (const change of [{ usuario_id: 9 }, { version_despues: 0 }, { deshecho: 1 }, { tipo: 'reconteo' }]) {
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

test('admin corrects submitted and approved quantities without reopening closed inventories', async () => {
  for (const state of ['en_revision', 'aprobada']) {
    const responses = saveResponses({ estado: state });
    if (state === 'aprobada') responses.push({ affectedRows: 1 });
    const pool = database(responses);
    const result = await createInventoryService({ pool }).save({ id: 4, cantidad: 3.5, version: 0, user: admin });
    assert.equal(result.cantidad, 3.5);
    assert.equal(result.reconteo_pendiente, 0);
    const invalidation = pool.calls.find(([sql]) => sql.includes('UPDATE inventario_asignaciones'));
    assert.equal(Boolean(invalidation), state === 'aprobada');
    if (invalidation) {
      assert.ok(invalidation[0].includes("estado = 'en_revision'"));
      assert.ok(invalidation[0].includes('revisado_por = NULL'));
    }
  }
  const closed = database([[item], [{ ...inventory, estado: 'cerrado' }]]);
  await assert.rejects(createInventoryService({ pool: closed }).save({ id: 4, cantidad: 3, version: 0, user: admin }), { status: 409 });
});

test('single-item recount requires a note and version, preserves history and resets approval', async () => {
  const service = createInventoryService({ pool: database() });
  await assert.rejects(service.recount({ id: 4, nota: ' ', version: 0, user: admin }), { status: 422 });
  await assert.rejects(service.recount({ id: 4, nota: 'Revisar', version: '0', user: admin }), { status: 422 });
  const previous = { ...item, cantidad: '8.50', observacion: 'Estante dos', version: 2 };
  const pool = database([[item], [inventory], [{ ...assignment, estado: 'aprobada' }], [previous], { insertId: 9 }, { affectedRows: 1 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).recount({ id: 4, nota: '  Contar cajas  ', version: 2, user: admin });
  assert.deepEqual(result, { id: 4, cantidad: null, observacion: 'Estante dos', version: 3, reconteo_pendiente: 1, reconteo_nota: 'Contar cajas' });
  const history = pool.calls.find(([sql]) => sql.includes('INSERT INTO inventario_movimientos'));
  assert.ok(history[1].includes('8.50'));
  assert.ok(history[1].includes('reconteo'));
  assert.ok(pool.calls.some(([sql]) => sql.includes("estado = 'pendiente'")));
  assert.deepEqual(pool.calls.slice(-2), [['commit'], ['release']]);
});

test('recount rejects stale products and saves clear the mark while undo restores it', async () => {
  const stale = database([[item], [inventory], [assignment], [item]]);
  await assert.rejects(createInventoryService({ pool: stale }).recount({ id: 4, nota: 'Verificar', version: 3, user: admin }), { status: 409 });
  const recounted = { ...item, reconteo_pendiente: 1, reconteo_nota: 'Revisar estante' };
  const saving = database([[item], [inventory], [assignment], [recounted], { affectedRows: 1 }, { insertId: 8 }]);
  const saved = await createInventoryService({ pool: saving }).save({ id: 4, cantidad: 0, version: 0, user: employee });
  assert.equal(saved.reconteo_pendiente, 0);
  const history = saving.calls.find(([sql]) => sql.includes('INSERT INTO inventario_movimientos'));
  assert.ok(history[0].includes('reconteo_anterior'));
  assert.ok(history[1].includes('Revisar estante'));
  const movement = { id: 8, partida_id: 4, usuario_id: 7, cantidad_anterior: null, observacion_anterior: '', version_despues: 1, deshecho: 0, tipo: 'conteo', reconteo_anterior: 1, reconteo_nota_anterior: 'Revisar estante' };
  const undoing = database([[movement], [item], [inventory], [assignment], [{ ...item, cantidad: 0, version: 1 }], [movement], { affectedRows: 1 }, { affectedRows: 1 }]);
  const undone = await createInventoryService({ pool: undoing }).undo({ id: 8, user: employee });
  assert.equal(undone.reconteo_pendiente, 1);
  assert.equal(undone.reconteo_nota, 'Revisar estante');
});

test('whole-letter recount records every product before clearing quantities', async () => {
  const first = { ...item, cantidad: '2.00' };
  const second = { ...item, id: 5, cantidad: '3.00', version: 4 };
  const pool = database([[assignment], [inventory], [assignment], [first, second], { insertId: 8 }, { affectedRows: 1 }, { insertId: 9 }, { affectedRows: 1 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).review({ id: 3, accion: 'reconteo', nota: 'Verificar toda la letra', user: admin });
  assert.equal(result.estado, 'pendiente');
  const histories = pool.calls.filter(([sql]) => sql.includes('INSERT INTO inventario_movimientos'));
  assert.equal(histories.length, 2);
  assert.ok(histories.every(([, values]) => values.includes('reconteo')));
  const failed = database([[assignment], [inventory], [assignment], [first, second], { insertId: 8 }, { affectedRows: 1 }, new Error('history unavailable')]);
  await assert.rejects(createInventoryService({ pool: failed }).review({ id: 3, accion: 'reconteo', nota: 'Verificar', user: admin }), /history unavailable/);
  assert.deepEqual(failed.calls.slice(-2), [['rollback'], ['release']]);
});

test('recount products are exposed to employees and prioritized in list order', async () => {
  const pool = database([[{ ...assignment, total: 1, contados: 0, reconteos: '1' }], [{ total: 1 }], [{ ...item, descripcion: 'Lápiz', clave_sicar: '01', reconteo_pendiente: 1, reconteo_nota: 'Revisar' }]]);
  const result = await createInventoryService({ pool }).products({ id: 3, estado: 'reconteo', user: employee });
  assert.equal(result.productos[0].reconteo_pendiente, 1);
  assert.equal(result.productos[0].reconteo_nota, 'Revisar');
  assert.equal(result.asignacion.reconteos, 1);
  assert.ok(pool.calls.some(([sql]) => /ORDER BY p\.reconteo_pendiente DESC/.test(sql)));
  assert.ok(pool.calls.some(([sql]) => sql.includes('p.reconteo_pendiente = 1')));
});

test('submission and approval reject unresolved recount even if a quantity exists', async () => {
  const pending = database([[assignment], [inventory], [assignment], [{ total: 1, contados: 1, reconteos: 1 }]]);
  await assert.rejects(createInventoryService({ pool: pending }).submit({ id: 3, user: employee }), { status: 409 });
  const review = { ...assignment, estado: 'en_revision' };
  const approving = database([[review], [inventory], [review], [{ total: 1, contados: 1, reconteos: 1 }]]);
  await assert.rejects(createInventoryService({ pool: approving }).review({ id: 3, accion: 'aprobar', user: admin }), { status: 409 });
});

test('explicit reopening preserves every count and rejects open inventories', async () => {
  const pool = database([[{ ...inventory, estado: 'cerrado' }], { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).reopen({ id: 2, user: admin });
  assert.equal(result.estado, 'abierto');
  assert.equal(pool.calls.some(([sql]) => sql.includes('inventario_partidas')), false);
  const open = database([[inventory]]);
  await assert.rejects(createInventoryService({ pool: open }).reopen({ id: 2, user: admin }), { status: 409 });
});

test('export reads approved rows from one transaction and preserves product codes', async () => {
  const product = { id: 4, clave_sicar: '00001', codigo_barras: '0000750', descripcion: 'Lápiz', existencia: '7.00', cantidad: '2.50', diferencia: '-4.50', empleado: 'Ana', observacion: 'Estante', letra: 'L' };
  const pool = database([[inventory], [product]]);
  const result = await createInventoryService({ pool }).exportRows({ id: 2, user: admin });
  assert.equal(result.productos[0].clave_sicar, '00001');
  assert.equal(result.productos[0].codigo_barras, '0000750');
  assert.equal(result.productos[0].cantidad, 2.5);
  assert.equal(result.productos[0].diferencia, -4.5);
  assert.deepEqual(pool.calls.slice(0, 2), [['acquire'], ['begin']]);
  assert.deepEqual(pool.calls.slice(-2), [['commit'], ['release']]);
  const selected = pool.calls.find(([sql]) => sql.includes('FROM inventario_partidas'));
  assert.ok(selected[0].includes("a.estado = 'aprobada'"));
  assert.ok(selected[0].includes('p.cantidad IS NOT NULL'));
  assert.ok(selected[0].includes('p.reconteo_pendiente = 0'));
  const empty = database([[inventory], []]);
  await assert.rejects(createInventoryService({ pool: empty }).exportRows({ id: 2, user: admin }), { status: 409 });
});
