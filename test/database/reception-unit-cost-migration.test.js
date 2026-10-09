const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../../database/migrations/007_reception_unit_cost_persistence');

test('unit cost migration is additive, nullable and idempotent without rewriting historical costs', async () => {
  const statements = [];
  let columnPresent = false;
  const connection = { async query(sql, params) {
    const normalized = sql.replace(/\s+/g, ' ').trim();
    statements.push({ sql: normalized, params });
    if (/information_schema\.columns/.test(normalized)) return [columnPresent ? [{ column_name: 'costo_es_por_pieza' }] : []];
    assert.match(normalized, /^ALTER TABLE `historial_items` ADD COLUMN `costo_es_por_pieza` TINYINT\(1\) NULL DEFAULT NULL AFTER `costo_unitario`$/);
    columnPresent = true;
    return [[]];
  } };
  await migration.up(connection);
  await migration.up(connection);
  assert.equal(statements.filter(({ sql }) => /^ALTER/.test(sql)).length, 1);
  assert.equal(statements.some(({ sql }) => /^(?:UPDATE|DELETE|INSERT|REPLACE)/.test(sql)), false);
  assert.deepEqual(statements[0].params, ['historial_items', 'costo_es_por_pieza']);
  assert.match(migration.checksum, /^[a-f0-9]{64}$/);
});

test('unit cost migration leaves an existing cost convention column untouched', async () => {
  const statements = [];
  await migration.up({ async query(sql) { statements.push(sql); return [[{ column_name: 'costo_es_por_pieza' }]]; } });
  assert.equal(statements.length, 1);
  assert.match(statements[0], /information_schema\.columns/);
});
