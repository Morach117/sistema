const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../../database/migrations/008_inventory_counts');

test('inventory migration creates isolated durable counts without changing catalog or user data', async () => {
  const statements = [];
  await migration.up({ async query(sql) { statements.push(sql.replace(/\s+/g, ' ').trim()); } });

  assert.equal(migration.id, '008_inventory_counts');
  assert.match(migration.checksum, /^[0-9a-f]{64}$/);
  assert.equal(statements.length, 4);
  const tables = ['inventarios', 'inventario_asignaciones', 'inventario_partidas', 'inventario_movimientos'];
  tables.forEach((table, index) => {
    assert.match(statements[index], new RegExp(`^CREATE TABLE IF NOT EXISTS ${table} \\(`));
    assert.match(statements[index], /ENGINE=InnoDB/);
    assert.match(statements[index], /PRIMARY KEY \(id\)/);
  });
  assert.ok(statements.every((sql) => !/\b(cat_productos|usuarios|usuario_permisos|ALTER|DROP|DELETE|UPDATE)\b/i.test(sql)));
  assert.match(statements[1], /UNIQUE KEY uq_inventario_letra \(inventario_id, letra\)/);
  assert.match(statements[1], /INDEX idx_inventario_usuario \(usuario_id, inventario_id\)/);
  assert.match(statements[2], /UNIQUE KEY uq_inventario_producto \(inventario_id, clave_sicar\)/);
  assert.match(statements[2], /existencia DECIMAL\(10,2\) NOT NULL DEFAULT 0/);
  assert.match(statements[2], /cantidad DECIMAL\(10,2\) NULL/);
  assert.match(statements[2], /version INT UNSIGNED NOT NULL DEFAULT 0/);
  assert.match(statements[3], /cantidad_anterior DECIMAL\(10,2\) NULL/);
  assert.match(statements[3], /cantidad_nueva DECIMAL\(10,2\) NULL/);
  assert.match(statements[3], /version_despues INT UNSIGNED NOT NULL/);
  assert.match(statements[3], /deshecho TINYINT NOT NULL DEFAULT 0/);
  assert.match(statements[3], /INDEX idx_inventario_movimientos_partida \(partida_id, id\)/);
});
