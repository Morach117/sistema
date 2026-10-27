const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../../database/migrations/009_inventory_recounts');

test('recount migration extends inventory metadata only and preserves existing physical quantities', async () => {
  const statements = [];
  await migration.up({ async query(sql, params) { statements.push([sql, params]); return [[], []]; } });
  assert.equal(migration.id, '009_inventory_recounts');
  assert.match(migration.checksum, /^[a-f0-9]{64}$/);
  const alterations = statements.filter(([sql]) => sql.startsWith('ALTER'));
  assert.equal(alterations.length, 5);
  assert.ok(alterations.every(([sql]) => /^ALTER TABLE `inventario_(partidas|movimientos)` ADD COLUMN/.test(sql)));
  assert.ok(alterations.some(([sql]) => /`reconteo_pendiente` TINYINT NOT NULL DEFAULT 0/.test(sql)));
  assert.ok(alterations.some(([sql]) => /`tipo` VARCHAR\(20\) NOT NULL DEFAULT 'conteo'/.test(sql)));
  assert.ok(alterations.every(([sql]) => !/DROP|MODIFY|CHANGE|cantidad|cat_productos|usuarios/i.test(sql)));
});

test('recount migration resumes safely when columns already exist', async () => {
  const statements = [];
  await migration.up({ async query(sql) { statements.push(sql); return [[{ column_name: 'already present' }], []]; } });
  assert.equal(statements.length, 5);
  assert.ok(statements.every((sql) => !sql.startsWith('ALTER')));
});
