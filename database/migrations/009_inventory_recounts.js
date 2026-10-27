const { createHash } = require('node:crypto');

const columns = [
  ['inventario_partidas', 'reconteo_pendiente', 'TINYINT NOT NULL DEFAULT 0'],
  ['inventario_partidas', 'reconteo_nota', 'VARCHAR(1000) NULL'],
  ['inventario_movimientos', 'tipo', "VARCHAR(20) NOT NULL DEFAULT 'conteo'"],
  ['inventario_movimientos', 'reconteo_anterior', 'TINYINT NOT NULL DEFAULT 0'],
  ['inventario_movimientos', 'reconteo_nota_anterior', 'VARCHAR(1000) NULL'],
];

module.exports = {
  id: '009_inventory_recounts',
  checksum: createHash('sha256').update(JSON.stringify(columns)).digest('hex'),
  async up(connection) {
    for (const [table, column, definition] of columns) {
      const [present] = await connection.query(
        'SELECT column_name FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? AND column_name = ?',
        [table, column],
      );
      if (!present.length) await connection.query(`ALTER TABLE \`${table}\` ADD COLUMN \`${column}\` ${definition}`);
    }
  },
};
