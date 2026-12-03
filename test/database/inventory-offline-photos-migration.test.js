const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../../database/migrations/010_inventory_offline_photos');

test('offline/photo migration is additive, resumable and keeps catalog/counts intact', async () => {
  const statements = [];
  const connection = { async query(sql, params) { statements.push([sql, params]); return [[], []]; } };
  await migration.up(connection);
  assert.equal(migration.id, '010_inventory_offline_photos');
  assert.match(migration.checksum, /^[a-f0-9]{64}$/);
  assert.equal(statements.filter(([sql]) => sql.startsWith('CREATE TABLE IF NOT EXISTS')).length, 4);
  assert.ok(statements.some(([sql]) => /PRIMARY KEY \(usuario_id, operacion_id\)/.test(sql)));
  assert.ok(statements.some(([sql]) => /UNIQUE KEY uq_foto_operacion \(usuario_id, operacion_id\)/.test(sql)));
  assert.ok(statements.some(([sql]) => /contenido LONGBLOB NOT NULL/.test(sql)));
  assert.ok(statements.some(([sql]) => /PRIMARY KEY \(fotografia_id, parte\)/.test(sql)));
  assert.ok(statements.every(([sql]) => !/DROP|TRUNCATE|UPDATE\s|DELETE\s|cat_productos/i.test(sql)));
  const resumed = [];
  await migration.up({ async query(sql) { resumed.push(sql); return [[{ column_name: 'exportado_version' }], []]; } });
  assert.equal(resumed.some((sql) => sql.startsWith('ALTER')), false);
});
