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
  assert.deepEqual(result, { id: 4, cantidad: 0, observacion: 'No encontrado', version: 1, movimientoId: 8, reconteo_pendiente: 0, reconteo_nota: null, cero_completado: false });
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
  for (const method of ['create', 'assign', 'review', 'close', 'recount', 'reopen', 'exportRows', 'reviewCounts', 'validateCount', 'completeZeros', 'zeroProducts', 'deleteZeroProduct']) {
    await assert.rejects(service[method]({ id: 2, nombre: 'Prueba', usuarioId: 7, letras: ['L'], accion: 'aprobar', user: employee }), { status: 403 });
  }
  assert.equal(pool.calls.length, 0);
});

test('review attributes saved counts to their actual users and keeps the first count during a recount', async () => {
  const current = { ...item, descripcion: 'Lápiz', clave_sicar: 'L-1', existencia: '8.00', asignacion_id: 3, estado_asignacion: 'pendiente', reconteo_pendiente: 1 };
  const first = { ...current, usuario_id: '7', nombre: 'Ana', usuario: 'ana', cantidad_conteo: '4.00', contado_en: '2026-11-25' };
  const second = { ...current, usuario_id: '8', nombre: 'Luis', usuario: 'luis', cantidad_conteo: '6.00', contado_en: '2026-11-26' };
  const third = { ...first, cantidad_conteo: '7.00', contado_en: '2026-11-27' };
  const pool = database([[inventory], [first, second, third]]);
  const result = await createInventoryService({ pool }).reviewCounts({ id: 2, user: admin });
  assert.deepEqual(result.usuarios.map(({ id, total }) => [id, total]), [[7, 1], [8, 1]]);
  assert.deepEqual(result.usuarios.map(({ productos: [product] }) => [product.cantidad, product.cantidad_inicial, product.cantidad_actual]), [[7, 4, null], [6, 4, null]]);
  assert.deepEqual(result.usuarios[0].productos[0].conteos.map(({ cantidad }) => cantidad), [4, 7]);
  assert.equal(result.usuarios[0].productos[0].contado_por, null);
  assert.match(pool.calls[1][0], /m\.deshecho = 0/);

  const updated = [first, second, third].map((row) => ({ ...row, cantidad: '7.00', reconteo_pendiente: 0, validado_por: admin.id, verificado_en: new Date('2026-12-16T18:00:00.000Z'), verificado_por: 'Administrador' }));
  const active = await createInventoryService({ pool: database([[inventory], updated]) }).reviewCounts({ id: 2, user: admin });
  assert.deepEqual(active.usuarios.map(({ productos: [product] }) => [product.contado_por, product.validado, product.verificado_en, product.verificado_por]), [
    [7, true, '2026-12-16T18:00:00.000Z', 'Administrador'],
    [7, true, '2026-12-16T18:00:00.000Z', 'Administrador'],
  ]);
});

test('completes all unresolved zeros in the open inventory in a single update', async () => {
  const pool = database([[inventory], { affectedRows: 2 }, { affectedRows: 2 }]);
  const result = await createInventoryService({ pool }).completeZeros({ id: 2, user: admin });
  assert.deepEqual(result, { completados: 2 });
  assert.ok(pool.calls.some(([sql]) => sql.includes('INSERT INTO inventario_movimientos') && sql.includes("'validacion'")));
  assert.ok(pool.calls.some(([sql]) => sql.includes('SET p.cero_completado_por = ?') && sql.includes('p.cantidad = 0 AND p.reconteo_pendiente = 0')));
  const closed = database([[{ ...inventory, estado: 'cerrado' }]]);
  await assert.rejects(createInventoryService({ pool: closed }).completeZeros({ id: 2, user: admin }), { status: 409 });
});

test('validates the current product version even when other products in the assignment are uncounted', async () => {
  const counted = { ...item, cantidad: '2.00', version: 1, contado_por: employee.id };
  const locked = (row) => [[row], [inventory], [assignment], [row]];
  const pool = database([...locked(counted), { affectedRows: 1 }, { insertId: 15 }]);
  const validated = await createInventoryService({ pool }).validateCount({ id: 4, version: 1, user: { ...admin, nombre: 'Admin' } });
  assert.equal(validated.id, 4);
  assert.equal(validated.version, 1);
  assert.equal(validated.validado, true);
  assert.match(validated.verificado_en, /^\d{4}-\d{2}-\d{2}T/);
  assert.equal(validated.verificado_por, 'Admin');
  assert.deepEqual(pool.calls.find(([sql]) => sql.startsWith('UPDATE'))[1], [admin.id, 4]);
  assert.ok(pool.calls.some(([sql, params]) => sql.includes('INSERT INTO inventario_movimientos') && params.includes('validacion')));
  assert.deepEqual(pool.calls.slice(-2), [['commit'], ['release']]);
  const already = database(locked({ ...counted, validado_por: admin.id }));
  await createInventoryService({ pool: already }).validateCount({ id: 4, version: 1, user: admin });
  assert.equal(already.calls.some(([sql]) => sql.startsWith('UPDATE')), false);
  for (const invalid of [{ ...counted, version: 2 }, { ...counted, cantidad: null }, { ...counted, reconteo_pendiente: 1 }]) {
    const conflict = database(locked(invalid));
    await assert.rejects(createInventoryService({ pool: conflict }).validateCount({ id: 4, version: 1, user: admin }), { status: 409 });
    assert.equal(conflict.calls.some(([sql]) => sql.startsWith('UPDATE')), false);
  }
});

test('undo restores the prior counter and clears validations on a changed quantity', async () => {
  const movement = { id: 9, partida_id: 4, usuario_id: admin.id, cantidad_anterior: '2.00', observacion_anterior: '', version_despues: 2, deshecho: 0, tipo: 'conteo' };
  const counted = { ...item, cantidad: '3.00', version: 2, contado_por: admin.id, validado_por: admin.id };
  const previouslyCounted = new Date('2026-11-27T09:00:00Z');
  const pool = database([[movement], [item], [inventory], [assignment], [counted], [movement],
    [{ usuario_id: employee.id, creado_en: previouslyCounted }], { affectedRows: 1 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).undo({ id: 9, user: admin });
  assert.equal(result.cantidad, 2);
  const [sql, parameters] = pool.calls.find(([query]) => query.includes('UPDATE inventario_partidas'));
  assert.match(sql, /validado_por = NULL/);
  assert.ok(parameters.includes(employee.id));
  assert.ok(parameters.includes(previouslyCounted));
});

test('zero product removal verifies the current catalog and protects warehouse history', async () => {
  const zero = { ...item, clave_sicar: 'L-1', cantidad: '0.00', cero_completado_por: admin.id };
  const dependencies = [{ table_name: 'bodega_movimientos' }];
  const responses = [[item], [inventory], [assignment], [zero], [{ clave_sicar: 'L-1', existencia: '0.00' }], [], dependencies];
  const blocked = database([...responses, [{ clave_sicar: 'L-1' }]]);
  await assert.rejects(createInventoryService({ pool: blocked }).deleteZeroProduct({ id: 2, partidaId: 4, user: admin }), { status: 409 });
  assert.equal(blocked.calls.some(([sql]) => sql.startsWith('DELETE')), false);
  const pool = database([...responses, [], { affectedRows: 1 }, { insertId: 9 }]);
  assert.deepEqual(await createInventoryService({ pool }).deleteZeroProduct({ id: 2, partidaId: 4, user: admin }), { id: 4 });
  assert.equal(pool.calls.filter(([sql]) => sql.startsWith('DELETE')).length, 1);
  assert.ok(pool.calls.some(([sql, params]) => sql.includes('INSERT INTO inventario_movimientos') && params.includes('eliminacion_catalogo')));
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
  assert.deepEqual(result, { id: 4, cantidad: null, observacion: '', version: 2, reconteo_pendiente: 0, reconteo_nota: null, cero_completado: false });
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
  const pool = database([[{ ...assignment, inventario_nombre: 'Inventario', inventario_estado: 'abierto', empleado: 'Ana', total: 1, contados: 1 }], [{ total: 1 }], [{ id: 4, clave_sicar: 'L-1', codigo_barras: '750', descripcion: 'Lápiz', cantidad: '2.50', observacion: '', version: 1, existencia: '99.00', diferencia: '-96.50', cantidad_inicial: '0.00' }]]);
  const result = await createInventoryService({ pool }).products({ id: 3, user: employee });
  assert.equal(result.productos[0].cantidad, 2.5);
  assert.equal(result.productos[0].cantidad_inicial, 0);
  assert.equal('diferencia_sistema' in result.productos[0], false);
  assert.equal('existencia' in result.productos[0], false);
  assert.equal('diferencia' in result.productos[0], false);
  assert.equal('validado' in result.productos[0], false);
  assert.equal('cero_completado' in result.productos[0], false);
  assert.equal('verificado_en' in result.productos[0], false);
  await assert.rejects(createInventoryService({ pool: database() }).products({ id: 3, estado: 'diferencias', user: employee }), { status: 403 });

  const searchPool = database([
    [{ ...assignment, inventario_nombre: 'Inventario', inventario_estado: 'abierto', empleado: 'Ana', total: 2, contados: 2 }],
    [{ total: 1 }],
    [{ id: 4, clave_sicar: '750123', codigo_barras: '0750123', descripcion: 'Cuaderno', cantidad: '2.00', observacion: '', version: 1, existencia: '2.00', diferencia: '0.00', cantidad_inicial: '2.00', validado_por: 1, contado_en: new Date('2026-12-21T15:00:00.000Z'), verificado_en: new Date('2026-12-21T16:00:00.000Z'), verificado_por: 'Admin' }],
  ]);
  const adminSearch = await createInventoryService({ pool: searchPool }).products({ id: 3, search: '0750123', user: admin });
  assert.equal(adminSearch.productos[0].verificado_en, '2026-12-21T16:00:00.000Z');
  assert.equal(adminSearch.productos[0].verificado_por, 'Admin');
  assert.match(searchPool.calls[2][0], /WHEN p\.codigo_barras = \? OR p\.clave_sicar = \? THEN 0/);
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
    assert.equal(result.validado, true);
    const itemUpdate = pool.calls.find(([sql]) => sql.includes('UPDATE inventario_partidas'));
    assert.ok(itemUpdate[0].includes('validado_por = ?'));
    assert.equal(itemUpdate[1][4], admin.id);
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

test('single-item recount accepts a missing note, validates versions and resets approval while preserving history', async () => {
  const service = createInventoryService({ pool: database() });
  await assert.rejects(service.recount({ id: 4, nota: 'Revisar', version: '0', user: admin }), { status: 422 });
  const previous = { ...item, cantidad: '8.50', observacion: 'Estante dos', version: 2 };
  const withoutNote = database([[item], [inventory], [assignment], [previous], { insertId: 9 }, { affectedRows: 1 }, { affectedRows: 1 }]);
  const defaulted = await createInventoryService({ pool: withoutNote }).recount({ id: 4, version: 2, user: admin });
  assert.match(defaulted.reconteo_nota, /Vuelve a contar/);
  const pool = database([[item], [inventory], [{ ...assignment, estado: 'aprobada' }], [previous], { insertId: 9 }, { affectedRows: 1 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).recount({ id: 4, nota: '  Contar cajas  ', version: 2, user: admin });
  assert.deepEqual(result, { id: 4, cantidad: null, observacion: 'Estante dos', version: 3, reconteo_pendiente: 1, reconteo_nota: 'Contar cajas', cero_completado: false });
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
  assert.ok(selected[0].includes('p.validado_por IS NOT NULL'));
  assert.ok(selected[0].includes('p.cero_completado_por IS NOT NULL'));
  assert.ok(selected[0].includes('p.cantidad IS NOT NULL'));
  assert.ok(selected[0].includes('p.reconteo_pendiente = 0'));
  const empty = database([[inventory], []]);
  await assert.rejects(createInventoryService({ pool: empty }).exportRows({ id: 2, user: admin }), { status: 409 });
});

test('export preview returns validated and zero-completed items with breakdown and count/verify timestamps without marking exported versions', async () => {
  const countedAt = new Date('2026-12-16T15:10:00.000Z');
  const verifiedAt = new Date('2026-12-16T16:25:00.000Z');
  const validated = { id: 4, clave_sicar: 'B-1', codigo_barras: '7501', descripcion: 'Bolígrafo', existencia: '10.00', cantidad: '13.00', diferencia: '3.00', empleado: 'Ana', observacion: '', letra: 'B', version: 1, exportado_version: null, validado_por: 1, cero_completado_por: null, contado_en: countedAt, verificado_en: verifiedAt, verificado_por: 'Administrador' };
  const zero = { id: 5, clave_sicar: 'B-2', codigo_barras: '7502', descripcion: 'Borrador', existencia: '2.00', cantidad: '0.00', diferencia: '-2.00', empleado: 'Ana', observacion: '', letra: 'B', version: 1, exportado_version: 1, validado_por: null, cero_completado_por: 1, contado_en: countedAt, verificado_en: null, verificado_por: 'Administrador' };
  const pool = database([[inventory], [validated, zero]]);
  const preview = await createInventoryService({ pool }).previewExport({ id: 2, tipo: 'total', user: admin });
  assert.deepEqual(preview.resumen, { total: 2, validados: 1, ceros: 1, letras_aprobadas: 0 });
  assert.equal(preview.productos[0].origen, 'validado');
  assert.equal(preview.productos[0].descargado, false);
  assert.equal(preview.productos[0].contado_en, '2026-12-16T15:10:00.000Z');
  assert.equal(preview.productos[0].verificado_en, '2026-12-16T16:25:00.000Z');
  assert.equal(preview.productos[0].verificado_por, 'Administrador');
  assert.equal(preview.productos[1].origen, 'cero_completado');
  assert.equal(preview.productos[1].descargado, true);
  assert.equal(pool.calls.some(([sql]) => sql.startsWith('UPDATE')), false);
  await assert.rejects(createInventoryService({ pool: database() }).previewExport({ id: 2, tipo: 'nuevo', user: employee }), { status: 403 });
});

test('exportHistory groups downloaded new batches newest-first with timestamps and exportBatchRows replays a batch', async () => {
  const lote1 = '11111111-1111-4111-8111-111111111111';
  const lote2 = '22222222-2222-4222-8222-222222222222';
  const rowsData = [
    {
      movimiento_id: 10, partida_id: 4, cantidad_anterior: '10.00', cantidad_nueva: '12.00',
      observacion_anterior: lote1,
      observacion_nueva: JSON.stringify({ lote: lote1, origen: 'validado', contado_en: '2026-12-16T14:00:00.000Z', verificado_en: '2026-12-16T15:00:00.000Z', verificado_por: 'Admin', empleado: 'Ana' }),
      version_despues: 1, descargado_en: new Date('2026-12-16T15:30:00.000Z'), descargado_por: 'Admin',
      clave_sicar: 'B-1', codigo_barras: '7501', descripcion: 'Bolígrafo', letra: 'B', observacion: '',
    },
    {
      movimiento_id: 11, partida_id: 5, cantidad_anterior: '3.00', cantidad_nueva: '0.00',
      observacion_anterior: lote2,
      observacion_nueva: JSON.stringify({ lote: lote2, origen: 'cero_completado', contado_en: '2026-12-16T16:00:00.000Z', verificado_en: '2026-12-16T16:45:00.000Z', verificado_por: 'Admin', empleado: 'Luis' }),
      version_despues: 2, descargado_en: new Date('2026-12-16T17:00:00.000Z'), descargado_por: 'Admin',
      clave_sicar: 'A-1', codigo_barras: '7502', descripcion: 'Ábaco', letra: 'A', observacion: '',
    },
  ];
  const history = await createInventoryService({ pool: database([[inventory], rowsData]) }).exportHistory({ id: 2, user: admin });
  assert.equal(history.lotes.length, 2);
  assert.equal(history.lotes[0].numero, 2);
  assert.equal(history.lotes[0].lote_id, lote2);
  assert.equal(history.lotes[0].productos[0].contado_en, '2026-12-16T16:00:00.000Z');
  assert.equal(history.lotes[0].productos[0].verificado_en, '2026-12-16T16:45:00.000Z');
  assert.equal(history.lotes[1].numero, 1);
  assert.equal(history.lotes[1].lote_id, lote1);

  const batchRows = await createInventoryService({
    pool: database([[inventory], [{ id: 4, existencia: '10.00', cantidad: '12.00', observacion_nueva: rowsData[0].observacion_nueva, clave_sicar: 'B-1', codigo_barras: '7501', descripcion: 'Bolígrafo', letra: 'B', observacion: '', empleado: 'Ana' }]]),
  }).exportBatchRows({ id: 2, loteId: lote1, user: admin });
  assert.equal(batchRows.lote_id, lote1);
  assert.equal(batchRows.productos[0].diferencia, 2);
  await assert.rejects(createInventoryService({ pool: database() }).exportBatchRows({ id: 2, loteId: 'invalid', user: admin }), { status: 422 });
  await assert.rejects(createInventoryService({ pool: database([[inventory], []]) }).exportBatchRows({ id: 2, loteId: lote1, user: admin }), { status: 404 });
});

test('open inventories compare against current cat_productos stock and freeze it on close', async () => {
  const row = { ...item, descripcion: 'Bolígrafo', clave_sicar: '071641204331', existencia: '10.00', cantidad: '8.00', asignacion_id: 3, estado_asignacion: 'pendiente', usuario_id: 7, nombre: 'Ana', usuario: 'ana', cantidad_conteo: '8.00', contado_en: '2026-12-12' };
  const openReview = database([[inventory], [row]]);
  await createInventoryService({ pool: openReview }).reviewCounts({ id: 2, user: admin });
  assert.match(openReview.calls[1][0], /LEFT JOIN cat_productos c/);
  assert.match(openReview.calls[1][0], /COALESCE\(c\.existencia, p\.existencia\) AS existencia/);

  const closedReview = database([[{ ...inventory, estado: 'cerrado' }], [row]]);
  await createInventoryService({ pool: closedReview }).reviewCounts({ id: 2, user: admin });
  assert.doesNotMatch(closedReview.calls[1][0], /LEFT JOIN cat_productos c/);

  const closing = database([[inventory], [{ total: 1, pendientes: 0 }], { affectedRows: 1 }, { affectedRows: 1 }]);
  const closed = await createInventoryService({ pool: closing }).close({ id: 2, user: admin });
  assert.equal(closed.estado, 'cerrado');
  assert.ok(closing.calls.some(([sql]) => sql.includes('UPDATE inventario_partidas p') && sql.includes('SET p.existencia = c.existencia')));
});

test('reviewVersion bumps after committed inventory mutations and stays unchanged on rollbacks', async () => {
  const counted = { ...item, cantidad: '2.00', version: 1, contado_por: employee.id };
  const pool = database([
    [counted], [inventory], [assignment], [counted], { affectedRows: 1 }, { insertId: 15 },
    [counted], [inventory], [assignment], [{ ...counted, version: 9 }],
  ]);
  const service = createInventoryService({ pool });
  const initial = service.reviewVersion({ id: 2, user: admin });
  assert.match(initial.version, /:0$/);
  await service.validateCount({ id: 4, version: 1, user: admin });
  const afterCommit = service.reviewVersion({ id: 2, user: admin });
  assert.match(afterCommit.version, /:1$/);
  assert.notEqual(afterCommit.version, initial.version);
  await assert.rejects(service.validateCount({ id: 4, version: 1, user: admin }), { status: 409 });
  assert.equal(service.reviewVersion({ id: 2, user: admin }).version, afterCommit.version);
  assert.throws(() => service.reviewVersion({ id: 2, user: employee }), { status: 403 });
});

test('syncCatalog inserts only missing catalog products into an open inventory and reopens affected assignments', async () => {
  const pool = database([[inventory], { affectedRows: 5 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).syncCatalog({ id: 2, user: admin });
  assert.deepEqual(result, { id: 2, agregados: 5 });
  assert.ok(pool.calls.some(([sql]) => sql.includes('INSERT INTO inventario_partidas') && sql.includes('NOT EXISTS')));
  assert.ok(pool.calls.some(([sql]) => sql.includes('UPDATE inventario_asignaciones')));
  const closed = database([[{ ...inventory, estado: 'cerrado' }]]);
  await assert.rejects(createInventoryService({ pool: closed }).syncCatalog({ id: 2, user: admin }), { status: 409 });
  await assert.rejects(createInventoryService({ pool: database() }).syncCatalog({ id: 2, user: employee }), { status: 403 });
});
