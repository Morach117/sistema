const test = require('node:test');
const assert = require('node:assert/strict');
const { createInventoryService } = require('../../services/inventario-service');

const user = { id: 7, rol: 'empleado', permisos: ['inventario'] };
const admin = { id: 1, rol: 'admin', permisos: [] };
const operation = 'a14b6c33-166c-45b9-adb2-133cd080f009';
const item = { id: 4, inventario_id: 2, letra: 'L', clave_sicar: 'L001', cantidad: null, observacion: '', version: 0 };
const assignment = { id: 3, inventario_id: 2, letra: 'L', usuario_id: 7, estado: 'pendiente' };

function database(responses) {
  const calls = [];
  return { calls, async getConnection() { return this; }, async beginTransaction() {}, async commit() {}, async rollback() {}, release() {},
    async execute(sql, params) { calls.push([sql, params]); const response = responses.shift(); if (response === undefined) throw new Error(`Unexpected query: ${sql}`); return [response]; } };
}
const locked = (inventory = { id: 2, estado: 'abierto' }, row = item, letter = assignment) => [[item], [inventory], [letter], [row]];

test('a dropped-response retry replays its persisted result even after submission and closure', async () => {
  const result = { id: 4, cantidad: 12, observacion: '', version: 1, movimientoId: 8, reconteo_pendiente: 0, reconteo_nota: null, cero_completado: false };
  const first = database([...locked(), [], { affectedRows: 1 }, { insertId: 8 }, { affectedRows: 1 }]);
  assert.deepEqual(await createInventoryService({ pool: first }).save({ id: 4, cantidad: 12, version: 0, operacionId: operation, user }), result);
  const operationRow = first.calls.find(([sql]) => sql.startsWith('INSERT INTO inventario_operaciones'));
  assert.ok(operationRow);
  const retry = database([...locked({ id: 2, estado: 'cerrado' }, { ...item, version: 3 }, { ...assignment, estado: 'aprobada' }),
    [{ partida_id: 4, huella: operationRow[1][3], respuesta: JSON.stringify(result) }]]);
  assert.deepEqual(await createInventoryService({ pool: retry }).save({ id: 4, cantidad: 12, version: 0, operacionId: operation, user }), result);
  assert.equal(retry.calls.some(([sql]) => sql.startsWith('UPDATE')), false);
});

test('an operation id cannot be reused with another payload and malformed ids fail before database access', async () => {
  const pool = database([...locked(), [{ partida_id: 4, huella: 'different', respuesta: '{}' }]]);
  await assert.rejects(createInventoryService({ pool }).save({ id: 4, cantidad: 5, version: 0, operacionId: operation, user }), { status: 409 });
  const invalid = database([]);
  await assert.rejects(createInventoryService({ pool: invalid }).save({ id: 4, cantidad: 5, version: 0, operacionId: 'bad', user }), { status: 422 });
  assert.equal(invalid.calls.length, 0);
});

test('photo upload checks current database permission and assigned ownership', async () => {
  const pool = database([...locked(), []]);
  await assert.rejects(createInventoryService({ pool }).savePhoto({ id: 4, file: { mimetype: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex') }, user }), { status: 403 });
  assert.equal(pool.calls.some(([sql]) => sql.startsWith('INSERT')), false);
  const foreign = database([...locked(undefined, item, { ...assignment, usuario_id: 8 })]);
  await assert.rejects(createInventoryService({ pool: foreign }).savePhoto({ id: 4, file: { mimetype: 'image/png', buffer: Buffer.from('89504e470d0a1a0a0000000d494844520000000100000001', 'hex') }, user }), { status: 403 });
});

test('new export marks only the selected approved versions, logs batch history, and total export does not mark anything', async () => {
  const product = { ...item, cantidad: 0, existencia: 1, diferencia: -1, version: 2, validado_por: 1, contado_en: '2026-12-16T14:00:00.000Z', verificado_en: '2026-12-16T15:00:00.000Z', verificado_por: 'Admin', empleado: 'María' };
  const pool = database([[{ id: 2, nombre: 'Jornada' }], [product], { affectedRows: 1 }, { affectedRows: 1 }]);
  const result = await createInventoryService({ pool }).exportRows({ id: 2, tipo: 'nuevo', user: admin });
  assert.equal(result.productos[0].cantidad, 0);
  assert.match(result.lote_id, /^[a-f0-9-]{36}$/);
  assert.match(pool.calls[1][0], /exportado_version/);
  assert.ok(pool.calls.some(([sql]) => sql.startsWith('UPDATE inventario_partidas SET exportado_version')));
  assert.ok(pool.calls.some(([sql]) => sql.includes('INSERT INTO inventario_movimientos') && sql.includes("'descarga_lote'")));
  const total = database([[{ id: 2, nombre: 'Jornada' }], [product]]);
  await createInventoryService({ pool: total }).exportRows({ id: 2, tipo: 'total', user: admin });
  assert.equal(total.calls.some(([sql]) => sql.startsWith('UPDATE') || sql.startsWith('INSERT')), false);
});

test('photo storage is durable, linked to the catalog key, and replays upload retries without extra binaries', async () => {
  const file = { mimetype: 'image/png', buffer: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64') };
  const metadata = { foto_id: 9, foto_mime: 'image/png', foto_bytes: file.buffer.length, foto_creado_en: '2026-11-09' };
  const pool = database([...locked(), [{ permitido: 1 }], [], { insertId: 9 }, [metadata]]);
  const saved = await createInventoryService({ pool }).savePhoto({ id: 4, file, operacionId: operation, user });
  assert.equal(saved.foto.url, '/api/inventario/fotografias/9/archivo');
  const insert = pool.calls.find(([sql]) => sql.startsWith('INSERT INTO inventario_fotografias'));
  assert.equal(insert[1][0], item.clave_sicar);
  assert.ok(Buffer.isBuffer(insert[1][7]));
  const replay = database([...locked({ id: 2, estado: 'cerrado' }), [{ permitido: 1 }], [{ ...metadata, partida_id: 4, huella: insert[1][4] }]]);
  assert.deepEqual(await createInventoryService({ pool: replay }).savePhoto({ id: 4, file, operacionId: operation, user }), saved);
  assert.equal(replay.calls.some(([sql]) => sql.startsWith('INSERT')), false);
});

test('photo permissions are administrator-only and employee photo reads require an owned assignment', async () => {
  const pool = database([]);
  const service = createInventoryService({ pool });
  await assert.rejects(service.setPhotoPermission({ usuarioId: 8, permitido: true, user }), { status: 403 });
  await assert.rejects(service.photoPermissions({ user }), { status: 403 });
  await assert.rejects(service.photos({ user }), { status: 403 });
  assert.equal(pool.calls.length, 0);
  const denied = database([[]]);
  await assert.rejects(createInventoryService({ pool: denied }).photoFile({ id: 9, user }), { status: 404 });
  assert.match(denied.calls[0][0], /a.usuario_id = \?/);
  assert.deepEqual(denied.calls[0][1], [9, 7]);
});

test('camera photos larger than 512 KiB use bounded packets and reconstruct the exact original bytes', async () => {
  const { createHash } = require('node:crypto');
  const buffer = Buffer.alloc(2 * 1024 * 1024);
  Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64').copy(buffer);
  const metadata = { foto_id: 9, foto_mime: 'image/png', foto_bytes: buffer.length, foto_creado_en: '2026-11-09' };
  const pool = database([...locked(), [{ permitido: 1 }], { insertId: 9 }, ...Array(8).fill({ affectedRows: 1 }), [metadata]]);
  await createInventoryService({ pool }).savePhoto({ id: 4, file: { mimetype: 'image/png', buffer }, user });
  const main = pool.calls.find(([sql]) => sql.startsWith('INSERT INTO inventario_fotografias'));
  assert.equal(main[1][7].length, 0);
  assert.equal(main[1][8], 1);
  const chunks = pool.calls.filter(([sql]) => sql.startsWith('INSERT INTO inventario_fotografia_partes')).map(([, params]) => params[2]);
  assert.equal(chunks.length, 8);
  assert.ok(chunks.every((chunk) => chunk.length <= 256 * 1024));
  const read = database([[{ mime: 'image/png', bytes: buffer.length, fragmentada: 1, contenido: Buffer.alloc(0), huella: createHash('sha256').update(buffer).digest('hex') }], chunks.map((contenido) => ({ contenido }))]);
  const photo = await createInventoryService({ pool: read }).photoFile({ id: 9, user });
  assert.ok(photo.contenido.equals(buffer));
  const incomplete = database([[{ ...photo, contenido: Buffer.alloc(0) }], []]);
  await assert.rejects(createInventoryService({ pool: incomplete }).photoFile({ id: 9, user }), { status: 503 });
});
