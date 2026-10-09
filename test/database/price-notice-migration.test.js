const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../../database/migrations/006_price_notices');

test('price notices migration preserves receipt and SICAR data, defines durable outbox, ordered events and audit attribution', async () => {
  const statements = [];
  await migration.up({ async query(sql) { statements.push(sql.replace(/\s+/g, ' ').trim()); } });
  assert.equal(migration.id, '006_price_notices');
  assert.match(migration.checksum, /^[0-9a-f]{64}$/);
  assert.equal(statements.length, 6);
  assert.ok(statements.slice(0, 5).every((sql) => /CREATE TABLE IF NOT EXISTS precio_/.test(sql) && /ENGINE=InnoDB/.test(sql)));
  assert.ok(statements.every((sql) => !/(cat_productos|historial_items|historial_remisiones|ALTER TABLE|DROP TABLE)/i.test(sql)));
  assert.match(statements[0], /precio_anterior DECIMAL\(12,2\)/);
  assert.match(statements[0], /UNIQUE KEY uq_precio_aviso_idempotencia \(origen_sucursal_id, idempotency_key\)/);
  assert.match(statements[0], /creado_por_id/);
  assert.match(statements[1], /confirmado_por_id/);
  assert.match(statements[1], /sucursal_nombre/);
  assert.match(statements[2], /payload_hash/);
  assert.match(statements[2], /secuencia BIGINT UNSIGNED NOT NULL AUTO_INCREMENT/);
  assert.match(statements[3], /cursor_global BIGINT UNSIGNED NOT NULL AUTO_INCREMENT/);
  assert.match(statements[5], /^INSERT IGNORE INTO precio_sync_estado/);
});
